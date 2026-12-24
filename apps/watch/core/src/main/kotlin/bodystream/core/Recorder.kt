package bodystream.core

import java.security.SecureRandom

/**
 * Collects samples and writes them to the spool as one block every few minutes. Samples that arrive
 * together, as they do when the screen is off, stay together.
 */
class Recorder(
    private val spool: Spool,
    private val blockMillis: Long = 5 * 60_000,
    private val maxSamples: Int = 200_000,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val boot = ByteArray(8).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
    private var seq = 0
    private var startedAt = 0L
    private var samples = LinkedHashMap<String, Samples>()

    @Synchronized
    fun add(stream: Stream, time: Long, vararg values: Number) {
        if (samples.isEmpty()) startedAt = clock()
        samples.getOrPut(stream.name) { Samples(stream) }.add(time, values)
    }

    /** Call this after each delivery from a sensor. */
    @Synchronized
    fun writeIfDue() {
        if (samples.isEmpty()) return
        val age = clock() - startedAt
        // A negative age means that the watch's clock was set back.
        if (age !in 0 until blockMillis || samples.values.sumOf { it.count } >= maxSamples) write()
    }

    @Synchronized
    fun write() {
        if (samples.isEmpty()) return
        spool.put(boot, seq, gzip(encodeBlock(samples.values.toList())))
        // Only after the block is on disk. If that failed, the samples stay for the next try.
        seq++
        samples = LinkedHashMap()
    }
}
