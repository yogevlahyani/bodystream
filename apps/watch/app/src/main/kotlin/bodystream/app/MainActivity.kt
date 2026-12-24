package bodystream.app

import android.Manifest.permission.ACTIVITY_RECOGNITION
import android.Manifest.permission.BODY_SENSORS
import android.Manifest.permission.BODY_SENSORS_BACKGROUND
import android.Manifest.permission.POST_NOTIFICATIONS
import android.app.Activity
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.format.DateUtils
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.IOException
import kotlin.concurrent.thread
import bodystream.core.PairingCode
import bodystream.core.PairingFailed
import bodystream.core.Server

/** One scrolling screen: what is going on, and a few buttons. */
class MainActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var settings: Settings
    private lateinit var status: TextView
    private lateinit var record: Button
    private lateinit var pair: Button
    private lateinit var upload: Button
    private lateinit var measurements: LinearLayout
    private var note: String? = null
    private var measuring = false

    @Volatile
    private var pairing: PairingCode? = null

    private val refresh = object : Runnable {
        override fun run() {
            show()
            handler.postDelayed(this, 2_000)
        }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        settings = Settings(this)

        status = TextView(this).apply { gravity = Gravity.CENTER }
        record = button("") { toggleRecording() }
        pair = button("Pair with phone") { startPairing() }
        upload = button("Upload now") { uploadNow() }
        measurements = column().apply {
            for (m in Measurement.entries) addView(button(m.label) { measure(m) })
        }
        val stayAwake = CheckBox(this).apply {
            text = "Keep awake (uses more battery)"
            isChecked = settings.stayAwake
            setOnCheckedChangeListener { _, on ->
                settings.stayAwake = on
                CaptureService.running?.updateWakeLock()
            }
        }
        val screen = column().apply {
            // Round screens cut off the corners, so start and end further in.
            val width = resources.displayMetrics.widthPixels
            setPadding(width / 10, width / 5, width / 10, width / 4)
            listOf(status, record, pair, upload, measurements, stayAwake).forEach { addView(it) }
        }
        setContentView(ScrollView(this).apply {
            addView(screen)
            isFocusableInTouchMode = true
            requestFocus() // lets the crown or bezel scroll
        })
    }

    override fun onStart() {
        super.onStart()
        handler.post(refresh)
    }

    override fun onStop() {
        handler.removeCallbacks(refresh)
        super.onStop()
    }

    override fun onDestroy() {
        pairing = null
        super.onDestroy()
    }

    private fun column() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { onClick() }
    }

    /** Runs every 2 seconds while the app is on screen. The emulator test also calls it. */
    internal fun show() {
        val recording = CaptureService.running != null
        val waiting = spool(this).waiting()
        val code = pairing
        status.text = listOfNotNull(
            if (recording) "Recording" else "Not recording",
            code?.let { "Type this in the phone app:\n${it.userCode.chunked(4).joinToString("-")}" },
            "${waiting.size} blocks waiting, ${waiting.sumOf { it.file.length() } / 1024} KB",
            settings.lastUpload.takeIf { it > 0 }?.let { "Uploaded ${DateUtils.getRelativeTimeSpanString(it)}" },
            note,
            settings.problem,
        ).joinToString("\n")
        record.text = if (recording) "Stop" else "Record"
        pair.visibility = if (settings.registration == null && code == null) View.VISIBLE else View.GONE
        upload.visibility = if (settings.registration != null) View.VISIBLE else View.GONE
        measurements.visibility = if (recording && !measuring) View.VISIBLE else View.GONE
    }

    private fun toggleRecording() {
        val service = CaptureService.running
        if (service != null) {
            settings.recording = false
            service.finish()
        } else if (ask(FOREGROUND)) {
            beginRecording()
        }
        show()
    }

    private fun beginRecording() {
        settings.recording = true
        CaptureService.start(this)
        // Android only takes this one on its own, after the others. Without it, recording stops
        // after a restart of the watch until the app is opened.
        ask(BACKGROUND)
    }

    private fun uploadNow() {
        val service = CaptureService.running ?: return UploadWorker.runNow(this)
        service.cut { UploadWorker.runNow(this) }
    }

    private fun measure(measurement: Measurement) {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        measuring = CaptureService.running?.measure(measurement) {
            measuring = false
            note = "${measurement.label} saved"
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            show()
        } ?: false
        note = if (measuring) "${measurement.hint}. 30 seconds." else "The watch can't measure that now"
        show()
    }

    private fun startPairing() {
        note = "Connecting"
        show()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        thread {
            val result = try {
                pairWithServer()
            } catch (e: IOException) {
                (e as? PairingFailed)?.message ?: "Can't reach the server"
            }
            pairing = null
            runOnUiThread {
                note = result
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                show()
            }
        }
    }

    private fun pairWithServer(): String {
        val server = Server(BuildConfig.SERVER_URL)
        val code = server.startPairing()
        pairing = code
        runOnUiThread {
            note = null
            show()
        }
        while (pairing === code) {
            Thread.sleep(code.intervalMillis + 500)
            val registration = try {
                server.finishPairing(code, Build.MODEL)
            } catch (e: PairingFailed) {
                throw e
            } catch (_: IOException) {
                null // The network dropped for a moment. The code is still good.
            }
            if (registration != null) {
                settings.registration = registration
                settings.problem = null
                UploadWorker.schedule(this)
                UploadWorker.runNow(this)
                return "Paired"
            }
            if (System.currentTimeMillis() > code.expiresAt) return "The code ran out"
        }
        return "Pairing stopped"
    }

    /** True if all are granted already. Otherwise asks, and the answer comes in below. */
    private fun ask(permissions: List<String>): Boolean {
        val missing = permissions.filter { checkSelfPermission(it) != PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), permissions.hashCode() and 0xffff)
        return missing.isEmpty()
    }

    override fun onRequestPermissionsResult(request: Int, permissions: Array<String>, results: IntArray) {
        if (request != FOREGROUND.hashCode() and 0xffff) return
        val refused = permissions.filterIndexed { i, _ -> results.getOrNull(i) != PERMISSION_GRANTED }
        if (refused.any { it != POST_NOTIFICATIONS }) {
            note = "Recording needs the sensor permissions"
        } else if (permissions.isNotEmpty()) {
            beginRecording()
        }
        show()
    }

    private companion object {
        val FOREGROUND = listOf(ACTIVITY_RECOGNITION, POST_NOTIFICATIONS) +
            if (Build.VERSION.SDK_INT >= 36) {
                listOf(
                    "android.permission.health.READ_HEART_RATE",
                    "android.permission.health.READ_OXYGEN_SATURATION",
                    "android.permission.health.READ_SKIN_TEMPERATURE",
                ) + EXTRA_PERMISSIONS
            } else {
                listOf(BODY_SENSORS)
            }
        val BACKGROUND = listOf(
            if (Build.VERSION.SDK_INT >= 36) {
                "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND"
            } else {
                BODY_SENSORS_BACKGROUND
            },
        )
    }
}
