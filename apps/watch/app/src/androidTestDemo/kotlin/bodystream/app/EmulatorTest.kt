package bodystream.app

import android.app.Activity
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The whole watch app on an emulator, with made-up signals, against a real server on this computer. */
@RunWith(AndroidJUnit4::class)
class EmulatorTest {
    @get:Rule
    val permissions: GrantPermissionRule = GrantPermissionRule.grant(
        "android.permission.ACTIVITY_RECOGNITION",
        "android.permission.POST_NOTIFICATIONS",
        "android.permission.BODY_SENSORS",
        // Otherwise the question for this one covers the app, and what it shows stops changing.
        "android.permission.BODY_SENSORS_BACKGROUND",
    )

    private var session = ""

    private fun call(method: String, path: String, body: JSONObject? = null): Pair<String, String?> {
        val connection = URI(BuildConfig.SERVER_URL + path).toURL().openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.setRequestProperty("Content-Type", "application/json")
        connection.setRequestProperty(
            "x-signup-code",
            InstrumentationRegistry.getArguments().getString("signupCode").orEmpty(),
        )
        if (session != "") connection.setRequestProperty("Authorization", "Bearer $session")
        body?.let {
            connection.doOutput = true
            connection.outputStream.use { out -> out.write("$it".toByteArray()) }
        }
        val text = connection.inputStream.use { it.readBytes().decodeToString() }
        return text to connection.getHeaderField("set-auth-token")
    }

    /** An emulator that has just started takes a moment to get its network. */
    private fun waitForServer() {
        for (second in 60 downTo 0) {
            try {
                call("GET", "/health")
                return
            } catch (e: IOException) {
                if (second == 0) throw e
                Thread.sleep(1_000)
            }
        }
    }

    /** Looks as the phone app does for some seconds, and returns the samples that came: arrival to sample. */
    private fun watchLive(stream: String, seconds: Int): List<Pair<Long, Long>> {
        val connection = URI("${BuildConfig.SERVER_URL}/v1/live/stream").toURL().openConnection() as HttpURLConnection
        connection.setRequestProperty("Authorization", "Bearer $session")
        connection.readTimeout = 15_000
        val came = mutableListOf<Pair<Long, Long>>()
        val end = System.currentTimeMillis() + seconds * 1_000
        connection.inputStream.bufferedReader().use { lines ->
            while (System.currentTimeMillis() < end) {
                val line = lines.readLine() ?: break
                if (!line.startsWith("data: ")) continue
                val samples = JSONObject(line.removePrefix("data: ")).getJSONObject("streams").optJSONArray(stream)
                val now = System.currentTimeMillis()
                for (i in 0 until (samples?.length() ?: 0)) came += now to samples!!.getJSONArray(i).getLong(0)
            }
        }
        return came
    }

    /** All but the hidden ones. Not `isShown`, which is false for everything while a system window covers the app. */
    private fun views(view: View): Sequence<View> = sequence {
        if (view.visibility == View.GONE) return@sequence
        yield(view)
        if (view is ViewGroup) for (i in 0 until view.childCount) yieldAll(views(view.getChildAt(i)))
    }

    private fun Activity.all() = views(window.decorView)

    private fun ActivityScenario<MainActivity>.press(label: String) = onActivity { activity ->
        val words = activity.all().filterIsInstance<TextView>().first { it.text.toString() == label }
        val button = generateSequence<View>(words) { it.parent as? View }.first { it.isClickable }
        assertTrue("$label can't be pressed", button.performClick())
    }

    private fun ActivityScenario<MainActivity>.waitForText(pattern: Regex, seconds: Int = 30): MatchResult {
        var seen = ""
        repeat(seconds) {
            onActivity { activity ->
                // A fresh emulator puts its own windows on top at times, and the app then stops refreshing.
                activity.show()
                seen = activity.all().filterIsInstance<TextView>().joinToString("\n") { it.text }
            }
            pattern.find(seen)?.let { return it }
            Thread.sleep(1_000)
        }
        throw AssertionError("No $pattern on screen ($state, recording: ${CaptureService.running != null}):\n$seen")
    }

    @Test
    fun pairRecordAndUpload() {
        waitForServer()
        val person = JSONObject().put("email", "${UUID.randomUUID()}@example.com")
            .put("password", "correct horse battery").put("name", "Emulator")
        session = call("POST", "/api/auth/sign-up/email", person).second!!

        ActivityScenario.launch(MainActivity::class.java).use { app ->
            app.press("Pair with phone")
            val code = app.waitForText(Regex("[A-Z2-9]{4}-[A-Z2-9]{4}")).value
            call("GET", "/api/auth/device?user_code=$code")
            call("POST", "/api/auth/device/approve", JSONObject().put("userCode", code))
            app.waitForText(Regex("Send now"))

            app.press("Record")
            app.waitForText(Regex("60 bpm"))
            // The watch waits for somebody to look. It then sends each sample once, while it is fresh.
            val live = watchLive("ppg", 12)
            val times = live.map { it.second }
            val delays = live.map { it.first - it.second }.sorted()
            val facts = "${live.size} samples, first ${times.firstOrNull()}, delays ${delays.firstOrNull()} to ${delays.lastOrNull()}"
            Log.i("BodystreamTest", facts)
            assertTrue(facts, live.size > 25 * 8 && times == times.sorted().distinct())
            assertTrue(facts, delays[delays.size / 2] < 1_500)
            app.press("Label")
            app.press("Something else")
            app.waitForText(Regex("End label"))
            app.press("ECG")
            app.waitForText(Regex("ECG: saved"), seconds = 45)
            val watch = JSONObject(call("GET", "/v1/live").first).getJSONArray("watches").getJSONObject(0)
            assertTrue("$watch", watch.getJSONObject("values").getJSONArray("heart_rate").getInt(0) == 60)
            app.press("Stop")
            app.waitForText(Regex("Not recording"))
            app.waitForText(Regex("Sent "), seconds = 60)
        }

        val label = JSONObject(call("GET", "/v1/labels").first).getJSONArray("labels").getJSONObject(0)
        assertTrue("$label", label.isNull("name") && !label.isNull("endsAt"))

        val blocks = JSONObject(call("GET", "/v1/blocks").first).getJSONArray("blocks")
        val counts = mutableMapOf<String, Int>()
        for (i in 0 until blocks.length()) {
            val streams = blocks.getJSONObject(i).getJSONArray("streams")
            for (j in 0 until streams.length()) {
                val stream = streams.getJSONObject(j)
                counts.merge(stream.getString("name"), stream.getInt("count"), Int::plus)
            }
        }
        assertTrue("$counts", counts.getValue("ppg") > 25 * 25)
        assertTrue("$counts", counts.getValue("ecg") > 500 * 25)
        assertTrue("$counts", counts.getValue("heart_rate") > 25)
        assertTrue("$counts", counts.getValue("watch") > 0)
    }
}
