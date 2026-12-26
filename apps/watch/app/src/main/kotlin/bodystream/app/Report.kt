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
 * Tells the server how the watch is doing and sends the labels. While somebody has the phone app open,
 * returns how often they want new samples, in milliseconds. Otherwise waits up to [waitSeconds] for
 * that, and returns 0. Not for the main thread.
 */
@Throws(IOException::class)
fun report(context: Context, waitSeconds: Int = 0): Long {
    val settings = Settings(context)
    val registration = settings.registration ?: return 0
    val service = CaptureService.running
    val waiting = labels(context).waiting()
    val answer = Server(BuildConfig.SERVER_URL).report(
        registration,
        recording = service != null,
        paused = service?.paused == true,
        problem = settings.sensorProblem,
        values = service?.newest.orEmpty(),
        labels = waiting,
        waitSeconds = waitSeconds,
    )
    if (answer == null) {
        settings.unpair()
        return 0
    }
    labels(context).sent(waiting)
    settings.labelNames = answer.labelNames
    return if (answer.watched) answer.everyMillis else 0
}
