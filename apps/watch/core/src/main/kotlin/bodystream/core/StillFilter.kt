package bodystream.core

import kotlin.math.abs

/**
 * Passes on every sample while something moves, and one a second of each stream while it lies still.
 * A phone lies on a table for much of the day, and there every sample says the same.
 *
 * Only the accelerometer decides, on the times of the samples and not on when they arrive, because
 * sensors deliver whole batches. So every sample waits here until the next [BEFORE] milliseconds
 * are known. That way the start of a movement is there in full too.
 */
class StillFilter(
    private val accelerometer: Stream,
    private val pass: (stream: Stream, time: Long, values: FloatArray) -> Unit,
) {
    private class Sample(val time: Long, val values: FloatArray)

    private class Waiting {
        val samples = ArrayDeque<Sample>()
        var passedAt = Long.MIN_VALUE
    }

    private class Span(val from: Long, var to: Long)

    private val waiting = LinkedHashMap<Stream, Waiting>()
    private val moving = ArrayDeque<Span>()
    private var rest: FloatArray? = null
    private var seen = Long.MIN_VALUE

    /** True if nothing moved in the last [AFTER] milliseconds, by the newest sample. */
    val still get() = moving.isNotEmpty() && moving.last().to < seen

    /** Times may count from anywhere, but must not jump. Values are in m/s² for the accelerometer. */
    fun add(stream: Stream, time: Long, values: FloatArray) {
        waiting.getOrPut(stream) { Waiting() }.samples += Sample(time, values)
        if (stream !== accelerometer) return
        look(time, values)
        passUntil(time - BEFORE)
    }

    /** Passes on what still waits. For the end of a recording. */
    fun finish() = passUntil(Long.MAX_VALUE)

    private fun look(time: Long, values: FloatArray) {
        seen = time
        val old = rest
        if (old != null && values.indices.all { abs(values[it] - old[it]) <= LIMIT }) return
        rest = values
        val last = moving.lastOrNull()
        if (last != null && time - BEFORE <= last.to) last.to = time + AFTER
        else moving += Span(time - BEFORE, time + AFTER)
    }

    private fun passUntil(until: Long) {
        for ((stream, line) in waiting) {
            while (line.samples.isNotEmpty() && line.samples.first().time <= until) {
                val sample = line.samples.removeFirst()
                val moves = moving.any { sample.time in it.from..it.to }
                if (!moves && line.passedAt != Long.MIN_VALUE && sample.time - line.passedAt < STILL_EVERY) continue
                line.passedAt = sample.time
                pass(stream, sample.time, sample.values)
            }
        }
        // What is older than every sample that can still come is of no more use.
        while (moving.size > 1 && moving.first().to < until - KEPT) moving.removeFirst()
    }

    private companion object {
        /** m/s² on one axis: a tilt of about two degrees. Noise and typing on the same table stay below. */
        const val LIMIT = 0.3f
        const val BEFORE = 2_000L
        const val AFTER = 30_000L
        const val STILL_EVERY = 1_000L
        const val KEPT = 5 * 60_000L
    }
}
