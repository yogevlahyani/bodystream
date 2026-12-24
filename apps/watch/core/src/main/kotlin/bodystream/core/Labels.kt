package bodystream.core

import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** What the person was doing. [name] is null until they name it on the phone. */
data class Label(val id: String, val name: String?, val startsAt: Long, val endsAt: Long?)

/**
 * The labels that the server doesn't have yet, and the one that runs now. They are in a file, so
 * they outlive a dead battery and a day without a network.
 */
class Labels(private val file: File) {
    private class Entry(var label: Label, var sent: Boolean, var running: Boolean)

    private val entries = load()

    /** The label that runs now. After [LONGEST_MILLIS] nobody pressed the end, so it stays without one. */
    @Synchronized
    fun running(now: Long): Label? {
        val entry = entries.find { it.running } ?: return null
        if (now - entry.label.startsAt < LONGEST_MILLIS) return entry.label
        entry.running = false
        save()
        return null
    }

    /** Starts a label. The one that runs ends there. */
    @Synchronized
    fun start(name: String?, at: Long) {
        end(at)
        entries += Entry(Label(UUID.randomUUID().toString(), name, at, null), sent = false, running = true)
        save()
    }

    @Synchronized
    fun end(at: Long) {
        running(at) ?: return
        val entry = entries.first { it.running }
        entry.label = entry.label.copy(endsAt = maxOf(at, entry.label.startsAt + 1))
        entry.running = false
        entry.sent = false
        save()
    }

    @Synchronized
    fun waiting(): List<Label> = entries.filter { !it.sent }.map { it.label }.take(MOST_AT_ONCE)

    /** The server has these now, exactly as [waiting] gave them. */
    @Synchronized
    fun sent(labels: List<Label>) {
        for (entry in entries) if (entry.label in labels) entry.sent = true
        save()
    }

    private fun save() {
        entries.removeAll { it.sent && !it.running }
        val json = JSONArray()
        for (entry in entries) {
            json.put(
                JSONObject()
                    .put("id", entry.label.id)
                    .put("name", entry.label.name)
                    .put("startsAt", entry.label.startsAt)
                    .put("endsAt", entry.label.endsAt)
                    .put("sent", entry.sent)
                    .put("running", entry.running),
            )
        }
        val new = File(file.path + ".new")
        new.writeText(json.toString())
        new.renameTo(file)
    }

    private fun load(): MutableList<Entry> = try {
        val json = if (file.exists()) JSONArray(file.readText()) else JSONArray()
        MutableList(json.length()) { i ->
            val it = json.getJSONObject(i)
            Entry(
                Label(
                    it.getString("id"),
                    it.optString("name").ifEmpty { null },
                    it.getLong("startsAt"),
                    if (it.has("endsAt")) it.getLong("endsAt") else null,
                ),
                it.getBoolean("sent"),
                it.getBoolean("running"),
            )
        }
    } catch (_: JSONException) {
        mutableListOf()
    }

    companion object {
        const val LONGEST_MILLIS = 12 * 3_600_000L
        private const val MOST_AT_ONCE = 100
    }
}
