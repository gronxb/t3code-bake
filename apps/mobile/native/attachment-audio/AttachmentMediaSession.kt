package bakenative.app.attachmentaudio

import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import com.bakenative.generated.PlaybackUpdate
import com.bakenative.generated.RemotePlaybackCommand

internal interface LockScreenHost : AutoCloseable {
    fun setCallbacks(onPlay: () -> Unit, onPause: () -> Unit)
    fun setMetadata(title: String, artist: String, durationMs: Long)
    fun setPlaybackState(state: Int, positionMs: Long, speed: Float, actions: Long)
    fun setActive(active: Boolean)
}

internal class FrameworkLockScreenHost(
    context: Context,
    private val handler: Handler,
) : LockScreenHost {
    private val mediaSession = MediaSession(context, "AttachmentAudio")
    private var released = false

    override fun setCallbacks(onPlay: () -> Unit, onPause: () -> Unit) {
        if (released) return
        mediaSession.setCallback(
            object : MediaSession.Callback() {
                override fun onPlay() = onPlay()
                override fun onPause() = onPause()
                override fun onStop() = onPause()
            },
            handler,
        )
    }

    override fun setMetadata(title: String, artist: String, durationMs: Long) {
        if (released) return
        val builder = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
        if (durationMs > 0L) builder.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs)
        mediaSession.setMetadata(builder.build())
    }

    override fun setPlaybackState(state: Int, positionMs: Long, speed: Float, actions: Long) {
        if (released) return
        mediaSession.setPlaybackState(
            PlaybackState.Builder()
                .setActions(actions)
                .setState(state, positionMs, speed)
                .build(),
        )
    }

    override fun setActive(active: Boolean) {
        if (released) return
        mediaSession.isActive = active
    }

    override fun close() {
        if (released) return
        released = true
        mediaSession.setCallback(null)
        mediaSession.isActive = false
        mediaSession.release()
    }
}

/**
 * Owns Android's framework MediaSession for lock-screen controls on the audio worker thread.
 * Remote play/pause callbacks only notify JS via [sendRemote]; JS owns transport revisions.
 */
internal class AttachmentMediaSession(
    private val makeHost: () -> LockScreenHost,
    private val sendRemote: (RemotePlaybackCommand) -> Unit,
) : AutoCloseable {
    private companion object {
        const val ACTIONS =
            PlaybackState.ACTION_PLAY or
                PlaybackState.ACTION_PAUSE or
                PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_STOP
    }

    private var host: LockScreenHost? = null
    private var ownerId: Double? = null
    private var ownerGeneration = 0L
    private var title = ""
    private var artist = ""
    private var publishedDurationMs = -1L
    private var closed = false
    private val latestStatus = mutableMapOf<Double, PlaybackUpdate>()

    fun configure(
        sourceId: Double,
        active: Boolean,
        title: String,
        artist: String,
        trackAlive: Boolean,
        speed: Float = 1f,
    ) {
        if (closed) return
        if (!active) {
            if (ownerId == sourceId) revoke()
            return
        }
        if (!trackAlive || latestStatus[sourceId]?.failed == true) {
            if (ownerId == sourceId) revoke()
            return
        }
        val generation = ++ownerGeneration
        ownerId = sourceId
        this.title = title
        this.artist = artist
        publishedDurationMs = -1L
        val sessionHost = host ?: makeHost().also { host = it }
        sessionHost.setCallbacks(
            onPlay = { dispatchRemote(sourceId, generation, playing = true) },
            onPause = { dispatchRemote(sourceId, generation, playing = false) },
        )
        sessionHost.setActive(true)
        publish(sessionHost, latestStatus[sourceId], speed)
    }

    fun onTrackUpdate(update: PlaybackUpdate, speed: Float) {
        if (closed) return
        if (update.failed) {
            latestStatus.remove(update.sourceId)
            if (ownerId == update.sourceId) revoke()
            return
        }
        latestStatus[update.sourceId] = update
        if (ownerId != update.sourceId) return
        val sessionHost = host ?: return
        publish(sessionHost, update, speed)
    }

    fun onTrackRate(sourceId: Double, speed: Float) {
        if (closed || ownerId != sourceId) return
        val update = latestStatus[sourceId] ?: return
        if (!update.playing) return
        val sessionHost = host ?: return
        publish(sessionHost, update, speed)
    }

    fun onTrackDisposed(sourceId: Double) {
        latestStatus.remove(sourceId)
        if (ownerId == sourceId) revoke()
    }

    override fun close() {
        if (closed) return
        closed = true
        latestStatus.clear()
        revoke()
    }

    private fun dispatchRemote(sourceId: Double, generation: Long, playing: Boolean) {
        if (closed || ownerId != sourceId || ownerGeneration != generation) return
        sendRemote(RemotePlaybackCommand(sourceId, playing))
    }

    private fun publish(sessionHost: LockScreenHost, update: PlaybackUpdate?, speed: Float) {
        val durationMs = durationMillis(update?.duration)
        if (durationMs != publishedDurationMs) {
            publishedDurationMs = durationMs
            sessionHost.setMetadata(title, artist, durationMs)
        }
        val state = when {
            update == null -> PlaybackState.STATE_PAUSED
            update.playing -> PlaybackState.STATE_PLAYING
            update.buffering -> PlaybackState.STATE_BUFFERING
            update.finished -> PlaybackState.STATE_STOPPED
            else -> PlaybackState.STATE_PAUSED
        }
        val positionMs = positionMillis(update?.position)
        val playbackSpeed = if (update?.playing == true && speed.isFinite() && speed > 0f) speed else 0f
        sessionHost.setPlaybackState(state, positionMs, playbackSpeed, ACTIONS)
    }

    private fun revoke() {
        ownerGeneration++
        ownerId = null
        title = ""
        artist = ""
        publishedDurationMs = -1L
        host?.close()
        host = null
    }

    private fun durationMillis(seconds: Double?): Long =
        if (seconds != null && seconds.isFinite() && seconds > 0.0) (seconds * 1000.0).toLong() else 0L

    private fun positionMillis(seconds: Double?): Long =
        if (seconds != null && seconds.isFinite() && seconds > 0.0) (seconds * 1000.0).toLong() else 0L
}
