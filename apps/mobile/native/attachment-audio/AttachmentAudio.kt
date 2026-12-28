package bakenative.app.attachmentaudio

import android.content.Context
import android.media.MediaPlayer
import android.os.Handler
import android.os.HandlerThread
import java.util.concurrent.atomic.AtomicLong
import com.bakenative.generated.AttachmentAudioSpec
import com.bakenative.generated.LockScreenMetadata
import com.bakenative.generated.PlaybackUpdate
import com.bakenative.generated.RemotePlaybackCommand
import com.bakenative.modules.BakeNativeSubscription

// Synchronous module calls enqueue in JS order. Only the audio thread touches a player or MediaSession.
class AttachmentAudioModule internal constructor(
    context: Context,
    private val makePlayer: () -> MediaPlayer,
    private val makeLockScreen: (Context, Handler) -> LockScreenHost,
) : AttachmentAudioSpec() {
    constructor(context: Context) : this(context, { MediaPlayer() }, ::FrameworkLockScreenHost)

    // Process-wide IDs cannot collide with events queued before a JS reload.
    private companion object {
        val ids = AtomicLong()
    }

    private class RemoteListener(val emit: (RemotePlaybackCommand) -> Unit)

    private val app = context.applicationContext
    @Volatile private var session: Session? = null
    @Volatile private var remote: RemoteListener? = null

    private inner class Session(val emit: (PlaybackUpdate) -> Unit) {
        val thread = HandlerThread("AttachmentAudio").apply { start() }
        val handler = Handler(thread.looper)
        val tracks = mutableMapOf<Double, AttachmentTrack>()
        val mediaSession = AttachmentMediaSession(
            makeHost = { makeLockScreen(app, handler) },
            sendRemote = { command ->
                if (session === this) remote?.emit?.invoke(command)
            },
        )

        fun run(action: Session.() -> Unit) {
            handler.post { if (session === this) action() }
        }

        fun close() {
            handler.post {
                tracks.values.forEach { it.close() }
                tracks.clear()
                mediaSession.close()
                thread.quitSafely()
            }
        }
    }

    @Synchronized
    private fun closeSession() {
        val old = session ?: return
        session = null
        old.close()
    }

    @Synchronized
    override fun onStatus(emit: (PlaybackUpdate) -> Unit): BakeNativeSubscription {
        closeSession()
        val current = Session(emit)
        session = current
        return BakeNativeSubscription {
            synchronized(this) { if (session === current) closeSession() }
        }
    }

    @Synchronized
    override fun onRemote(emit: (RemotePlaybackCommand) -> Unit): BakeNativeSubscription {
        val current = RemoteListener(emit)
        remote = current
        return BakeNativeSubscription {
            synchronized(this) { if (remote === current) remote = null }
        }
    }

    @Synchronized
    override fun releaseResources() {
        remote = null
        closeSession()
    }

    override fun load(uri: String, intervalMs: Double): Double {
        val sourceId = ids.incrementAndGet().toDouble()
        session?.run {
            tracks.remove(sourceId)?.close()
            lateinit var track: AttachmentTrack
            track = AttachmentTrack(
                app,
                handler,
                sourceId,
                intervalMs.toLong().coerceIn(100, 5000),
                makePlayer = makePlayer,
            ) { update ->
                mediaSession.onTrackUpdate(update, track.currentSpeed)
                emit(update)
            }
            tracks[sourceId] = track
            track.open(uri)
        }
        return sourceId
    }

    override fun dispose(sourceId: Double) {
        session?.run {
            tracks.remove(sourceId)?.close()
            mediaSession.onTrackDisposed(sourceId)
        }
    }

    override fun play(sourceId: Double, speed: Double, revision: Double) {
        session?.run { tracks[sourceId]?.play(speed, revision) }
    }

    override fun rate(sourceId: Double, speed: Double) {
        session?.run {
            val track = tracks[sourceId] ?: return@run
            track.rate(speed)
            mediaSession.onTrackRate(sourceId, track.currentSpeed)
        }
    }

    override fun pause(sourceId: Double, revision: Double) {
        session?.run { tracks[sourceId]?.pause(revision = revision) }
    }

    override fun seek(sourceId: Double, seconds: Double, revision: Double) {
        session?.run { tracks[sourceId]?.seek(seconds, revision) }
    }

    override fun lockScreen(sourceId: Double, active: Boolean, metadata: LockScreenMetadata) {
        session?.run {
            val track = tracks[sourceId]
            mediaSession.configure(
                sourceId = sourceId,
                active = active,
                title = metadata.title,
                artist = metadata.artist,
                trackAlive = track != null && !track.isClosed,
                speed = track?.currentSpeed ?: 1f,
            )
        }
    }
}
