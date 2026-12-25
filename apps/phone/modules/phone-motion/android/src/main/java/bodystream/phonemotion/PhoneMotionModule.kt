package bodystream.phonemotion

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorManager
import android.os.Build
import android.os.SystemClock
import android.util.Log
import java.io.IOException
import bodystream.core.Registration
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Lets the app turn the recording on and off. The recording itself runs without the app. */
class PhoneMotionModule : Module() {
    private val context: Context
        get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("PhoneMotion")

        OnActivityEntersForeground { MotionService.resume(context) }

        Function("state") {
            val settings = MotionSettings(context)
            val service = MotionService.running
            mapOf(
                "available" to available(),
                "owner" to settings.owner,
                "device" to settings.registration?.deviceId,
                "on" to settings.on,
                "since" to service?.startedAt?.toDouble(),
                "keepsAwake" to service?.keepsAwake,
                "missingSeconds" to (service?.missingMillis ?: 0) / 1000.0,
                "waitingBytes" to waitingBytes(context).toDouble(),
                "problem" to settings.problem,
            )
        }

        Function("start") { owner: String, server: String, device: String, token: String ->
            MotionSettings(context).apply {
                // What was recorded for another account is not for this one.
                if (registration?.deviceId != device) dropWaiting(context)
                register(owner, server, Registration(device, token))
                on = true
            }
            MotionService.resume(context)
        }

        Function("resume") {
            MotionSettings(context).on = true
            MotionService.resume(context)
        }

        AsyncFunction("stop") { stop() }

        /** Sends what is left if that is quick, on any network. Returns how many bytes stay behind. */
        AsyncFunction("stopAndSend") {
            stop()
            val sending = Thread {
                try {
                    MotionUpload.send(context)
                } catch (e: IOException) {
                    Log.w("PhoneMotion", "Can't send", e)
                }
            }
            sending.start()
            sending.join(SEND_MILLIS)
            waitingBytes(context).toDouble()
        }

        /** Deletes what this phone hasn't sent yet. */
        AsyncFunction("drop") { dropWaiting(context) }

        /** Forgets the account too. */
        AsyncFunction("forget") {
            stop()
            MotionUpload.cancel(context)
            dropWaiting(context)
            MotionSettings(context).clear()
        }
    }

    private fun available() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        context.getSystemService(SensorManager::class.java).getDefaultSensor(Sensor.TYPE_ACCELEROMETER) != null

    /** Returns when the last samples are in a file. */
    private fun stop() {
        MotionSettings(context).on = false
        MotionService.running?.finish()
        val until = SystemClock.elapsedRealtime() + STOP_MILLIS
        while (MotionService.running != null && SystemClock.elapsedRealtime() < until) Thread.sleep(50)
        MotionUpload.lastTime(context)
    }

    private companion object {
        const val STOP_MILLIS = 5_000L
        const val SEND_MILLIS = 20_000L
    }
}
