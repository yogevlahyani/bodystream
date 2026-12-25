package bodystream.app

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.samsung.android.service.health.tracking.ConnectionListener
import com.samsung.android.service.health.tracking.HealthTracker
import com.samsung.android.service.health.tracking.HealthTrackerException
import com.samsung.android.service.health.tracking.HealthTrackingService
import com.samsung.android.service.health.tracking.data.DataPoint
import com.samsung.android.service.health.tracking.data.HealthTrackerType
import com.samsung.android.service.health.tracking.data.PpgType
import com.samsung.android.service.health.tracking.data.ValueKey
import java.util.concurrent.ConcurrentHashMap
import bodystream.core.NO_FLOAT
import bodystream.core.NO_INT

internal val EXTRA_PERMISSIONS =
    listOf("com.samsung.android.hardware.sensormanager.permission.READ_ADDITIONAL_HEALTH_DATA")

fun bodySensors(context: Context): BodySensors = SamsungSensors(context.applicationContext)

private class SamsungSensors(private val context: Context) : BodySensors, ConnectionListener {
    private val handler = Handler(Looper.getMainLooper())
    private val trackers = mutableMapOf<HealthTrackerType, HealthTracker>()

    /** The flushes that Samsung hasn't finished yet, and when they were asked for. */
    private val flushing = ConcurrentHashMap<HealthTrackerType, Long>()
    private var service: HealthTrackingService? = null
    private var sink: Sink? = null
    private var measuring: HealthTracker? = null

    override fun start(sink: Sink) {
        this.sink = sink
        if (BuildConfig.HAS_SAMSUNG_SDK) {
            connect()
        } else {
            sink.problem("Built without Samsung's SDK, so no heart, light, ECG or oxygen data")
        }
    }

    private fun connect() {
        if (sink != null) service = HealthTrackingService(this, context).also { it.connectService() }
    }

    override fun onConnectionSuccess() {
        handler.post {
            val sink = sink ?: return@post
            val missing = CONTINUOUS.filterNot(::track)
            sink.problem(
                if (missing.isEmpty()) null else "Not on this watch: ${missing.joinToString { it.name }}",
            )
        }
    }

    override fun onConnectionEnded() = retryLater("Samsung's sensor service stopped")

    override fun onConnectionFailed(exception: HealthTrackerException) =
        retryLater("Samsung's sensor service: ${exception.message}")

    private fun retryLater(message: String) {
        handler.post {
            val sink = sink ?: return@post
            sink.problem(message)
            trackers.clear()
            measuring = null
            handler.postDelayed(::connect, RETRY_MILLIS)
        }
    }

    private fun open(type: HealthTrackerType): HealthTracker? {
        val service = service ?: return null
        if (type !in service.trackingCapability.supportHealthTrackerTypes) return null
        return if (type == HealthTrackerType.PPG_CONTINUOUS || type == HealthTrackerType.PPG_ON_DEMAND) {
            service.getHealthTracker(type, setOf(PpgType.GREEN, PpgType.IR, PpgType.RED))
        } else {
            service.getHealthTracker(type)
        }
    }

    private fun track(type: HealthTrackerType): Boolean {
        val tracker = open(type) ?: return false
        tracker.setEventListener(listener(type))
        trackers[type] = tracker
        return true
    }

    private fun listener(type: HealthTrackerType) = object : HealthTracker.TrackerEventListener {
        override fun onDataReceived(points: List<DataPoint>) {
            val sink = sink ?: return
            points.forEach { sink.store(type, it) }
            sink.delivered()
        }

        override fun onFlushCompleted() {
            flushing.remove(type)
        }

        override fun onError(error: HealthTracker.TrackerError) {
            sink?.problem(
                if (error == HealthTracker.TrackerError.SDK_POLICY_ERROR) {
                    "Samsung blocks its sensors. Turn on developer mode: Settings, Apps, Health Sensor Service, " +
                        "tap its title ten times. Then stop and record again."
                } else {
                    "$type: $error"
                },
            )
        }
    }

    override fun flush() {
        val now = SystemClock.elapsedRealtime()
        for ((type, tracker) in trackers) {
            // Several times a second in the live view, so don't pile them up.
            if (now - (flushing[type] ?: -FLUSH_MILLIS) < FLUSH_MILLIS) continue
            flushing[type] = now
            tracker.flush()
        }
    }

    override fun stop() {
        sink = null
        handler.removeCallbacksAndMessages(null)
        stopMeasurement()
        trackers.values.forEach { it.unsetEventListener() }
        trackers.clear()
        service?.disconnectService()
        service = null
    }

    override fun startMeasurement(measurement: Measurement): Boolean {
        if (measuring != null) return false
        val type = when (measurement) {
            Measurement.ECG -> HealthTrackerType.ECG_ON_DEMAND
            Measurement.PPG -> HealthTrackerType.PPG_ON_DEMAND
            Measurement.OXYGEN -> HealthTrackerType.SPO2_ON_DEMAND
        }
        measuring = open(type)?.also { it.setEventListener(listener(type)) }
        return measuring != null
    }

    override fun stopMeasurement() {
        measuring?.unsetEventListener()
        measuring = null
    }

    private companion object {
        const val RETRY_MILLIS = 60_000L
        const val FLUSH_MILLIS = 1_000L
        val CONTINUOUS = listOf(
            HealthTrackerType.PPG_CONTINUOUS,
            HealthTrackerType.ACCELEROMETER_CONTINUOUS,
            HealthTrackerType.HEART_RATE_CONTINUOUS,
            HealthTrackerType.SKIN_TEMPERATURE_CONTINUOUS,
        )
    }
}

// Samsung leaves some values empty, for example in all but the first point of a batch.
private fun DataPoint.int(key: ValueKey<Int>): Int = (getValue(key) as Int?) ?: NO_INT
private fun DataPoint.float(key: ValueKey<Float>): Float = (getValue(key) as Float?) ?: NO_FLOAT

private fun Sink.store(type: HealthTrackerType, p: DataPoint) {
    val time = p.timestamp
    when (type) {
        HealthTrackerType.PPG_CONTINUOUS, HealthTrackerType.PPG_ON_DEMAND -> add(
            if (type == HealthTrackerType.PPG_CONTINUOUS) Streams.ppg else Streams.ppgFast,
            time,
            p.int(ValueKey.PpgSet.PPG_GREEN), p.int(ValueKey.PpgSet.GREEN_STATUS),
            p.int(ValueKey.PpgSet.PPG_IR), p.int(ValueKey.PpgSet.IR_STATUS),
            p.int(ValueKey.PpgSet.PPG_RED), p.int(ValueKey.PpgSet.RED_STATUS),
        )
        HealthTrackerType.ACCELEROMETER_CONTINUOUS -> add(
            Streams.accelerometer,
            time,
            p.int(ValueKey.AccelerometerSet.ACCELEROMETER_X),
            p.int(ValueKey.AccelerometerSet.ACCELEROMETER_Y),
            p.int(ValueKey.AccelerometerSet.ACCELEROMETER_Z),
        )
        HealthTrackerType.HEART_RATE_CONTINUOUS -> {
            add(
                Streams.heartRate,
                time,
                p.int(ValueKey.HeartRateSet.HEART_RATE),
                p.int(ValueKey.HeartRateSet.HEART_RATE_STATUS),
            )
            // With the screen off, the first point holds the beats of the whole batch.
            val beats: List<Int>? = p.getValue(ValueKey.HeartRateSet.IBI_LIST)
            val statuses: List<Int>? = p.getValue(ValueKey.HeartRateSet.IBI_STATUS_LIST)
            beats?.forEachIndexed { i, ms -> add(Streams.beats, time, ms, statuses?.getOrNull(i) ?: NO_INT) }
        }
        HealthTrackerType.SKIN_TEMPERATURE_CONTINUOUS -> add(
            Streams.skinTemperature,
            time,
            p.float(ValueKey.SkinTemperatureSet.OBJECT_TEMPERATURE),
            p.float(ValueKey.SkinTemperatureSet.AMBIENT_TEMPERATURE),
            p.int(ValueKey.SkinTemperatureSet.STATUS),
        )
        HealthTrackerType.ECG_ON_DEMAND -> add(
            Streams.ecg,
            time,
            p.float(ValueKey.EcgSet.ECG_MV),
            p.int(ValueKey.EcgSet.PPG_GREEN),
            p.int(ValueKey.EcgSet.LEAD_OFF),
            p.int(ValueKey.EcgSet.SEQUENCE),
        )
        HealthTrackerType.SPO2_ON_DEMAND -> add(
            Streams.oxygen,
            time,
            p.int(ValueKey.SpO2Set.SPO2),
            p.int(ValueKey.SpO2Set.HEART_RATE),
            p.int(ValueKey.SpO2Set.STATUS),
        )
        else -> Unit
    }
}
