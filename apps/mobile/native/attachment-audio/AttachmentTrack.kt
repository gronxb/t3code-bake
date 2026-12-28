package bakenative.app.attachmentaudio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.net.Uri
import android.os.Handler
import com.bakenative.generated.PlaybackUpdate

internal class AttachmentTrack(
    private val context: Context,
    private val handler: Handler,
    private val id: Double,
    private val intervalMs: Long,
    private val makePlayer: () -> MediaPlayer = { MediaPlayer() },
    private val emit: (PlaybackUpdate) -> Unit,
) : AutoCloseable {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private var focus: AudioFocusRequest? = null
    private var player: MediaPlayer? = null
    private var revision = 0.0
    private var closed = false
    private var ready = false
    private var requested = false
    private var started = false
    private var stalled = false
    private var speed = 1f
    private var appliedSpeed = 1f
    private var duration = 0.0
    private var pending: Seek? = null
    private var seeking: Seek? = null
    private var completedSeek = 0.0
    private data class Seek(val seconds: Double, val ticket: Double)

    internal val isClosed: Boolean get() = closed
    internal val currentSpeed: Float get() = speed

    // Unsupported streams and interrupted network requests may omit the completion callback.
    private val timeout = Runnable { fail() }
    private val tick = Runnable { guard { report() } }

    private inline fun guard(action: () -> Unit) {
        if (closed) return
        try {
            action()
        } catch (_: Exception) {
            fail()
        }
    }

    fun open(address: String) = guard {
        val uri = Uri.parse(address)
        require(uri.scheme in listOf("https", "http", "file", "content"))
        val media = makePlayer()
        player = media
        media.setAudioAttributes(attributes)
        media.setOnErrorListener { _, _, _ -> fail(); true }
        media.setOnPreparedListener {
            guard {
                handler.removeCallbacks(timeout)
                ready = true
                duration = it.duration.coerceAtLeast(0) / 1000.0
                advance()
            }
        }
        media.setOnCompletionListener {
            guard {
                started = false
                stalled = false
                abandon()
                // A seek may still be taking us back into the recording.
                if (seeking == null) {
                    requested = false
                    report(finished = true)
                }
            }
        }
        media.setOnInfoListener { _, what, _ ->
            guard {
                when (what) {
                    MediaPlayer.MEDIA_INFO_BUFFERING_START -> stalled = true
                    MediaPlayer.MEDIA_INFO_BUFFERING_END -> stalled = false
                    else -> return@guard
                }
                if (ready) report()
            }
            false
        }
        media.setOnSeekCompleteListener {
            guard {
                completedSeek = seeking?.ticket ?: return@guard
                handler.removeCallbacks(timeout)
                seeking = null
                advance()
            }
        }
        if (uri.scheme == "http" || uri.scheme == "https") media.setDataSource(address)
        else media.setDataSource(context, uri)
        handler.postDelayed(timeout, 30_000)
        media.prepareAsync()
    }

    fun play(rate: Double, revision: Double = this.revision) = guard {
        this.revision = revision
        speed = rate.toFloat()
        requested = true
        advance()
    }

    fun rate(rate: Double) = guard {
        speed = rate.toFloat()
        // A nonzero PlaybackParams speed starts a prepared player, even while paused.
        if (started) applySpeed()
    }

    private fun applySpeed() {
        val media = checkNotNull(player)
        if (speed == appliedSpeed) return
        media.playbackParams = PlaybackParams().allowDefaults().setSpeed(speed)
        appliedSpeed = speed
    }

    fun pause(interrupted: Boolean = false, revision: Double = this.revision) = guard {
        this.revision = revision
        requested = false
        if (started) player?.pause()
        started = false
        abandon()
        report(interrupted = interrupted)
    }

    fun seek(seconds: Double, revision: Double) = guard {
        this.revision = revision
        require(seconds.isFinite())
        pending = Seek(seconds.coerceAtLeast(0.0), revision)
        advance()
    }

    // Keep one seek in flight. Android may coalesce concurrent seeks without a callback.
    private fun advance() {
        if (!ready || seeking != null) return
        val media = checkNotNull(player)
        val next = pending
        if (next != null) {
            pending = null
            seeking = next
            val seconds = if (duration > 0) minOf(next.seconds, duration) else next.seconds
            val millis = (seconds * 1000).toLong()
            if (millis == 0L && media.currentPosition == 0 && !started) {
                completedSeek = next.ticket
                seeking = null
                advance()
                return
            }
            handler.postDelayed(timeout, 30_000)
            media.seekTo(millis, MediaPlayer.SEEK_CLOSEST)
        } else if (requested && !started) {
            acquire()
            media.start()
            started = true
            applySpeed()
        }
        report()
    }

    private fun acquire() {
        lateinit var request: AudioFocusRequest
        request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener({ change ->
                if (change < 0 && focus === request) pause(interrupted = true)
            }, handler).build()
        check(audio?.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        focus = request
    }

    private fun abandon() {
        val old = focus ?: return
        focus = null
        audio?.abandonAudioFocusRequest(old)
    }

    private fun report(finished: Boolean = false, interrupted: Boolean = false) {
        handler.removeCallbacks(tick)
        val position = if (ready) checkNotNull(player).currentPosition.coerceAtLeast(0) / 1000.0 else 0.0
        emit(PlaybackUpdate(id, revision, started, ready, stalled || seeking != null, finished, false,
            interrupted, position, duration, completedSeek))
        if (started) handler.postDelayed(tick, intervalMs)
    }

    private fun fail() {
        if (closed) return
        close()
        emit(PlaybackUpdate(id, revision, false, false, false, false, true, false, 0.0, 0.0, completedSeek))
    }

    override fun close() {
        if (closed) return
        closed = true
        handler.removeCallbacks(timeout)
        handler.removeCallbacks(tick)
        abandon()
        player?.apply {
            setOnPreparedListener(null)
            setOnInfoListener(null)
            setOnSeekCompleteListener(null)
            setOnCompletionListener(null)
            setOnErrorListener(null)
            release()
        }
        player = null
    }
}
