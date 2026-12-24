package bodystream.app

import android.content.Context
import androidx.core.content.edit
import java.io.File
import bodystream.core.Registration
import bodystream.core.Spool

/** What the app remembers. It stays in the app's private storage, which is left out of backups. */
class Settings(context: Context) {
    private val store = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var registration: Registration?
        get() {
            val id = store.getString("device_id", null) ?: return null
            return store.getString("token", null)?.let { Registration(id, it) }
        }
        set(value) = store.edit(commit = true) {
            putString("device_id", value?.deviceId)
            putString("token", value?.token)
        }

    /** True while the person wants the watch to record, also across restarts. */
    var recording: Boolean
        get() = store.getBoolean("recording", false)
        set(value) = store.edit(commit = true) { putBoolean("recording", value) }

    /** Holds the processor awake. Costs battery. For watches that stop delivering with the screen off. */
    var stayAwake: Boolean
        get() = store.getBoolean("stay_awake", false)
        set(value) = store.edit { putBoolean("stay_awake", value) }

    var lastUpload: Long
        get() = store.getLong("last_upload", 0)
        set(value) = store.edit { putLong("last_upload", value) }

    /** The server took this watch out of the account. */
    fun unpair() {
        registration = null
        uploadProblem = "This watch was removed from the account. Pair it again."
    }

    /** Names used before, newest first, to pick from on the small screen. */
    var labelNames: List<String>
        get() = store.getString("label_names", null)?.split("\n").orEmpty()
        set(value) = store.edit { putString("label_names", value.joinToString("\n").ifEmpty { null }) }

    /** Why a sensor gives nothing. Stays until recording starts again. */
    var sensorProblem: String?
        get() = store.getString("sensor_problem", null)
        set(value) = store.edit { putString("sensor_problem", value) }

    /** Why nothing gets sent. A successful upload clears it. */
    var uploadProblem: String?
        get() = store.getString("upload_problem", null)
        set(value) = store.edit { putString("upload_problem", value) }
}

@Volatile
private var sharedSpool: Spool? = null

/** One spool for the whole app, because it guards its folder with its own lock. */
fun spool(context: Context): Spool = sharedSpool ?: synchronized(Settings::class.java) {
    sharedSpool ?: Spool(File(context.applicationContext.filesDir, "spool")).also { sharedSpool = it }
}
