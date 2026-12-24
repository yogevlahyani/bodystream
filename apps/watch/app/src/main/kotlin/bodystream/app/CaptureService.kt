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
import android.util.Log
import java.io.IOException
import bodystream.core.Recorder
import bodystream.core.Stream

/** Records all day. A foreground service, so that Android keeps it alive with the screen off. */
class CaptureService : Service(), Sink {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var settings: Settings
    private lateinit var recorder: Recorder
    private lateinit var body: BodySensors
    private lateinit var motion: MotionSensors
    private var wakeLock: PowerManager.WakeLock? = null
    private var started = false

    override fun onCreate() {
        super.onCreate()
        settings = Settings(this)
        recorder = Recorder(spool(this))
        body = bodySensors(this)
        motion = MotionSensors(this, handler)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH)
        } catch (e: RuntimeException) {
            // Android refuses when the sensor permissions are gone.
            Log.w(TAG, "Can't record", e)
            settings.problem = "Android didn't allow recording. Check the app's permissions."
            stopSelf()
            return START_NOT_STICKY
        }
        if (!started) {
            started = true
            running = this
            settings.problem = null
            body.start(this)
            motion.start(this)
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

    override fun add(stream: Stream, time: Long, vararg values: Number) = recorder.add(stream, time, *values)

    override fun delivered() = store { recorder.writeIfDue() }

    override fun problem(message: String) {
        Log.w(TAG, message)
        settings.problem = message
    }

    private fun store(write: () -> Unit) {
        try {
            write()
        } catch (e: IOException) {
            problem("Storage: ${e.message}")
        }
    }

    fun measure(measurement: Measurement, done: () -> Unit): Boolean {
        if (!body.startMeasurement(measurement)) return false
        handler.postDelayed({
            body.stopMeasurement()
            store { recorder.write() }
            done()
        }, MEASUREMENT_MILLIS)
        return true
    }

    /** Collects what the sensors still hold, then stops. */
    fun finish() {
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
            store { recorder.write() }
        }
        wakeLock?.release()
        wakeLock = null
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

        /** The service while it records. Only used on the main thread. */
        var running: CaptureService? = null
            private set

        fun start(context: Context) {
            context.startForegroundService(Intent(context, CaptureService::class.java))
        }
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED && Settings(context).recording) CaptureService.start(context)
    }
}
