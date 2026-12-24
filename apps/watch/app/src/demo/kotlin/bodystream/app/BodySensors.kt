package bodystream.app

import android.content.Context
import android.os.Handler
import android.os.Looper
import kotlin.math.PI
import kotlin.math.sin

internal val EXTRA_PERMISSIONS = emptyList<String>()

/** A made-up heart at 60 beats a minute, for emulators. */
fun bodySensors(@Suppress("UNUSED_PARAMETER") context: Context): BodySensors = object : BodySensors {
    private val handler = Handler(Looper.getMainLooper())
    private var sink: Sink? = null
    private var measuring: Measurement? = null
    private var last = 0L

    private val tick = object : Runnable {
        override fun run() {
            deliver()
            handler.postDelayed(this, 1_000)
        }
    }

    private fun wave(time: Long) = sin(2 * PI * (time % 1_000) / 1_000)

    private fun deliver() {
        val sink = sink ?: return
        val now = System.currentTimeMillis()
        for (t in last until now step 40) {
            val light = (2_000_000 + 20_000 * wave(t)).toInt()
            sink.add(Streams.ppg, t, light, 0, light / 2, 0, light / 3, 0)
            sink.add(Streams.accelerometer, t, 0, 0, 4_096)
        }
        sink.add(Streams.heartRate, now, 60, 1)
        sink.add(Streams.beats, now, 1_000, 0)
        sink.add(Streams.skinTemperature, now, 33.5f, 28f, 0)
        when (measuring) {
            Measurement.ECG -> for (t in last until now step 2) sink.add(Streams.ecg, t, wave(t), 0, 0, 0)
            Measurement.PPG -> for (t in last until now step 10) sink.add(Streams.ppgFast, t, 1, 0, 1, 0, 1, 0)
            Measurement.OXYGEN -> sink.add(Streams.oxygen, now, 98, 60, 2)
            null -> Unit
        }
        last = now
        sink.delivered()
    }

    override fun start(sink: Sink) {
        this.sink = sink
        last = System.currentTimeMillis()
        handler.postDelayed(tick, 1_000)
    }

    override fun flush() = deliver()

    override fun stop() {
        handler.removeCallbacks(tick)
        sink = null
    }

    override fun startMeasurement(measurement: Measurement): Boolean {
        measuring = measurement
        return true
    }

    override fun stopMeasurement() {
        measuring = null
    }
}
