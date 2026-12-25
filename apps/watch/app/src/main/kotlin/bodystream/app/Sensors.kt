package bodystream.app

import bodystream.core.ColumnType.FLOAT
import bodystream.core.ColumnType.INT
import bodystream.core.Stream

/** Everything the watch can record. The README explains each column. */
object Streams {
    // All day
    val ppg = Stream(
        "ppg",
        "green" to INT, "green_status" to INT,
        "ir" to INT, "ir_status" to INT,
        "red" to INT, "red_status" to INT,
    )
    val accelerometer = Stream("accelerometer", "x" to INT, "y" to INT, "z" to INT)
    val heartRate = Stream("heart_rate", "bpm" to INT, "status" to INT)
    val beats = Stream("beats", "interval_ms" to INT, "status" to INT)
    val skinTemperature = Stream("skin_temperature", "object" to FLOAT, "ambient" to FLOAT, "status" to INT)
    val gyroscope = Stream("gyroscope", "x" to FLOAT, "y" to FLOAT, "z" to FLOAT)
    val magnetometer = Stream("magnetometer", "x" to FLOAT, "y" to FLOAT, "z" to FLOAT)
    val pressure = Stream("pressure", "hpa" to FLOAT)
    val light = Stream("light", "lux" to FLOAT)
    val steps = Stream("steps", "since_boot" to INT)
    val worn = Stream("worn", "on_wrist" to INT)

    /** The watch itself, on every change. Without it, a full battery can look like a good night. */
    val watch = Stream(
        "watch",
        "battery_percent" to INT, "charging" to INT, "screen_on" to INT, "power_saving" to INT,
        "battery_celsius" to FLOAT,
    )

    // 30 seconds, when the person asks
    val ecg = Stream("ecg", "mv" to FLOAT, "ppg_green" to INT, "lead_off" to INT, "seq" to INT)
    val ppgFast = Stream(
        "ppg_100hz",
        "green" to INT, "green_status" to INT,
        "ir" to INT, "ir_status" to INT,
        "red" to INT, "red_status" to INT,
    )
    val oxygen = Stream("oxygen", "spo2" to INT, "bpm" to INT, "status" to INT)
}

enum class Measurement(val label: String, val hint: String, val stream: Stream) {
    ECG("ECG", "Rest a finger lightly on the upper button", Streams.ecg),
    OXYGEN("Blood oxygen", "Keep your arm still, at heart height", Streams.oxygen),
    PPG("Fast light", "Keep your arm still", Streams.ppgFast),
}

const val MEASUREMENT_MILLIS = 30_000L

/** Where the sensors put their samples. [delivered] comes after each batch. */
interface Sink {
    fun add(stream: Stream, time: Long, vararg values: Number)
    fun delivered()

    /** Something the person should know. Null when it is over. */
    fun problem(message: String?)
}

/** The body sensors. The demo and samsung flavours each have their own `bodySensors()`. */
interface BodySensors {
    fun start(sink: Sink)

    /** Asks the sensors for what they still hold. It arrives through the sink soon after. */
    fun flush()

    fun stop()

    /** Returns false if the watch can't do it now. Only while the app is on screen. */
    fun startMeasurement(measurement: Measurement): Boolean
    fun stopMeasurement()
}
