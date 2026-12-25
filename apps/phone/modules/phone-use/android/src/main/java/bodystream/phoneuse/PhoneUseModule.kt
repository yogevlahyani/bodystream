package bodystream.phoneuse

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Process
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Android's own record of which app was in front. It keeps the last few days, so nothing has to run meanwhile. */
class PhoneUseModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("PhoneUse")

    Function("isAllowed") { isAllowed() }

    Function("openSettings") {
      val settings = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        // On most phones this goes straight to this app's switch.
        context.startActivity(Intent(settings).setData(Uri.parse("package:${context.packageName}")))
      } catch (_: RuntimeException) {
        context.startActivity(settings)
      }
    }

    AsyncFunction("events") { from: Double, to: Double -> events(from.toLong(), to.toLong()) }
  }

  private fun isAllowed(): Boolean {
    val mode = context.getSystemService(AppOpsManager::class.java)
      .unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    if (mode != AppOpsManager.MODE_DEFAULT) return mode == AppOpsManager.MODE_ALLOWED
    return context.checkSelfPermission("android.permission.PACKAGE_USAGE_STATS") == PackageManager.PERMISSION_GRANTED
  }

  private fun events(from: Long, to: Long): List<Map<String, Any?>> {
    val found = context.getSystemService(UsageStatsManager::class.java).queryEvents(from, to) ?: return emptyList()
    val names = mutableMapOf<String, String>()
    val events = mutableListOf<Map<String, Any?>>()
    val event = UsageEvents.Event()
    while (found.getNextEvent(event)) {
      val type = when (event.eventType) {
        UsageEvents.Event.ACTIVITY_RESUMED -> "front"
        UsageEvents.Event.ACTIVITY_PAUSED -> "back"
        UsageEvents.Event.SCREEN_INTERACTIVE -> "on"
        UsageEvents.Event.SCREEN_NON_INTERACTIVE, UsageEvents.Event.DEVICE_SHUTDOWN -> "off"
        else -> continue
      }
      val app = if (type == "front" || type == "back") names.getOrPut(event.packageName) { nameOf(event.packageName) } else null
      events += mapOf("t" to event.timeStamp.toDouble(), "type" to type, "app" to app)
    }
    return events
  }

  private fun nameOf(packageName: String): String = try {
    val manager = context.packageManager
    manager.getApplicationLabel(manager.getApplicationInfo(packageName, 0)).toString().ifBlank { packageName }
  } catch (_: PackageManager.NameNotFoundException) {
    packageName
  }
}
