package bodystream.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.PowerManager

/** Records what the watch itself does: battery, charging, screen and power saving. */
class WatchState(private val context: Context) {
    private val power = context.getSystemService(PowerManager::class.java)
    private var sink: Sink? = null
    private var battery: Intent? = null
    private var last: List<Number>? = null

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_BATTERY_CHANGED) battery = intent
            // The screen counts as on or off from these two. The system's own answer can lag behind.
            val screen = when (intent.action) {
                Intent.ACTION_SCREEN_ON -> true
                Intent.ACTION_SCREEN_OFF -> false
                else -> power.isInteractive
            }
            record(screen)
        }
    }

    private fun record(screenOn: Boolean) {
        val battery = battery ?: return
        val level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, 0)
        val scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
        val now = listOf<Number>(
            level * 100 / scale,
            if (battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0) 1 else 0,
            if (screenOn) 1 else 0,
            if (power.isPowerSaveMode) 1 else 0,
            battery.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) / 10f,
        )
        if (now == last) return
        last = now
        sink?.add(Streams.watch, System.currentTimeMillis(), *now.toTypedArray())
    }

    fun start(sink: Sink) {
        this.sink = sink
        val changes = IntentFilter(Intent.ACTION_BATTERY_CHANGED).apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
        }
        // Only the system sends these. The battery answers at once with its state now.
        context.registerReceiver(receiver, changes, Context.RECEIVER_NOT_EXPORTED)
    }

    fun stop() {
        context.unregisterReceiver(receiver)
        sink = null
    }
}
