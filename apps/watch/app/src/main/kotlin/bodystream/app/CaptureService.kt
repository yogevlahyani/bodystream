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
import android.util.Log
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import bodystream.core.LiveSamples
import bodystream.core.Recorder
import bodystream.core.Server
import bodystream.core.ServerClock
import bodystream.core.Stream

/** Records all day. A foreground service, so that Android keeps it alive with the screen off. */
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

    private val live = LiveSamples()
    private val clock = ServerClock()
    private var sending = false

    /** Samples since the start, and the newest one, per stream. */
    val counts = ConcurrentHashMap<String, Int>()
    val newest = ConcurrentHashMap<String, List<Number>>()
    var startedAt = 0L
        private set

    @Volatile
    var bpm: Int? = null
        private set

    var finishing = false
        private set

    override fun onCreate() {
        super.onCreate()
        settings = Settings(this)
        recorder = Recorder(spool(this))
        body = bodySensors(this)
        motion = MotionSensors(this, handler)
        watch = WatchState(this)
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
            body.start(this)
            motion.start(this)
            watch.start(this)
            liveLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bodystream:live")
                .apply { setReferenceCounted(false) }
            handler.post(reports)
        }
        updateWakeLock()
        UploadWorker.schedule(this)
        return START_STICKY
    }

    fun updateWakeLock() {
        if (settings.stayAwake && wakeLock == null) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bodystream:capture")
                .also { @Suppress("WakelockTimeout") it.acquire() }
        } else if (!settings.stayAwake) {
            wakeLock?.release()
            wakeLock = null
        }
    }

    override fun add(stream: Stream, time: Long, vararg values: Number) {
        counts.merge(stream.name, 1, Int::plus)
        newest[stream.name] = values.asList()
        // Samsung gives 0 while it has no reading.
        if (stream === Streams.heartRate) bpm = values[0].toInt().takeIf { it > 0 }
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
            reportIfDue()
            handler.postDelayed(this, if (watched) WATCHED_MILLIS else UNWATCHED_MILLIS)
        }
    }

    private fun reportIfDue() {
        val wait = if (watched) WATCHED_MILLIS else UNWATCHED_MILLIS
        if (SystemClock.elapsedRealtime() - reportedAt < wait - 100) return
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
                    seen == true -> setWatched(seen)
                    // It did wait, so ask again. Without a network, or with an older server, once a minute.
                    seen == false && !watched && SystemClock.elapsedRealtime() - askedAt > UNWATCHED_MILLIS -> waitForLook()
                }
            }
        }
    }

    /** Null means that the server couldn't be reached. */
    private fun tryReport(waitSeconds: Int): Boolean? = try {
        val seen = report(this, waitSeconds)
        // Here already, before the processor can go back to sleep.
        if (seen) liveLock?.acquire(LOST_MILLIS)
        seen
    } catch (e: IOException) {
        Log.w(TAG, "Can't report", e)
        null
    }

    private fun setWatched(seen: Boolean?) {
        if (running !== this) return
        val time = SystemClock.elapsedRealtime()
        if (seen == true) seenAt = time
        // One lost question doesn't end the live view.
        val now = seen ?: (watched && time - seenAt < LOST_MILLIS)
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
            if (seen == false) waitForLook()
        }
        handler.post(reports)
    }

    /** Several times a second while somebody looks. Otherwise the sensors hold samples back to save battery. */
    private val liveTick = object : Runnable {
        override fun run() {
            body.flush()
            motion.flush()
            sendLive()
            handler.postDelayed(this, LIVE_MILLIS)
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
                Server(BuildConfig.SERVER_URL).live(registration, samples, clock)
            } catch (e: IOException) {
                Log.w(TAG, "Can't send live samples", e)
            }
            handler.post { sending = false }
        }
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
        private const val UNWATCHED_MILLIS = 60_000L
        private const val WAIT_SECONDS = 240
        private const val LIVE_MILLIS = 250L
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
