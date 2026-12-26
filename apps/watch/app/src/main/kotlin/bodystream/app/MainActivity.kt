package bodystream.app

import android.Manifest.permission.ACTIVITY_RECOGNITION
import android.Manifest.permission.BODY_SENSORS
import android.Manifest.permission.BODY_SENSORS_BACKGROUND
import android.Manifest.permission.POST_NOTIFICATIONS
import android.app.Activity
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings.Global
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.children
import java.io.IOException
import kotlin.concurrent.thread
import bodystream.core.PairingCode
import bodystream.core.PairingFailed
import bodystream.core.Server

/** One scrolling screen. It shows only what matters now: pairing, recording or a measurement. */
class MainActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var settings: Settings
    private lateinit var state: TextView
    private lateinit var big: TextView
    private lateinit var small: TextView
    private lateinit var warning: TextView
    private lateinit var main: TextView
    private lateinit var labelButton: TextView
    private lateinit var names: LinearLayout
    private lateinit var pair: Chip
    private lateinit var measurements: LinearLayout
    private lateinit var send: Chip
    private lateinit var stayAwake: Chip
    private lateinit var scroll: ScrollView
    private var note: String? = null
    private var measuring: Measurement? = null
    private var measuredUntil = 0L
    private var screen = ""

    /** When the person pressed Label. They pick a name after that, and it counts from here. */
    private var labelFrom: Long? = null

    @Volatile
    private var pairing: PairingCode? = null

    private val refresh = object : Runnable {
        override fun run() {
            show()
            handler.postDelayed(this, 1_000)
        }
    }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        settings = Settings(this)

        state = label(15f, Ui.TEXT, bold = true)
        big = label(36f, Ui.ACCENT, bold = true).apply {
            maxLines = 1
            // As big as the width allows, on every watch.
            setAutoSizeTextTypeUniformWithConfiguration(20, 44, 1, TypedValue.COMPLEX_UNIT_SP)
        }
        small = label(13f, Ui.QUIET)
        warning = card(Ui.WARNING, Ui.ON_WARNING)
        main = bigButton { pressMain() }
        labelButton = bigButton { pressLabel() }
        names = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        pair = Chip(this, "Pair with phone", "To send your data").apply {
            setOnClickListener { startPairing() }
        }
        measurements = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            put(label(13f, Ui.QUIET).apply { text = "Measure for 30 seconds" }, 0)
            for (m in Measurement.entries) {
                put(Chip(this@MainActivity, m.label).apply { setOnClickListener { measure(m) } }, Ui.NEAR)
            }
        }
        send = Chip(this, "Send now").apply { setOnClickListener { uploadNow() } }
        stayAwake = Chip(this, "Keep awake", "Costs battery", switch = true).apply {
            isOn = settings.stayAwake
            setOnClickListener {
                isOn = !isOn
                settings.stayAwake = isOn
                CaptureService.running?.updateWakeLock()
            }
        }
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            // Round screens cut off the corners, so the first and last lines keep away from them.
            val width = resources.displayMetrics.widthPixels
            setPadding(width * 8 / 100, width * 17 / 100, width * 8 / 100, width * 24 / 100)
            put(state, 0)
            addView(big, LinearLayout.LayoutParams(MATCH_PARENT, dp(52)))
            put(small, 0)
            put(warning, Ui.NEAR)
            put(labelButton, Ui.NEAR + 4)
            put(names, Ui.NEAR)
            put(main, Ui.NEAR + 4)
            put(measurements, Ui.FAR)
            put(pair, Ui.NEAR)
            put(send, Ui.FAR)
            put(stayAwake, Ui.NEAR)
        }
        scroll = ScrollView(this).apply {
            setBackgroundColor(Color.BLACK)
            isFillViewport = true
            isVerticalScrollBarEnabled = true
            addView(page)
            isFocusableInTouchMode = true
            requestFocus() // lets the crown or bezel scroll
        }
        val rows = listOf(main, labelButton, pair, send, stayAwake, warning) +
            (1 until measurements.childCount).map(measurements::getChildAt)
        scroll.viewTreeObserver.addOnPreDrawListener {
            rows.forEach { it.fitCircle(scroll) }
            names.children.forEach { it.fitCircle(scroll) }
            true
        }
        setContentView(scroll)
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

    /** Runs every second while the app is on screen. The emulator test also calls it. */
    internal fun show() {
        val service = CaptureService.running
        val code = pairing
        if (service == null) {
            measuring = null
            labelFrom = null
        }
        val measurement = measuring
        when {
            code != null -> showPairing(code)
            measurement != null -> showMeasuring(measurement)
            labelFrom != null -> showNames()
            else -> showHome(service)
        }
        // A new screen starts at its top.
        val now = when {
            code != null -> "pairing"
            measurement != null -> "measuring"
            labelFrom != null -> "names"
            service != null -> "recording"
            else -> "home"
        }
        if (now != screen) scroll.scrollTo(0, 0)
        screen = now
    }

    /** Hides everything but these. */
    private fun only(vararg visible: View) {
        listOf(labelButton, names, main, pair, measurements, send, stayAwake).forEach { it.show(it in visible) }
    }

    private fun showNames() {
        state.say("What are you doing?")
        state.setTextColor(Ui.TEXT)
        big.show(false)
        small.show(false)
        warning.show(false)
        showMain("Cancel", Ui.SURFACE, Ui.TEXT)
        only(names, main)
    }

    private fun showPairing(code: PairingCode) {
        state.say("Type on your phone")
        state.setTextColor(Ui.TEXT)
        big.setTextColor(Ui.ACCENT)
        big.say(code.userCode.chunked(4).joinToString("-"))
        small.say("Waiting for the phone")
        warning.show(false)
        showMain("Cancel", Ui.SURFACE, Ui.TEXT)
        only(main)
    }

    private fun showMeasuring(measurement: Measurement) {
        val left = (measuredUntil - System.currentTimeMillis() + 999) / 1_000
        state.say(measurement.label)
        state.setTextColor(Ui.TEXT)
        big.setTextColor(Ui.ACCENT)
        big.say(if (left > 0) "$left" else "…")
        small.say(measurement.hint)
        warning.say(settings.sensorProblem)
        only()
    }

    private fun showHome(service: CaptureService?) {
        val paired = settings.registration != null
        if (service != null) {
            val paused = service.paused == true
            state.say(
                if (paused) "Paused while it charges" else "● Recording ${elapsed(System.currentTimeMillis() - service.startedAt)}",
            )
            state.setTextColor(if (paused) Ui.TEXT else Ui.RED)
            big.setTextColor(Ui.TEXT)
            big.say(service.bpm?.let { "$it bpm" })
            val label = labels(this).running(System.currentTimeMillis())
            small.say(
                note ?: label?.let { "${it.name ?: "Label"}, ${elapsed(System.currentTimeMillis() - it.startsAt)}" }
                    ?: if (paused) "It goes on when you take it off" else "${service.counts.size} kinds of data coming in",
            )
            showLabelButton(label != null)
            showMain(if (service.finishing) "Saving" else "Stop", Ui.SURFACE, Ui.TEXT)
        } else {
            state.say(if (settings.lastUpload > 0 || paired) "Not recording" else "Bodystream")
            state.setTextColor(Ui.TEXT)
            big.show(false)
            small.say(note ?: "Records every sensor".takeIf { !paired })
            showMain("Record", Ui.RED, Ui.ON_COLOR)
        }
        warning.say(listOfNotNull(settings.sensorProblem, settings.uploadProblem).joinToString("\n\n"))
        val recording = service != null
        only(
            *listOfNotNull(
                main,
                stayAwake,
                labelButton.takeIf { recording && !service.finishing },
                measurements.takeIf { recording && service.paused != true },
                pair.takeIf { !paired },
                send.takeIf { paired },
            ).toTypedArray(),
        )
        if (paired) send.detail(sendDetail())
    }

    private fun showLabelButton(running: Boolean) {
        if (running) {
            labelButton.say("End label")
            labelButton.fill(Ui.ACCENT)
            labelButton.setTextColor(Ui.ON_COLOR)
        } else {
            labelButton.say("Label")
            labelButton.fill(Ui.LABEL)
            labelButton.setTextColor(Ui.ACCENT)
        }
    }

    private fun sendDetail(): String {
        val waiting = spool(this).waiting()
        if (waiting.isEmpty()) {
            return settings.lastUpload.takeIf { it > 0 }
                ?.let { "Sent ${elapsed(System.currentTimeMillis() - it)} ago" } ?: "Nothing to send yet"
        }
        return "${waiting.sumOf { it.file.length() } / 1024 + 1} KB waiting"
    }

    private fun elapsed(millis: Long): String {
        val minutes = millis / 60_000
        return if (minutes < 60) "$minutes min" else "${minutes / 60} h ${minutes % 60} min"
    }

    private fun showMain(words: String, color: Int, textColor: Int) {
        main.say(words)
        main.fill(color)
        main.setTextColor(textColor)
    }

    private fun pressMain() {
        when {
            pairing != null -> pairing = null
            labelFrom != null -> labelFrom = null
            else -> return toggleRecording()
        }
        show()
    }

    private fun pressLabel() {
        val now = System.currentTimeMillis()
        val label = labels(this).running(now)
        if (label != null) {
            labels(this).end(now)
            note = "${label.name ?: "Label"}: saved"
            CaptureService.running?.reportNow()
        } else {
            labelFrom = now
            fillNames()
        }
        show()
    }

    private fun fillNames() {
        names.removeAllViews()
        for (name in settings.labelNames + null) {
            val chip = Chip(this, name ?: "Something else", if (name == null) "Name it on the phone" else null)
            chip.setOnClickListener { startLabel(name) }
            names.put(chip, Ui.NEAR)
        }
    }

    private fun startLabel(name: String?) {
        labels(this).start(name, labelFrom ?: return)
        labelFrom = null
        note = null
        CaptureService.running?.reportNow()
        show()
    }

    private fun toggleRecording() {
        val service = CaptureService.running
        if (service != null) {
            settings.recording = false
            note = null
            service.finish()
        } else if (ask(FOREGROUND)) {
            beginRecording()
        }
        show()
    }

    private fun beginRecording() {
        settings.recording = true
        note = null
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
        val service = CaptureService.running ?: return
        val started = service.measure(measurement) { samples ->
            measuring = null
            note = "${measurement.label}: ${if (samples > 0) "saved" else "nothing came in"}"
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            show()
        }
        if (started) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            measuring = measurement
            measuredUntil = System.currentTimeMillis() + MEASUREMENT_MILLIS
        } else {
            note = "${measurement.label}: the watch can't measure it now"
        }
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

    private fun pairWithServer(): String? {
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
                server.finishPairing(code, watchName())
            } catch (e: PairingFailed) {
                throw e
            } catch (_: IOException) {
                null // The network dropped for a moment. The code is still good.
            }
            if (registration != null) {
                settings.registration = registration
                settings.uploadProblem = null
                UploadWorker.schedule(this)
                UploadWorker.runNow(this)
                return "Paired"
            }
            if (System.currentTimeMillis() > code.expiresAt) return "The code ran out"
        }
        return null
    }

    /** What its owner calls it, such as "Galaxy Watch Ultra". The model is only a number. */
    private fun watchName() = Global.getString(contentResolver, Global.DEVICE_NAME)?.ifBlank { null } ?: Build.MODEL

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
