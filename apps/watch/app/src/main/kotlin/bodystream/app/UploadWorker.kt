package bodystream.app

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import bodystream.core.Server
import bodystream.core.uploadAll

/** Sends waiting blocks. Android runs it when there is a network, also while the app is closed. */
class UploadWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val settings = Settings(applicationContext)
        val registration = settings.registration ?: return@withContext Result.success()
        try {
            if (uploadAll(spool(applicationContext), Server(BuildConfig.SERVER_URL), registration)) {
                settings.lastUpload = System.currentTimeMillis()
                settings.uploadProblem = null
                // After the recordings, so that a problem here can never hold them back.
                report(applicationContext)
            } else {
                settings.unpair()
            }
            Result.success()
        } catch (e: IOException) {
            settings.uploadProblem = "Can't send now: ${e.message}. Trying again later."
            Result.retry()
        }
    }

    companion object {
        private val online = Constraints(requiredNetworkType = NetworkType.CONNECTED)

        /** Every half hour. More often would wake the radio for little. */
        fun schedule(context: Context) {
            val work = PeriodicWorkRequestBuilder<UploadWorker>(30, TimeUnit.MINUTES).setConstraints(online).build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork("upload", ExistingPeriodicWorkPolicy.KEEP, work)
        }

        fun runNow(context: Context) {
            val work = OneTimeWorkRequestBuilder<UploadWorker>().setConstraints(online).build()
            WorkManager.getInstance(context).enqueueUniqueWork("upload-now", ExistingWorkPolicy.REPLACE, work)
        }
    }
}
