package bodystream.app

import android.content.Context
import bodystream.core.Labels
import bodystream.core.Server
import java.io.File
import java.io.IOException

@Volatile
private var sharedLabels: Labels? = null

fun labels(context: Context): Labels = sharedLabels ?: synchronized(Labels::class.java) {
    sharedLabels ?: Labels(File(context.applicationContext.filesDir, "labels.json")).also { sharedLabels = it }
}

/**
 * Tells the server how the watch is doing and sends the labels. Returns true while somebody has the
 * phone app open. Not for the main thread.
 */
@Throws(IOException::class)
fun report(context: Context): Boolean {
    val settings = Settings(context)
    val registration = settings.registration ?: return false
    val service = CaptureService.running
    val waiting = labels(context).waiting()
    val answer = Server(BuildConfig.SERVER_URL).report(
        registration,
        recording = service != null,
        problem = settings.sensorProblem,
        values = service?.newest.orEmpty(),
        labels = waiting,
    )
    if (answer == null) {
        settings.unpair()
        return false
    }
    labels(context).sent(waiting)
    settings.labelNames = answer.labelNames
    return answer.watched
}
