package bodystream.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.VibratorManager
import android.util.Log
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import bodystream.core.LiveSamples
import bodystream.core.Recorder
import bodystream.core.Server
import bodystream.core.ServerClock
import bodystream.core.Stream

/**
 * Records all day. A foreground service, so that Android keeps it alive with the screen off. On the
 * charger it goes on running and only lets go of the sensors, as they would measure the charger.
 */
class CaptureService : Service(), Sink {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var settings: Settings
    private lateinit var recorder: Recorder
    private lateinit var body: BodySensors
    private lateinit var motion: MotionSensors
    private lateinit var watch: WatchState
    private var wakeLock: PowerManager.WakeLock? = null
    private var started = false

    private var liveLock: PowerManager.WakeLock? = null
    private val network = Executors.newCachedThreadPool()
    private var reporting = false
    private var waiting = false
    private var reportedAt = 0L

    /** True while somebody has the phone app open, as of [seenAt]. */
    private var watched = false
    private var seenAt = 0L

    /** How often whoever looks wants new samples. */
    private var everyMillis = Server.FAST_MILLIS
    private val reportMillis
        get() = when {
            !watched -> UNWATCHED_MILLIS
            everyMillis > WATCHED_MILLIS -> SLOWLY_WATCHED_MILLIS
            else -> WATCHED_MILLIS
        }

    private val live = LiveSamples()
    private val clock = ServerClock()
    private var sending = false
    private var sensing = false

    /** Samples since the start, and the newest one, per stream. */
    val counts = ConcurrentHashMap<String, Int>()
    val newest = ConcurrentHashMap<String, List<Number>>()
    var startedAt = 0L
        private set

    @Volatile
    var bpm: Int? = null
        private set

    /** How often somebody made the watch vibrate. */
    @Volatile
    var vibrated = 0
        private set

    /** On the charger. The sensors rest, and start again by themselves. Null until the battery answered. */
    var paused: Boolean? = null
        private set

    var finishing = false
        private set

    override fun onCreate() {
        super.onCreate()
        settings = Settings(this)
        recorder = Recorder(spool(this))
        body = bodySensors(this)
        motion = MotionSensors(this, handler)
        watch = WatchState(this, ::setPaused)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH)
        } catch (e: RuntimeException) {
            // Android refuses when the sensor permissions are gone.
            Log.w(TAG, "Can't record", e)
            settings.sensorProblem = "Android didn't allow recording. Check the app's permissions."
            stopSelf()
            return START_NOT_STICKY
        }
        if (!started) {
            started = true
            running = this
            startedAt = System.currentTimeMillis()
            settings.sensorProblem = null
            // Starts the sensors too, unless the watch is on its charger.
            watch.start(this)
            watch.check()
            liveLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bodystream:live")
                .apply { setReferenceCounted(false) }
            handler.post(reports)
        }
        updateWakeLock()
        UploadWorker.schedule(this)
        return START_STICKY
    }

    private fun setPaused(charging: Boolean) {
        if (paused == charging || finishing || running !== this) return
        paused = charging
        handler.removeCallbacks(rest)
        if (!charging && !sensing) {
            sensing = true
            body.start(this)
            motion.start(this)
        } else if (charging && sensing) {
            // What the sensors still hold is from before the charger.
            body.flush()
            motion.flush()
            handler.postDelayed(rest, FLUSH_MILLIS)
        }
        updateWakeLock()
        handler.post { reportNow() }
    }

    private val rest = Runnable {
        stopSensors()
        store { recorder.write() }
    }

    private fun stopSensors() {
        sensing = false
        body.stop()
        motion.stop()
        bpm = null
        // Otherwise the phone goes on showing them as if they were new.
        newest.keys.retainAll(setOf(Streams.watch.name))
        settings.sensorProblem = null
    }

    fun updateWakeLock() {
        if (settings.stayAwake && paused != true && wakeLock == null) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bodystream:capture")
                .also { @Suppress("WakelockTimeout") it.acquire() }
        } else if (!settings.stayAwake || paused == true) {
            wakeLock?.release()
            wakeLock = null
        }
    }

    override fun add(stream: Stream, time: Long, vararg values: Number) {
        counts.merge(stream.name, 1, Int::plus)
        newest[stream.name] = values.asList()
        // 1 is a good reading. Without one Samsung gives 0, or a number that means nothing.
        if (stream === Streams.heartRate) bpm = values[0].toInt().takeIf { it > 0 && values[1].toInt() == 1 }
        recorder.add(stream, time, *values)
        live.add(stream, time, values)
    }

    override fun delivered() {
        store { recorder.writeIfDue() }
        // The timer below stands still while the processor sleeps. Sensor data wakes it.
        reportIfDue()
    }

    private val reports = object : Runnable {
        override fun run() {
            watch.check()
            // Without sensors nobody else asks for it.
            if (paused == true) store { recorder.writeIfDue() }
            reportIfDue()
            handler.postDelayed(this, reportMillis)
        }
    }

    private fun reportIfDue() {
        if (SystemClock.elapsedRealtime() - reportedAt < reportMillis - 100) return
        if (watched) reportNow() else waitForLook()
    }

    /** Every 3 seconds while somebody looks at the phone app, and for every label. */
    fun reportNow() {
        if (reporting || running !== this || settings.registration == null) return
        reporting = true
        reportedAt = SystemClock.elapsedRealtime()
        network.execute {
            val seen = tryReport(0)
            handler.post {
                reporting = false
                setWatched(seen)
            }
        }
    }

    /** One question that the server answers when somebody opens the phone app, or after minutes. */
    private fun waitForLook() {
        if (waiting || running !== this || settings.registration == null) return
        waiting = true
        val askedAt = SystemClock.elapsedRealtime()
        reportedAt = askedAt
        network.execute {
            val seen = tryReport(WAIT_SECONDS)
            handler.post {
                waiting = false
                when {
                    seen != null && seen > 0 -> setWatched(seen)
                    // It did wait, so ask again. Without a network, or with an older server, once a minute.
                    seen == 0L && !watched && SystemClock.elapsedRealtime() - askedAt > UNWATCHED_MILLIS -> waitForLook()
                }
            }
        }
    }

    /** How often somebody wants samples, or 0 if nobody looks. Null if the server couldn't be reached. */
    private fun tryReport(waitSeconds: Int): Long? = try {
        val seen = report(this, waitSeconds)
        // Here already, before the processor can go back to sleep.
        if (seen > 0) liveLock?.acquire(LOST_MILLIS)
        seen
    } catch (e: IOException) {
        Log.w(TAG, "Can't report", e)
        null
    }

    private fun setWatched(seen: Long?) {
        if (running !== this) return
        val time = SystemClock.elapsedRealtime()
        if (seen != null && seen > 0) {
            seenAt = time
            everyMillis = seen
        }
        // One lost question doesn't end the live view.
        val now = seen?.let { it > 0 } ?: (watched && time - seenAt < LOST_MILLIS)
        // Nobody looks, so hold a question open. Otherwise the next one is a minute away, and so is a live view.
        if (!now && seen == 0L) waitForLook()
        if (now == watched) return
        watched = now
        handler.removeCallbacks(reports)
        handler.removeCallbacks(liveTick)
        if (now) {
            live.start()
            liveTick.run()
            // So that the totals on the phone are up to date as well.
            cut { UploadWorker.runNow(this) }
        } else {
            live.stop()
        }
        handler.post(reports)
    }

    /** Several times a second while somebody looks, or as seldom as they want. Otherwise the sensors hold samples back to save battery. */
    private val liveTick = object : Runnable {
        override fun run() {
            body.flush()
            motion.flush()
            sendLive()
            // What the sensors hand over now would otherwise wait for the next turn.
            if (everyMillis > FLUSH_MILLIS) handler.postDelayed(::sendLive, 1_000)
            handler.postDelayed(this, everyMillis)
        }
    }

    /** One piece at a time. What comes in meanwhile goes with the next one. */
    private fun sendLive() {
        val registration = settings.registration ?: return
        if (sending) return
        val samples = live.take()
        if (samples.isEmpty()) return
        sending = true
        network.execute {
            try {
                Server(BuildConfig.SERVER_URL).live(registration, samples, clock)?.let(::vibrate)
            } catch (e: IOException) {
                Log.w(TAG, "Can't send live samples", e)
            }
            handler.post { sending = false }
        }
    }

    /** Three soft pulses, for whoever asked the server for them. */
    private fun vibrate(strength: Int) {
        val pulses = VibrationEffect.createWaveform(
            longArrayOf(0, 250, 350, 250, 350, 250),
            intArrayOf(0, strength, 0, strength, 0, strength),
            -1,
        )
        // As an alarm, because the night, with the screen off, is when this is wanted.
        val alarm = VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM)
        getSystemService(VibratorManager::class.java).defaultVibrator.vibrate(pulses, alarm)
        vibrated++
    }

    override fun problem(message: String?) {
        message?.let { Log.w(TAG, it) }
        settings.sensorProblem = message
    }

    private fun store(write: () -> Unit) {
        try {
            write()
        } catch (e: IOException) {
            problem("Storage: ${e.message}")
        }
    }

    /** Calls [done] after 30 seconds with the number of samples that came in. */
    fun measure(measurement: Measurement, done: (Int) -> Unit): Boolean {
        if (paused == true) return false
        val before = counts[measurement.stream.name] ?: 0
        if (!body.startMeasurement(measurement)) return false
        handler.postDelayed({
            body.stopMeasurement()
            store { recorder.write() }
            done((counts[measurement.stream.name] ?: 0) - before)
        }, MEASUREMENT_MILLIS)
        return true
    }

    /** Collects what the sensors still hold, then stops. */
    fun finish() {
        if (finishing) return
        finishing = true
        labels(this).end(System.currentTimeMillis())
        body.flush()
        motion.flush()
        handler.postDelayed({ stopSelf() }, FLUSH_MILLIS)
    }

    /** Puts everything up to now in a block, for "Upload now". */
    fun cut(done: () -> Unit) {
        body.flush()
        motion.flush()
        handler.postDelayed({
            store { recorder.write() }
            done()
        }, FLUSH_MILLIS)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (started) {
            body.stop()
            motion.stop()
            watch.stop()
            store { recorder.write() }
        }
        wakeLock?.release()
        wakeLock = null
        liveLock?.release()
        live.stop()
        network.shutdown()
        running = null
        UploadWorker.runNow(this)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel("capture", "Recording", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, "capture")
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("Recording sensor data")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val TAG = "Bodystream"
        private const val FLUSH_MILLIS = 3_000L

        private const val WATCHED_MILLIS = 3_000L
        private const val SLOWLY_WATCHED_MILLIS = 8_000L
        private const val UNWATCHED_MILLIS = 60_000L
        private const val WAIT_SECONDS = 240
        private const val LOST_MILLIS = 15_000L

        /** The service while it records. */
        @Volatile
        var running: CaptureService? = null
            private set

        fun start(context: Context) {
            context.startForegroundService(Intent(context, CaptureService::class.java))
        }
    }
}

/** Goes on recording after the watch restarts and after an update of the app. Both stop it. */
class RestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action in RESTARTS && Settings(context).recording) CaptureService.start(context)
    }

    private companion object {
        val RESTARTS = setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)
    }
}
