package bodystream.core

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.GZIPOutputStream

enum class ColumnType(val id: String, val width: Int) {
    INT("i32", 4),
    FLOAT("f32", 4),
}

/** One kind of measurement. Every sample has a time in Unix milliseconds and one value per column. */
class Stream(val name: String, vararg val columns: Pair<String, ColumnType>)

/** What to store when the watch has no value for a column. */
const val NO_INT: Int = Int.MIN_VALUE
const val NO_FLOAT: Float = Float.NaN

/** Samples of one stream, kept in memory until they go into a block. */
internal class Samples(val stream: Stream) {
    var count = 0
        private set
    private var times = LongArray(1024)
    private var values = DoubleArray(1024 * stream.columns.size)

    fun add(time: Long, sample: Array<out Number>) {
        require(sample.size == stream.columns.size) { "${stream.name} needs ${stream.columns.size} values" }
        if (count == times.size) {
            times = times.copyOf(count * 2)
            values = values.copyOf(values.size * 2)
        }
        times[count] = time
        // A double holds every int and every float exactly.
        for (i in sample.indices) values[count * sample.size + i] = sample[i].toDouble()
        count++
    }

    fun writeTo(out: ByteBuffer) {
        for (row in 0 until count) out.putLong(times[row])
        val width = stream.columns.size
        stream.columns.forEachIndexed { column, (_, type) ->
            for (row in 0 until count) {
                val value = values[row * width + column]
                when (type) {
                    ColumnType.INT -> out.putInt(value.toInt())
                    ColumnType.FLOAT -> out.putFloat(value.toFloat())
                }
            }
        }
    }

    val size get() = count * (8 + stream.columns.sumOf { it.second.width })
}

/** The WD01 format. packages/blocks/src/index.ts describes it and reads it. */
internal fun encodeBlock(streams: List<Samples>): ByteArray {
    // Names are fixed identifiers in this app, so they need no JSON escaping.
    val header = streams.joinToString(",", """{"streams":[""", "]}") { s ->
        val columns = listOf("t" to "i64") + s.stream.columns.map { it.first to it.second.id }
        """{"name":"${s.stream.name}","count":${s.count},"columns":[""" +
            columns.joinToString(",") { """["${it.first}","${it.second}"]""" } + "]}"
    }.toByteArray()
    val out = ByteBuffer.allocate(8 + header.size + streams.sumOf { it.size }).order(ByteOrder.LITTLE_ENDIAN)
    out.put("WD01".toByteArray()).putInt(header.size).put(header)
    streams.forEach { it.writeTo(out) }
    return out.array()
}

internal fun gzip(bytes: ByteArray): ByteArray =
    ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(bytes) } }.toByteArray()
