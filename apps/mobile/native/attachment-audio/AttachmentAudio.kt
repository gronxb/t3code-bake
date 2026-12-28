package bakenative.app.attachmentaudio

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import java.util.concurrent.atomic.AtomicLong
import com.bakenative.generated.AttachmentAudioSpec
import com.bakenative.generated.PlaybackUpdate
import com.bakenative.modules.BakeNativeSubscription

// Synchronous module calls enqueue in JS order. Only the audio thread touches a player.
class AttachmentAudioModule(context: Context) : AttachmentAudioSpec() {
    // Process-wide IDs cannot collide with events queued before a JS reload.
    private companion object {
        val ids = AtomicLong()
    }

    private val app = context.applicationContext
    @Volatile private var session: Session? = null

    private inner class Session(val emit: (PlaybackUpdate) -> Unit) {
        val thread = HandlerThread("AttachmentAudio").apply { start() }
        val handler = Handler(thread.looper)
        val tracks = mutableMapOf<Double, AttachmentTrack>()

        fun run(action: Session.() -> Unit) {
            handler.post { if (session === this) action() }
        }

        fun close() {
            handler.post {
                tracks.values.forEach { it.close() }
                tracks.clear()
                thread.quitSafely()
            }
        }
    }

    @Synchronized
    override fun onStatus(emit: (PlaybackUpdate) -> Unit): BakeNativeSubscription {
        releaseResources()
        val current = Session(emit)
        session = current
        return BakeNativeSubscription {
            synchronized(this) { if (session === current) releaseResources() }
        }
    }

    @Synchronized
    override fun releaseResources() {
        val old = session ?: return
        session = null
        old.close()
    }

    override fun load(uri: String, intervalMs: Double): Double {
        val sourceId = ids.incrementAndGet().toDouble()
        session?.run {
            tracks.remove(sourceId)?.close()
            val track = AttachmentTrack(app, handler, sourceId, intervalMs.toLong().coerceIn(100, 5000), emit = emit)
            tracks[sourceId] = track
            track.open(uri)
        }
        return sourceId
    }

    override fun dispose(sourceId: Double) {
        session?.run { tracks.remove(sourceId)?.close() }
    }

    override fun play(sourceId: Double, speed: Double, revision: Double) {
        session?.run { tracks[sourceId]?.play(speed, revision) }
    }

    override fun rate(sourceId: Double, speed: Double) {
        session?.run { tracks[sourceId]?.rate(speed) }
    }

    override fun pause(sourceId: Double, revision: Double) {
        session?.run { tracks[sourceId]?.pause(revision = revision) }
    }

    override fun seek(sourceId: Double, seconds: Double, revision: Double) {
        session?.run { tracks[sourceId]?.seek(seconds, revision) }
    }
}
