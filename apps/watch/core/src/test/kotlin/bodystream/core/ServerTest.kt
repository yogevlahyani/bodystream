package bodystream.core

import java.io.File
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse.BodyHandlers
import java.nio.file.Files
import java.util.UUID
import java.util.concurrent.CompletableFuture
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.json.JSONArray
import org.json.JSONObject
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable

/** The watch's own code against a running server: pair, record, upload, and read back as the user. */
@EnabledIfEnvironmentVariable(named = "BODYSTREAM_URL", matches = "http.+")
class ServerTest {
    private val url = System.getenv("BODYSTREAM_URL").orEmpty()
    private val http = HttpClient.newHttpClient()
    private var session = ""

    private fun call(method: String, path: String, body: JSONObject? = null, vararg headers: Pair<String, String>) =
        HttpRequest.newBuilder(URI(url + path))
            .method(method, body?.let { HttpRequest.BodyPublishers.ofString("$it") } ?: HttpRequest.BodyPublishers.noBody())
            .header("Content-Type", "application/json")
            .apply { headers.forEach { header(it.first, it.second) } }
            .apply { if (session != "") header("Authorization", "Bearer $session") }
            .build()
            .let { http.send(it, BodyHandlers.ofString()) }
            .also { check(it.statusCode() < 300) { "$method $path: ${it.statusCode()} ${it.body()}" } }

    @Test
    fun `from sensor to server`() {
        val email = "${UUID.randomUUID()}@example.com"
        val person = JSONObject().put("email", email).put("password", "correct horse battery").put("name", "Test")
        val signUp = call("POST", "/api/auth/sign-up/email", person, "x-signup-code" to System.getenv("SIGNUP_CODE"))
        session = signUp.headers().firstValue("set-auth-token").get()

        val server = Server(url)
        val code = server.startPairing()
        assertNull(server.finishPairing(code, "Test watch"))
        call("GET", "/api/auth/device?user_code=${code.userCode}")
        call("POST", "/api/auth/device/approve", JSONObject().put("userCode", code.userCode))
        Thread.sleep(code.intervalMillis + 200)
        val registration = assertNotNull(server.finishPairing(code, "Test watch"))

        val dir = Files.createTempDirectory("spool").toFile()
        val spool = Spool(dir)
        val now = System.currentTimeMillis()
        Recorder(spool).apply {
            repeat(7_500) { add(Stream("ppg", "green" to ColumnType.INT), now - 300_000 + it * 40L, it) }
            write()
            add(Stream("skin_temp", "object" to ColumnType.FLOAT), now, 33.5f)
            write()
        }
        assertTrue(uploadAll(spool, server, registration))
        assertTrue(spool.waiting().isEmpty())

        val labels = Labels(File(dir, "labels.json"))
        labels.start(null, now)
        val values = mapOf("ppg" to listOf<Number>(NO_INT, NO_FLOAT, 7))
        val answer = assertNotNull(server.report(registration, true, "No SDK", values, labels.waiting()))
        assertFalse(answer.watched)
        labels.sent(labels.waiting())
        val live = JSONObject(call("GET", "/v1/live").body()).getJSONArray("watches").getJSONObject(0)
        assertEquals("[0,0,7]", live.getJSONObject("values").getJSONArray("ppg").toString())
        val id = labels.running(now)!!.id
        val named = JSONObject().put("name", "Walk").put("startsAt", now).put("endsAt", JSONObject.NULL)
        call("PUT", "/v1/labels/$id", named)
        labels.end(now + 1_000)
        val later = assertNotNull(server.report(registration, true, null, values, labels.waiting()))
        assertTrue(later.watched)
        assertEquals(listOf("Walk"), later.labelNames)

        val stream = http.send(
            HttpRequest.newBuilder(URI("$url/v1/live/stream?every=5000")).header("Authorization", "Bearer $session").build(),
            BodyHandlers.ofLines(),
        )
        val clock = ServerClock()
        val samples = mapOf("ppg" to listOf(listOf<Number>(now, 7, NO_INT)))
        assertNull(server.live(registration, samples, clock))
        assertEquals(5_000, assertNotNull(server.report(registration, true, null, values, emptyList())).everyMillis)
        assertTrue(assertNotNull(clock.ahead) in -60_000.0..60_000.0)
        val message = JSONObject(stream.body().filter { it.startsWith("data: ") }.findFirst().get().removePrefix("data: "))
        assertEquals("[[$now,7,null]]", message.getJSONObject("streams").getJSONArray("ppg").toString())

        val asked = CompletableFuture.supplyAsync {
            JSONObject(call("POST", "/v1/live/vibrate", JSONObject().put("strength", 80)).body())
        }
        val strength = generateSequence { Thread.sleep(200); server.live(registration, samples, clock) ?: 0 }
            .take(50).firstOrNull { it > 0 }
        assertEquals(80, strength)
        assertTrue(asked.get().getBoolean("arrived"))
        assertNull(server.live(registration, samples, clock))

        val label = JSONObject(call("GET", "/v1/labels").body()).getJSONArray("labels").getJSONObject(0)
        assertEquals("Walk", label.getString("name"))
        assertFalse(label.isNull("endsAt"))
        dir.deleteRecursively()

        val blocks = JSONObject(call("GET", "/v1/blocks").body()).getJSONArray("blocks")
        assertEquals(2, blocks.length())
        val first = blocks.getJSONObject(0).getJSONArray("streams").getJSONObject(0)
        assertEquals("ppg" to 7_500, first.getString("name") to first.getInt("count"))
        val device = JSONArray(call("GET", "/v1/devices").body()).getJSONObject(0)
        assertEquals("Test watch", device.getString("name"))
    }
}
