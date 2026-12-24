package bodystream.app

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.SystemClock
import bodystream.core.Stream

/** The sensors that Samsung's SDK leaves out, through Android itself. */
class MotionSensors(context: Context, private val handler: Handler) : SensorEventListener {
    private class Source(val stream: Stream, val periodMicros: Int)

    private val manager = context.getSystemService(SensorManager::class.java)
    private val sources = mapOf(
        Sensor.TYPE_GYROSCOPE to Source(Streams.gyroscope, 40_000),
        Sensor.TYPE_MAGNETIC_FIELD to Source(Streams.magnetometer, 200_000),
        Sensor.TYPE_PRESSURE to Source(Streams.pressure, 1_000_000),
        Sensor.TYPE_LIGHT to Source(Streams.light, 1_000_000),
        Sensor.TYPE_STEP_COUNTER to Source(Streams.steps, SensorManager.SENSOR_DELAY_NORMAL),
        Sensor.TYPE_LOW_LATENCY_OFFBODY_DETECT to Source(Streams.worn, SensorManager.SENSOR_DELAY_NORMAL),
    )
    private var sink: Sink? = null

    fun start(sink: Sink) {
        this.sink = sink
        for ((type, source) in sources) {
            // The wake-up version keeps recording while the watch sleeps and wakes it to deliver.
            val sensor = manager.getDefaultSensor(type, true) ?: manager.getDefaultSensor(type) ?: continue
            manager.registerListener(this, sensor, source.periodMicros, MAX_DELAY_MICROS, handler)
        }
    }

    fun flush() {
        if (sink != null) manager.flush(this)
    }

    fun stop() {
        manager.unregisterListener(this)
        sink = null
    }

    override fun onSensorChanged(event: SensorEvent) {
        val sink = sink ?: return
        val stream = sources[event.sensor.type]?.stream ?: return
        // Events carry the time since the watch started. Turn it into clock time.
        val time = System.currentTimeMillis() - (SystemClock.elapsedRealtimeNanos() - event.timestamp) / 1_000_000
        val values = Array<Number>(stream.columns.size) { event.values[it] }
        sink.add(stream, time, *values)
        sink.delivered()
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit

    private companion object {
        const val MAX_DELAY_MICROS = 60_000_000
    }
}
