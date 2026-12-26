package bodystream.core

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The watch's place on the server: it can upload its own blocks and nothing else. */
class Registration(val deviceId: String, val token: String)

class PairingCode(val userCode: String, val deviceCode: String, val intervalMillis: Long, val expiresAt: Long)

/**
 * What the server says back: whether someone has the phone app open, how often they want new samples,
 * and the names to offer for labels.
 */
class ReportAnswer(val watched: Boolean, val everyMillis: Long, val labelNames: List<String>)

enum class UploadResult { STORED, REFUSED, UNPAIRED }

class PairingFailed(message: String) : IOException(message)

class Server(private val baseUrl: String) {
    private class Answer(val status: Int, val body: String) {
        val ok get() = status in 200..299

        fun json(): JSONObject = try {
            JSONObject(body)
        } catch (e: JSONException) {
            throw IOException("Unexpected answer from the server ($status)", e)
        }
    }

    /** Step 1: the code to show on the watch. The person types it into the phone app. */
    fun startPairing(): PairingCode {
        val answer = post("/api/auth/device/code", JSONObject().put("client_id", CLIENT_ID))
        if (!answer.ok) throw IOException("The server answered ${answer.status}")
        val json = answer.json()
        return PairingCode(
            userCode = json.getString("user_code"),
            deviceCode = json.getString("device_code"),
            intervalMillis = json.getLong("interval") * 1000,
            expiresAt = System.currentTimeMillis() + json.getLong("expires_in") * 1000,
        )
    }

    /** Step 2: ask every [PairingCode.intervalMillis]. Null means that the code isn't approved yet. */
    fun finishPairing(code: PairingCode, name: String): Registration? {
        val answer = post(
            "/api/auth/device/token",
            JSONObject()
                .put("grant_type", "urn:ietf:params:oauth:grant-type:device_code")
                .put("device_code", code.deviceCode)
                .put("client_id", CLIENT_ID),
        )
        if (!answer.ok) {
            when (answer.json().optString("error")) {
                "authorization_pending", "slow_down" -> return null
                "expired_token" -> throw PairingFailed("The code ran out")
                "access_denied" -> throw PairingFailed("Refused on the phone")
                else -> throw PairingFailed("Pairing failed (${answer.status})")
            }
        }
        // This session could read the whole account. Swap it for a token that can only upload.
        val session = answer.json().getString("access_token")
        val device = post("/v1/devices", JSONObject().put("name", name), session)
        runCatching { post("/api/auth/sign-out", JSONObject(), session) }
        if (!device.ok) throw PairingFailed("Pairing failed (${device.status})")
        return device.json().run { Registration(getString("id"), getString("token")) }
    }

    /** Throws an IOException when it's worth trying again later. */
    fun upload(registration: Registration, block: Spool.Block): UploadResult {
        val path = "/v1/blocks/${encode(registration.deviceId)}/${block.boot}/${block.seq}"
        val answer = send(path, "application/gzip", block.file, registration.token)
        return when (answer.status) {
            200, 201 -> UploadResult.STORED
            400, 409, 413 -> UploadResult.REFUSED
            401 -> UploadResult.UNPAIRED
            else -> throw IOException("The server answered ${answer.status}")
        }
    }

    /**
     * How the watch is doing, the newest sample of each stream, and the labels. Null means that the
     * watch was removed from the account. While nobody looks, the server holds its answer back for up
     * to [waitSeconds], so that the watch hears at once when somebody does. Throws an IOException when
     * it's worth trying again later.
     */
    fun report(
        registration: Registration,
        recording: Boolean,
        problem: String?,
        values: Map<String, List<Number>>,
        labels: List<Label>,
        waitSeconds: Int = 0,
        /** On the charger. It goes on by itself. */
        paused: Boolean = false,
    ): ReportAnswer? {
        val json = JSONObject()
            .put("recording", recording)
            .put("paused", paused)
            .put("problem", problem?.take(300) ?: JSONObject.NULL)
            .put("values", JSONObject(values.mapValues { (_, sample) -> JSONArray(sample.map(::plain)) }))
            .put("labels", JSONArray(labels.map(::json)))
        val path = "/v1/watch/${encode(registration.deviceId)}?wait=$waitSeconds"
        val answer = request(path, "application/json", registration.token, waitMillis = waitSeconds * 1_000) {
            it.write(json.toString().toByteArray())
        }
        if (answer.status == 401) return null
        if (!answer.ok) throw IOException("The server answered ${answer.status}")
        val told = answer.json()
        val names = told.getJSONArray("names")
        // An older server doesn't say how often.
        val every = told.optLong("every", FAST_MILLIS).coerceIn(FAST_MILLIS, SLOW_MILLIS)
        return ReportAnswer(told.getBoolean("watched"), every, List(names.length(), names::getString))
    }

    /**
     * The samples of the last moment, from [LiveSamples.take]. Losing some only costs the live view.
     * Returns how strong the watch should vibrate now, from 1 to 255, or null.
     */
    fun live(registration: Registration, streams: Map<String, List<List<Number>>>, clock: ServerClock): Int? {
        val json = JSONObject()
            .put("vibrates", true)
            .put("sentAt", System.currentTimeMillis())
            .put("clock", clock.ahead ?: JSONObject.NULL)
            .put("streams", JSONObject(streams.mapValues { (_, samples) -> JSONArray(samples.map(::sample)) }))
        val started = System.nanoTime()
        val path = "/v1/watch/${encode(registration.deviceId)}/samples"
        val answer = request(path, "application/json", registration.token, keepOpen = true) {
            it.write(json.toString().toByteArray())
        }
        if (!answer.ok) throw IOException("The server answered ${answer.status}")
        val took = (System.nanoTime() - started) / 1_000_000
        val told = answer.json()
        clock.answered(told.getLong("now"), took, System.currentTimeMillis())
        return told.optInt("vibrate").takeIf { it in 1..255 }
    }

    private fun sample(values: List<Number>) =
        JSONArray(values.map { if (it == NO_INT || !it.toDouble().isFinite()) JSONObject.NULL else it })

    /** JSON has no "nothing" for a number. */
    private fun plain(value: Number): Number =
        if (value == NO_INT || !value.toDouble().isFinite()) 0 else value

    private fun json(label: Label) = JSONObject()
        .put("id", label.id)
        .put("name", label.name ?: JSONObject.NULL)
        .put("startsAt", label.startsAt)
        .put("endsAt", label.endsAt ?: JSONObject.NULL)

    private fun post(path: String, json: JSONObject, token: String? = null) =
        request(path, "application/json", token) { it.write(json.toString().toByteArray()) }

    private fun send(path: String, type: String, file: File, token: String) =
        request(path, type, token, file.length()) { out -> file.inputStream().use { it.copyTo(out) } }

    private fun request(
        path: String,
        type: String,
        token: String?,
        length: Long? = null,
        waitMillis: Int = 0,
        keepOpen: Boolean = false,
        write: (java.io.OutputStream) -> Unit,
    ): Answer {
        val connection = URI(baseUrl.trimEnd('/') + path).toURL().openConnection() as HttpURLConnection
        var done = false
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 20_000
            connection.readTimeout = 60_000 + waitMillis
            connection.instanceFollowRedirects = false
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", type)
            token?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
            length?.let { connection.setFixedLengthStreamingMode(it) }
            connection.outputStream.use(write)
            val status = connection.responseCode
            val stream = if (status < 400) connection.inputStream else connection.errorStream
            val body = stream?.use { it.readBytes().decodeToString() }.orEmpty()
            done = true
            return Answer(status, body)
        } finally {
            // Without this, the next request goes through the same connection and saves its setup.
            if (!keepOpen || !done) connection.disconnect()
        }
    }

    private fun encode(value: String) = URLEncoder.encode(value, "UTF-8")

    companion object {
        private const val CLIENT_ID = "watch"

        /** The limits for how often to send live samples. */
        const val FAST_MILLIS = 250L
        const val SLOW_MILLIS = 5_000L
    }
}

/** Sends everything that waits. Returns false if the watch has to be paired again. */
fun uploadAll(spool: Spool, server: Server, registration: Registration): Boolean {
    for (block in spool.waiting()) {
        when (server.upload(registration, block)) {
            UploadResult.STORED -> spool.remove(block)
            UploadResult.REFUSED -> spool.reject(block)
            UploadResult.UNPAIRED -> return false
        }
    }
    return true
}
