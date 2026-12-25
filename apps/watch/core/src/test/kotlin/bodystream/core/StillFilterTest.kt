package bodystream.core

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class StillFilterTest {
    private val xyz = arrayOf("x" to ColumnType.FLOAT, "y" to ColumnType.FLOAT, "z" to ColumnType.FLOAT)
    private val pull = Stream("pull", *xyz)
    private val turn = Stream("turn", *xyz)
    private val passed = mutableMapOf(pull to mutableListOf<Long>(), turn to mutableListOf())
    private val filter = StillFilter(pull) { stream, time, _ -> passed.getValue(stream) += time }

    private fun lying(time: Long) = floatArrayOf(0.05f * (time / 20 % 3), 0f, 9.81f)
    private fun moving(time: Long) = floatArrayOf(if (time / 20 % 2 == 0L) 2f else -2f, 0f, 9.81f)

    /** 50 samples a second of both streams. The accelerometer moves when [moves] says so. */
    private fun record(seconds: LongRange, moves: (second: Long) -> Boolean) {
        for (time in seconds.first * 1_000 until (seconds.last + 1) * 1_000 step 20) {
            filter.add(turn, time, floatArrayOf(0f, 0f, 0f))
            filter.add(pull, time, if (moves(time / 1_000)) moving(time) else lying(time))
        }
    }

    private fun perSecond(stream: Stream) = passed.getValue(stream).groupingBy { it / 1_000 }.eachCount()

    @Test
    fun `keeps every sample while it moves and one a second while it lies still`() {
        record(0L..299) { it in 100..109 }
        filter.finish()
        for (stream in listOf(pull, turn)) {
            val counts = perSecond(stream)
            // The first moments count as moving, until it has been still for 30 seconds.
            assertEquals(50, counts[5])
            assertEquals(1, counts[60])
            // Two seconds before the first movement, and 30 after the last.
            assertEquals((98L..139L).toList(), counts.filterValues { it >= 49 }.keys.filter { it > 40 })
            assertEquals(1, counts[200])
            // No second is missing.
            assertEquals((0L..299L).toSet(), counts.keys)
        }
        assertTrue(filter.still)
    }

    @Test
    fun `a slow turn is movement too`() {
        for (time in 0L until 300_000 step 20) {
            // From lying to upright in five minutes.
            filter.add(pull, time, floatArrayOf(9.81f * time / 300_000, 0f, 0f))
        }
        filter.finish()
        assertFalse(filter.still)
        assertEquals(15_000, passed.getValue(pull).size)
    }

    @Test
    fun `sensors that deliver in batches give the same result`() {
        record(0L..199) { it in 100..109 }
        filter.finish()
        val expected = passed.values.map { it.toList() }
        passed.values.forEach { it.clear() }

        val other = StillFilter(pull) { stream, time, _ -> passed.getValue(stream) += time }
        for (start in 0L until 200_000 step 10_000) {
            // First ten seconds of one sensor, then the same ten of the other.
            for (time in start until start + 10_000 step 20)
                other.add(pull, time, if (time / 1_000 in 100..109) moving(time) else lying(time))
            for (time in start until start + 10_000 step 20) other.add(turn, time, floatArrayOf(0f, 0f, 0f))
        }
        other.finish()
        assertEquals(expected, passed.values.map { it.toList() })
    }

    @Test
    fun `passes the values on as they came`() {
        val got = mutableListOf<FloatArray>()
        StillFilter(pull) { _, _, values -> got += values }.apply {
            add(pull, 0, floatArrayOf(1f, 2f, 3f))
            finish()
        }
        assertContentEquals(floatArrayOf(1f, 2f, 3f), got.single())
    }
}
