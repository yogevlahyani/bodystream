package bodystream.core

import java.io.File
import java.io.FileOutputStream

/** Blocks waiting on the watch's storage until the server has them. */
class Spool(private val dir: File, private val maxBytes: Long = 1L shl 30) {
    class Block(val boot: String, val seq: Int, val file: File)

    init {
        dir.mkdirs()
        dir.listFiles { f -> f.name.endsWith(".tmp") }?.forEach { it.delete() }
    }

    /** The block is on disk under its final name when this returns, or not there at all. */
    @Synchronized
    fun put(boot: String, seq: Int, bytes: ByteArray) {
        val tmp = File(dir, "$boot-$seq.tmp")
        FileOutputStream(tmp).use {
            it.write(bytes)
            it.fd.sync()
        }
        check(tmp.renameTo(File(dir, "$boot-$seq$SUFFIX"))) { "Could not store block $seq" }
        dropOldest()
    }

    /** Oldest first. */
    @Synchronized
    fun waiting(): List<Block> =
        dir.listFiles().orEmpty().mapNotNull { file ->
            val match = NAME.matchEntire(file.name) ?: return@mapNotNull null
            Block(match.groupValues[1], match.groupValues[2].toInt(), file)
        }.sortedWith(compareBy({ it.file.lastModified() }, { it.boot }, { it.seq }))

    @Synchronized
    fun remove(block: Block) {
        block.file.delete()
    }

    /** Sets aside a block that the server will never accept, so that it doesn't hold up the rest. */
    @Synchronized
    fun reject(block: Block) {
        block.file.renameTo(File(dir, block.file.name + REJECTED))
    }

    private fun dropOldest() {
        val files = dir.listFiles().orEmpty()
        var total = files.sumOf { it.length() }
        // What the server refused goes first. It is only kept in case someone wants to look at it.
        for (file in files.filter { it.name.endsWith(REJECTED) } + waiting().map { it.file }) {
            if (total <= maxBytes) return
            total -= file.length()
            file.delete()
        }
    }

    private companion object {
        const val SUFFIX = ".wd1.gz"
        const val REJECTED = ".rejected"
        val NAME = Regex("""([a-z0-9]+)-(\d+)\.wd1\.gz""")
    }
}
