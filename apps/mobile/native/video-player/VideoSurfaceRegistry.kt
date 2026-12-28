// Process-wide bridge pairing VideoPlayer tracks with mounted VideoSurfaceView instances by playerId.
package bakenative.app.videoplayer

import android.view.Surface
import java.util.concurrent.ConcurrentHashMap

data class VideoSurfaceState(
    val playing: Boolean = false,
    val ready: Boolean = false,
    val positionSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val videoWidth: Int = 0,
    val videoHeight: Int = 0,
)

interface VideoSurfaceClient {
    fun onVideoSurfaceState(state: VideoSurfaceState)
}

internal interface VideoTrackSurfaceHost {
    fun attachSurface(surface: Surface?)
}

object VideoSurfaceRegistry {
    private data class Slot(
        var host: VideoTrackSurfaceHost? = null,
        var surface: Surface? = null,
        var client: VideoSurfaceClient? = null,
        var state: VideoSurfaceState = VideoSurfaceState(),
    )

    private val lock = Any()
    private val slots = ConcurrentHashMap<Long, Slot>()

    internal fun registerTrack(playerId: Long, host: VideoTrackSurfaceHost) {
        val existingSurface: Surface?
        synchronized(lock) {
            val slot = slots.getOrPut(playerId) { Slot() }
            slot.host = host
            existingSurface = slot.surface
        }
        if (existingSurface != null) {
            host.attachSurface(existingSurface)
        }
    }

    internal fun unregisterTrack(playerId: Long, host: VideoTrackSurfaceHost) {
        val clientToNotify: VideoSurfaceClient?
        val reset = VideoSurfaceState()
        synchronized(lock) {
            val slot = slots[playerId] ?: return
            if (slot.host !== host) return
            slot.host = null
            slot.state = reset
            clientToNotify = slot.client
            if (slot.client == null && slot.surface == null) {
                slots.remove(playerId)
            }
        }
        clientToNotify?.onVideoSurfaceState(reset)
    }

    internal fun publishState(playerId: Long, state: VideoSurfaceState) {
        val clientToNotify: VideoSurfaceClient?
        synchronized(lock) {
            val slot = slots.getOrPut(playerId) { Slot() }
            slot.state = state
            clientToNotify = slot.client
        }
        clientToNotify?.onVideoSurfaceState(state)
    }

    // A queued UI update can outlive an attachment, including detach/reattach to the same ID.
    internal fun isCurrent(playerId: Long, client: VideoSurfaceClient, state: VideoSurfaceState): Boolean =
        synchronized(lock) {
            val slot = slots[playerId] ?: return@synchronized false
            slot.client === client && slot.state === state
        }

    fun attachSurface(
        playerId: Long,
        surface: Surface?,
        client: VideoSurfaceClient,
    ): VideoSurfaceState {
        val host: VideoTrackSurfaceHost?
        val currentState: VideoSurfaceState
        synchronized(lock) {
            val slot = slots.getOrPut(playerId) { Slot() }
            slot.client = client
            slot.surface = surface
            host = slot.host
            currentState = slot.state
        }
        host?.attachSurface(surface)
        return currentState
    }

    fun updateSurface(playerId: Long, surface: Surface?, client: VideoSurfaceClient) {
        val host: VideoTrackSurfaceHost?
        synchronized(lock) {
            val slot = slots[playerId] ?: return
            if (slot.client !== client) return
            slot.surface = surface
            host = slot.host
        }
        host?.attachSurface(surface)
    }

    fun detachSurface(playerId: Long, client: VideoSurfaceClient) {
        val host: VideoTrackSurfaceHost?
        synchronized(lock) {
            val slot = slots[playerId] ?: return
            if (slot.client !== client) return
            slot.client = null
            slot.surface = null
            host = slot.host
            if (slot.host == null) {
                slots.remove(playerId)
            }
        }
        host?.attachSurface(null)
    }

    internal fun resetForTests() {
        synchronized(lock) {
            slots.clear()
        }
    }
}
