package bodystream.phonemotion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import java.io.IOException
import kotlin.math.round
import bodystream.core.ColumnType.FLOAT
import bodystream.core.Recorder
import bodystream.core.StillFilter
import bodystream.core.Stream

/** The README explains each column. The names differ from the watch's, so that nobody mixes them up. */
private val accelerometer = Stream("phone_accelerometer", "x" to FLOAT, "y" to FLOAT, "z" to FLOAT)
private val gyroscope = Stream("phone_gyroscope", "x" to FLOAT, "y" to FLOAT, "z" to FLOAT)
private val orientation = Stream("phone_orientation", "x" to FLOAT, "y" to FLOAT, "z" to FLOAT, "w" to FLOAT)

/**
 * Records how the phone moves, all day. A foreground service, so that Android keeps it alive with
 * the screen off.
 *
 * With the screen off the processor goes to sleep, and then most phones drop samples. Some have
 * sensors that wake it before that happens. For the others this keeps it awake, but only while the
 * phone moves: once it lies still, only the significant motion sensor watches, which costs next to
 * nothing. When that one reports, the sensors still hold their last seconds, so the start is there.
 */
class MotionService : Service(), SensorEventListener {
    private val thread = HandlerThread("phone-motion")
    private lateinit var handler: Handler
    private lateinit var settings: MotionSettings
    private lateinit var manager: SensorManager
    private lateinit var recorder: Recorder
    private lateinit var lock: PowerManager.WakeLock
    private val filter = StillFilter(accelerometer, ::record)

    /** Null if this phone has none. Then a sleeping processor could miss the start of a walk. */
    private var watcher: Sensor? = null
    private var watching = false
    private var wokenAt = 0L
    private var started = false
    private var finishing = false

    /** True if this phone's sensors can't wake it. */
    private var needsLock = false

    /** When this keeps the processor awake: "moving", "always" or null for never. */
    val keepsAwake get() = if (!needsLock) null else if (watcher != null) "moving" else "always"

    private var recordedAt = 0L

    /** How much of the time since [startedAt] has no samples. */
    @Volatile
    var missingMillis = 0L
        private set

    var startedAt = 0L
        private set

    override fun onCreate() {
        super.onCreate()
        settings = MotionSettings(this)
        manager = getSystemService(SensorManager::class.java)
        recorder = Recorder(spool(this))
        watcher = manager.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
        lock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bodystream:motion")
            .apply { setReferenceCounted(false) }
        thread.start()
        handler = Handler(thread.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
                startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH)
            else startForeground(NOTIFICATION, notification())
        } catch (e: RuntimeException) {
            // Android doesn't always let an app start this while it is closed. Opening the app does.
            Log.w(TAG, "Can't record", e)
            stopSelf()
            return START_NOT_STICKY
        }
        if (!settings.on) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!started) {
            started = true
            startedAt = System.currentTimeMillis()
            running = this
            handler.post(::listen)
            MotionUpload.schedule(this)
        }
        return START_STICKY
    }

    private fun listen() {
        val sensors = SENSORS.keys.mapNotNull(::best)
        settings.problem =
            if (sensors.any { it.type == Sensor.TYPE_ACCELEROMETER }) null else "This phone has no motion sensor."
        needsLock = sensors.any { !it.isWakeUpSensor }
        if (needsLock) @Suppress("WakelockTimeout") lock.acquire()
        for (sensor in sensors) manager.registerListener(this, sensor, PERIOD_MICROS, MAX_DELAY_MICROS, handler)
    }

    /** The one that wakes the phone, if it can hold samples back. Otherwise it would wake it 50 times a second. */
    private fun best(type: Int): Sensor? =
        manager.getDefaultSensor(type, true)?.takeIf { it.fifoMaxEventCount >= ENOUGH_HELD }
            ?: manager.getDefaultSensor(type)

    override fun onSensorChanged(event: SensorEvent) {
        val stream = SENSORS[event.sensor.type] ?: return
        val values = event.values.copyOf(stream.columns.size)
        // A hundredth of a degree is finer than the sensor, and the rest would only make the files bigger.
        if (stream === orientation) for (i in values.indices) values[i] = round(values[i] * 10_000) / 10_000
        // Since the phone started, so a clock that is set meanwhile doesn't confuse the filter.
        filter.add(stream, event.timestamp / 1_000_000, values)
        store { recorder.writeIfDue() }
        rest()
    }

    private fun record(stream: Stream, time: Long, values: FloatArray) {
        if (stream === accelerometer) {
            if (recordedAt != 0L && time - recordedAt > LONGEST_STEP) missingMillis += time - recordedAt
            recordedAt = time
        }
        // Turned into clock time the same way as on the watch.
        val clock = System.currentTimeMillis() - SystemClock.elapsedRealtime()
        recorder.add(stream, time + clock, *values.toTypedArray())
    }

    /** Lets the processor sleep while the phone lies still, and keeps it awake while it moves. */
    private fun rest() {
        val watcher = watcher ?: return
        if (!needsLock || finishing) return
        if (!filter.still) {
            if (!lock.isHeld) @Suppress("WakelockTimeout") lock.acquire()
        } else if (lock.isHeld && SystemClock.elapsedRealtime() - wokenAt > AWAKE_MILLIS) {
            if (!watching) watching = manager.requestTriggerSensor(moved, watcher)
            if (watching) lock.release()
        }
    }

    private val moved = object : TriggerEventListener() {
        override fun onTrigger(event: TriggerEvent) {
            // Before this returns, or the processor could go back to sleep.
            @Suppress("WakelockTimeout") lock.acquire()
            handler.post {
                watching = false
                wokenAt = SystemClock.elapsedRealtime()
                manager.flush(this@MotionService)
            }
        }
    }

    private fun store(write: () -> Unit) {
        try {
            write()
        } catch (e: IOException) {
            Log.w(TAG, "Can't store", e)
            settings.problem = "Can't store on this phone: ${e.message}"
        }
    }

    /** Collects what the sensors still hold, then stops. */
    fun finish() {
        handler.post {
            if (finishing) return@post
            finishing = true
            lock.acquire(2 * FLUSH_MILLIS)
            manager.flush(this)
            handler.postDelayed({
                close()
                stopSelf()
            }, FLUSH_MILLIS)
        }
    }

    /** On the sensors' own thread, so that nothing comes in between. */
    private fun close() {
        if (!started) return
        started = false
        manager.unregisterListener(this)
        watcher?.let { manager.cancelTriggerSensor(moved, it) }
        filter.finish()
        store { recorder.write() }
        running = null
    }

    override fun onDestroy() {
        handler.post {
            close()
            lock.release()
            thread.quitSafely()
        }
        super.onDestroy()
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit

    override fun onBind(intent: Intent?): IBinder? = null

    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel("phone_motion", "Recording motion", NotificationManager.IMPORTANCE_LOW),
        )
        val open = PendingIntent.getActivity(
            this, 0, packageManager.getLaunchIntentForPackage(packageName), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, "phone_motion")
            .setSmallIcon(R.drawable.ic_motion)
            .setContentTitle("Recording this phone's motion")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val TAG = "PhoneMotion"
        private const val NOTIFICATION = 4100
        private val SENSORS = mapOf(
            Sensor.TYPE_ACCELEROMETER to accelerometer,
            Sensor.TYPE_GYROSCOPE to gyroscope,
            Sensor.TYPE_ROTATION_VECTOR to orientation,
        )

        /** 50 a second, twice as many as the watch. Enough for walking and running, and it costs little. */
        private const val PERIOD_MICROS = 20_000

        /** Sensors hold samples back for so long, which saves battery. */
        private const val MAX_DELAY_MICROS = 10_000_000
        private const val ENOUGH_HELD = 300
        /** Lying still there is one sample a second. */
        private const val LONGEST_STEP = 1_500L
        private const val AWAKE_MILLIS = 60_000L
        private const val FLUSH_MILLIS = 1_500L

        /** The service while it records. */
        @Volatile
        var running: MotionService? = null
            private set

        /** Starts it if the person wants it and it isn't there. */
        fun resume(context: Context) {
            if (running != null || !MotionSettings(context).on) return
            try {
                context.startForegroundService(Intent(context, MotionService::class.java))
            } catch (e: RuntimeException) {
                Log.w(TAG, "Can't start now", e)
            }
        }
    }
}

/** Goes on recording after the phone restarts and after an update of the app. Both stop it. */
class RestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action in RESTARTS) MotionService.resume(context)
    }

    private companion object {
        val RESTARTS = setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)
    }
}
