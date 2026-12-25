package bodystream.phonemotion

import android.content.Context
import android.content.SharedPreferences
import java.io.File
import bodystream.core.Registration
import bodystream.core.Spool

/** What outlives the app being closed. It stays in the app's private storage, which is left out of backups. */
internal class MotionSettings(context: Context) {
    private val store: SharedPreferences = context.getSharedPreferences("phone_motion", Context.MODE_PRIVATE)

    /** Whose account this phone's motion goes to. */
    val owner: String? get() = store.getString("owner", null)
    val server: String? get() = store.getString("server", null)

    /** This phone's place on the server. It can upload its own motion and nothing else. */
    val registration: Registration?
        get() {
            val id = store.getString("device_id", null) ?: return null
            return store.getString("token", null)?.let { Registration(id, it) }
        }

    /** True while the person wants it, also across restarts. */
    var on: Boolean
        get() = store.getBoolean("on", false)
        set(value) = change { putBoolean("on", value) }

    /** What the person should know. Null when it is over. */
    var problem: String?
        get() = store.getString("problem", null)
        set(value) = change { putString("problem", value) }

    fun register(owner: String, server: String, registration: Registration) = change {
        putString("owner", owner)
        putString("server", server)
        putString("device_id", registration.deviceId)
        putString("token", registration.token)
    }

    fun clear() = change { clear() }

    private fun change(changes: SharedPreferences.Editor.() -> Unit) {
        store.edit().apply(changes).commit()
    }
}

private fun folder(context: Context) = File(context.applicationContext.filesDir, "phone_motion")

@Volatile
private var shared: Spool? = null

/** One for the whole app, because it guards its folder with its own lock. */
internal fun spool(context: Context): Spool = shared ?: synchronized(MotionSettings::class.java) {
    shared ?: Spool(folder(context)).also { shared = it }
}

internal fun waitingBytes(context: Context) = spool(context).waiting().sumOf { it.file.length() }

/** Also what the server refused. */
internal fun dropWaiting(context: Context) {
    folder(context).listFiles()?.forEach { it.delete() }
}
