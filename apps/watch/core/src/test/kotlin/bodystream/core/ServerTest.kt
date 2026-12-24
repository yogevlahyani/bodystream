package bodystream.core

import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse.BodyHandlers
import java.nio.file.Files
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.json.JSONArray
import org.json.JSONObject
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable

/** The watch's own code against a running server: pair, record, upload, and read back as the user. */
@EnabledIfEnvironmentVariable(named = "BODYSTREAM_URL", matches = "http.+")
class ServerTest {
    private val url = System.getenv("BODYSTREAM_URL").orEmpty()
    private val http = HttpClient.newHttpClient()
    private var session = ""

    private fun call(method: String, path: String, body: JSONObject? = null, vararg headers: Pair<String, String>) =
        HttpRequest.newBuilder(URI(url + path))
            .method(method, body?.let { HttpRequest.BodyPublishers.ofString("$it") } ?: HttpRequest.BodyPublishers.noBody())
            .header("Content-Type", "application/json")
            .apply { headers.forEach { header(it.first, it.second) } }
            .apply { if (session != "") header("Authorization", "Bearer $session") }
            .build()
            .let { http.send(it, BodyHandlers.ofString()) }
            .also { check(it.statusCode() < 300) { "$method $path: ${it.statusCode()} ${it.body()}" } }

    @Test
    fun `from sensor to server`() {
        val email = "${UUID.randomUUID()}@example.com"
        val person = JSONObject().put("email", email).put("password", "correct horse battery").put("name", "Test")
        val signUp = call("POST", "/api/auth/sign-up/email", person, "x-signup-code" to System.getenv("SIGNUP_CODE"))
        session = signUp.headers().firstValue("set-auth-token").get()

        val server = Server(url)
        val code = server.startPairing()
        assertNull(server.finishPairing(code, "Test watch"))
        call("GET", "/api/auth/device?user_code=${code.userCode}")
        call("POST", "/api/auth/device/approve", JSONObject().put("userCode", code.userCode))
        Thread.sleep(code.intervalMillis + 200)
        val registration = assertNotNull(server.finishPairing(code, "Test watch"))

        val dir = Files.createTempDirectory("spool").toFile()
        val spool = Spool(dir)
        val now = System.currentTimeMillis()
        Recorder(spool).apply {
            repeat(7_500) { add(Stream("ppg", "green" to ColumnType.INT), now - 300_000 + it * 40L, it) }
            write()
            add(Stream("skin_temp", "object" to ColumnType.FLOAT), now, 33.5f)
            write()
        }
        assertTrue(uploadAll(spool, server, registration))
        assertTrue(spool.waiting().isEmpty())
        dir.deleteRecursively()

        val blocks = JSONObject(call("GET", "/v1/blocks").body()).getJSONArray("blocks")
        assertEquals(2, blocks.length())
        val stream = blocks.getJSONObject(0).getJSONArray("streams").getJSONObject(0)
        assertEquals("ppg" to 7_500, stream.getString("name") to stream.getInt("count"))
        val device = JSONArray(call("GET", "/v1/devices").body()).getJSONObject(0)
        assertEquals("Test watch", device.getString("name"))
    }
}
