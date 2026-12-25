package bodystream.core

import com.sun.net.httpserver.HttpServer
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.nio.file.Files
import java.util.zip.GZIPInputStream
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CoreTest {
    private val dir: File = Files.createTempDirectory("spool").toFile()
    private val ppg = Stream("ppg", "green" to ColumnType.INT, "green_status" to ColumnType.INT)
    private val skin = Stream("skin_temp", "object" to ColumnType.FLOAT)
    private var now = 1_766_600_000_000

    @AfterTest
    fun cleanUp() {
        dir.deleteRecursively()
    }

    private fun recorder(spool: Spool) = Recorder(spool, clock = { now })

    private fun Spool.Block.unzipped() = GZIPInputStream(file.inputStream()).use { it.readBytes() }

    /** The same numbers are in packages/blocks/src/index.test.ts. */
    @Test
    fun `writes what the server's reader expects`() {
        val spool = Spool(dir)
        recorder(spool).apply {
            add(ppg, 1_766_600_000_000, 2_097_152, 0)
            add(ppg, 1_766_600_000_040, -5, -1)
            add(skin, 1_766_600_001_000, 33.5f)
            write()
        }
        val golden = File("../../../packages/blocks/fixtures/golden.wd1").readBytes()
        assertContentEquals(golden, spool.waiting().single().unzipped())
    }

    @Test
    fun `keeps every sample while the buffers grow`() {
        val spool = Spool(dir)
        recorder(spool).apply {
            repeat(10_000) { add(ppg, now + it, it, NO_INT) }
            write()
        }
        val bytes = spool.waiting().single().unzipped()
        val data = java.nio.ByteBuffer.wrap(bytes).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        val start = bytes.size - 10_000 * 16
        assertEquals(now + 9_999, data.getLong(start + 9_999 * 8))
        assertEquals(9_999, data.getInt(start + 80_000 + 9_999 * 4))
        assertEquals(NO_INT, data.getInt(bytes.size - 4))
    }

    @Test
    fun `cuts a block every five minutes and numbers them`() {
        val spool = Spool(dir)
        val recorder = recorder(spool)
        recorder.writeIfDue()
        repeat(3) {
            recorder.add(ppg, now, 1, 0)
            recorder.writeIfDue()
            now += 5 * 60_000
            recorder.writeIfDue()
        }
        assertEquals(listOf(0, 1, 2), spool.waiting().map { it.seq }.sorted())
        assertEquals(1, spool.waiting().map { it.boot }.toSet().size)
    }

    @Test
    fun `keeps the samples when the disk refuses them`() {
        val spool = Spool(dir)
        val recorder = recorder(spool)
        recorder.add(ppg, now, 7, 0)
        dir.deleteRecursively()
        assertFailsWith<IOException> { recorder.write() }
        dir.mkdirs()
        recorder.write()
        assertEquals(0, spool.waiting().single().seq)
    }

    @Test
    fun `drops the oldest blocks when storage is full`() {
        val spool = Spool(dir, maxBytes = 250)
        repeat(4) {
            spool.put("abcd", it, ByteArray(100))
            File(dir, "abcd-$it.wd1.gz").setLastModified(now + it * 1000)
        }
        assertEquals(listOf(2, 3), spool.waiting().map { it.seq })
    }

    @Test
    fun `drops refused blocks before good ones`() {
        val spool = Spool(dir, maxBytes = 250)
        spool.put("abcd", 0, ByteArray(100))
        spool.put("abcd", 1, ByteArray(100))
        spool.reject(spool.waiting().single { it.seq == 1 })
        spool.put("abcd", 2, ByteArray(100))
        assertEquals(setOf(0, 2), spool.waiting().map { it.seq }.toSet())
        assertEquals(2, dir.listFiles()!!.size)
    }

    @Test
    fun `clears half-written files at start`() {
        File(dir, "abcd-1.tmp").writeText("half")
        assertTrue(Spool(dir).waiting().isEmpty())
        assertTrue(dir.listFiles().orEmpty().isEmpty())
    }

    @Test
    fun `removes a block only when the server has it`() {
        val spool = Spool(dir)
        repeat(4) { spool.put("abcd", it, byteArrayOf(1)) }
        val answers = mapOf("0" to 201, "1" to 200, "2" to 409, "3" to 500)
        withServer({ path -> answers.getValue(path.substringAfterLast('/')) }) { server ->
            assertFailsWith<IOException> { uploadAll(spool, server, Registration("id", "token")) }
        }
        assertEquals(listOf(3), spool.waiting().map { it.seq })
        assertTrue(File(dir, "abcd-2.wd1.gz.rejected").exists())
    }

    @Test
    fun `keeps everything when the watch was removed from the account`() {
        val spool = Spool(dir)
        repeat(2) { spool.put("abcd", it, byteArrayOf(1)) }
        withServer({ 401 }) { assertFalse(uploadAll(spool, it, Registration("id", "token"))) }
        assertEquals(2, spool.waiting().size)
    }

    private fun withServer(status: (String) -> Int, test: (Server) -> Unit) {
        val http = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        http.createContext("/") { exchange ->
            exchange.requestBody.readBytes()
            exchange.sendResponseHeaders(status(exchange.requestURI.path), -1)
            exchange.close()
        }
        http.start()
        try {
            test(Server("http://127.0.0.1:${http.address.port}"))
        } finally {
            http.stop(0)
        }
    }

    @Test
    fun `labels survive a restart, and wait until the server has them`() {
        val file = File(dir, "labels.json")
        Labels(file).start("Walk", now)
        val started = Labels(file).waiting().single()
        assertEquals(Label(started.id, "Walk", now, null), started)

        val labels = Labels(file)
        labels.sent(listOf(started))
        assertEquals(emptyList(), labels.waiting())
        assertEquals(started, Labels(file).running(now + 1))

        labels.end(now + 60_000)
        // An answer that comes late was about the label before it ended.
        labels.sent(listOf(started))
        assertEquals(listOf(started.copy(endsAt = now + 60_000)), Labels(file).waiting())
        labels.sent(labels.waiting())
        assertEquals("[]", file.readText())
    }

    @Test
    fun `a new label ends the one before, and a forgotten one stays without an end`() {
        val labels = Labels(File(dir, "labels.json"))
        labels.start("Walk", now)
        labels.start(null, now + 60_000)
        assertEquals(listOf(now + 60_000, null), labels.waiting().map { it.endsAt })
        val muchLater = now + 60_000 + Labels.LONGEST_MILLIS
        assertEquals(null, labels.running(muchLater))
        labels.end(muchLater)
        assertEquals(listOf(now + 60_000, null), labels.waiting().map { it.endsAt })
    }
}
