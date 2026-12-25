package bodystream.core

/**
 * A copy of the newest samples, for whoever has the phone app open. The recording doesn't depend on
 * it: when the network is slow, only this copy loses samples.
 */
class LiveSamples(
    private val maxAgeMillis: Long = 10_000,
    private val maxSamples: Int = 10_000,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private var streams: LinkedHashMap<String, ArrayList<List<Number>>>? = null
    private var count = 0

    @Synchronized
    fun start() {
        if (streams == null) streams = LinkedHashMap()
        count = 0
    }

    @Synchronized
    fun stop() {
        streams = null
    }

    @Synchronized
    fun add(stream: Stream, time: Long, values: Array<out Number>) {
        val streams = streams ?: return
        // The sensors first hand over the minutes that they held back.
        if (time < clock() - maxAgeMillis) return
        if (count >= maxSamples) {
            streams.clear()
            count = 0
        }
        streams.getOrPut(stream.name) { ArrayList() }.add(listOf<Number>(time) + values)
        count++
    }

    /** Everything since the last call: per stream, each sample's time and then its values. */
    @Synchronized
    fun take(): Map<String, List<List<Number>>> {
        val taken = streams.orEmpty()
        if (taken.isNotEmpty()) streams = LinkedHashMap()
        count = 0
        return taken
    }
}

/** How far the server's clock is ahead of the watch's. The quickest answer gives the best guess. */
class ServerClock {
    private var quickest = Long.MAX_VALUE

    /** Milliseconds to add to a time of this watch. Null before the first answer. */
    var ahead: Double? = null
        private set

    /** [now] is the server's time in an answer that took [tookMillis] and arrived at [receivedAt]. */
    fun answered(now: Long, tookMillis: Long, receivedAt: Long) {
        if (tookMillis > quickest) return
        quickest = tookMillis
        ahead = now - (receivedAt - tookMillis / 2.0)
    }
}
