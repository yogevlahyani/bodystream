package bodystream.phonemotion

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.io.IOException
import java.util.concurrent.TimeUnit
import bodystream.core.Server
import bodystream.core.uploadAll

/** Sends what waits. Android runs it on Wi-Fi, also while the app is closed, so it costs no mobile data. */
class MotionUpload(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
    override fun doWork(): Result = try {
        send(applicationContext)
        // Android can stop the recording. This tries to bring it back, which it doesn't always allow.
        MotionService.resume(applicationContext)
        Result.success()
    } catch (_: IOException) {
        Result.retry()
    }

    companion object {
        private const val EVERY_HOUR = "phone-motion"
        private const val ONCE = "phone-motion-now"
        private val onWifi = Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).build()

        /** Throws an IOException when it's worth trying again later. */
        fun send(context: Context) {
            val settings = MotionSettings(context)
            val registration = settings.registration ?: return
            if (uploadAll(spool(context), Server(settings.server!!), registration)) return
            // Someone removed this phone from the account, or the account is gone.
            settings.on = false
            settings.clear()
            settings.problem = "The server no longer takes this phone's motion. Turn it on again."
            MotionService.running?.finish()
            dropWaiting(context)
        }

        fun schedule(context: Context) {
            val work = PeriodicWorkRequest.Builder(MotionUpload::class.java, 1, TimeUnit.HOURS)
                .setConstraints(onWifi).build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork(EVERY_HOUR, ExistingPeriodicWorkPolicy.KEEP, work)
        }

        /** What is still there goes once, and then nothing runs any more. */
        fun lastTime(context: Context) {
            val work = OneTimeWorkRequest.Builder(MotionUpload::class.java).setConstraints(onWifi).build()
            WorkManager.getInstance(context).apply {
                cancelUniqueWork(EVERY_HOUR)
                enqueueUniqueWork(ONCE, ExistingWorkPolicy.REPLACE, work)
            }
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).apply {
                cancelUniqueWork(EVERY_HOUR)
                cancelUniqueWork(ONCE)
            }
        }
    }
}
