// Single Android MediaPlayer video track with strict URI validation, AudioFocus management,
// TextureView Surface binding, PlaybackParams rate/pitch support, and progress reporting.
package bakenative.app.videoplayer

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.net.Uri
import android.os.Handler
import android.view.Surface
import com.bakenative.generated.VideoPlaybackOptions
import com.bakenative.generated.VideoPlayerEvent
import com.bakenative.generated.VideoPlayerEventKind
import com.bakenative.modules.BakeNativeModuleError

private val ALLOWED_VIDEO_SCHEMES = setOf("http", "https", "file", "content")
private const val PREPARE_TIMEOUT_MS = 30_000L
private const val PROGRESS_INTERVAL_MS = 250L

internal fun validateVideoUri(raw: String): Uri {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) {
        throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer: URI must not be empty.")
    }
    if (trimmed.any { it.code <= 0x1F || it.code == 0x7F }) {
        throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer: URI contains invalid control characters.")
    }
    val uri = runCatching { Uri.parse(trimmed) }.getOrNull()
        ?: throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer: invalid URI.")
    val scheme = uri.scheme?.lowercase()
        ?: throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer: URI must include a scheme.")
    if (scheme !in ALLOWED_VIDEO_SCHEMES) {
        throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer: unsupported URI scheme \"$scheme:\".")
    }
    if ((scheme == "http" || scheme == "https") && uri.host.isNullOrBlank()) {
        throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer: HTTP(S) URI must include a host.")
    }
    if (scheme == "file") {
        val path = uri.path.orEmpty()
        if (path.isEmpty() || !path.startsWith("/") || path.split('/').contains("..")) {
            throw BakeNativeModuleError("E_ARGUMENT", "VideoPlayer: invalid local file URI.")
        }
    }
    return uri
}

internal class VideoTrack(
    private val context: Context,
    private val handler: Handler,
    val id: Long,
    private val makePlayer: () -> MediaPlayer = { MediaPlayer() },
    private val emit: (VideoPlayerEvent) -> Unit,
) : VideoTrackSurfaceHost, AutoCloseable {
    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(AudioManager::class.java)
    private val audioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
        .build()

    private var focusRequest: AudioFocusRequest? = null
    private var mediaPlayer: MediaPlayer? = null
    private var surface: Surface? = null
    private var generation = 0L

    private var closed = false
    private var ready = false
    private var requested = false
    private var started = false
    private var buffering = false

    private var muted = false
    private var loop = false
    private var volume = 1.0f
    private var rate = 1.0f
    private var preservesPitch = true

    private var durationSec = 0.0
    private var positionSec = 0.0
    private var videoWidth = 0
    private var videoHeight = 0
    private var pendingSeekSec: Double? = null

    private var lastStatus: String = "idle"
    private var lastPlaying = false
    private var lastRequested = false

    private val prepareTimeout = Runnable { failCurrent(generation) }
    private val progressTick = Runnable(::updateProgress)

    private fun updateProgress() {
        if (closed) return
        if (started && !buffering) {
            syncLivePosition()
            publishSurfaceState()
            emit(
                VideoPlayerEvent(
                    playerId = id,
                    kind = VideoPlayerEventKind.PROGRESS,
                    currentTime = positionSec,
                    duration = durationSec,
                ),
            )
            handler.postDelayed(progressTick, PROGRESS_INTERVAL_MS)
        }
    }

    init {
        VideoSurfaceRegistry.registerTrack(id, this)
    }

    override fun attachSurface(surface: Surface?) {
        handler.post {
            if (closed) return@post
            this.surface = surface
            runCatching { mediaPlayer?.setSurface(surface) }
        }
    }

    fun load(uri: Uri) {
        if (closed) return
        val currentGen = ++generation
        teardownMediaPlayer()
        ready = false
        requested = false
        started = false
        buffering = false
        durationSec = 0.0
        positionSec = 0.0
        videoWidth = 0
        videoHeight = 0
        pendingSeekSec = null
        emitStatus("loading")
        emitPlaying(false)
        emitRequested(false)
        publishSurfaceState()

        val player = try {
            makePlayer()
        } catch (_: Exception) {
            failCurrent(currentGen)
            return
        }
        mediaPlayer = player

        try {
            player.setAudioAttributes(audioAttributes)
            player.isLooping = loop
            applyVolume(player)
            surface?.let { runCatching { player.setSurface(it) } }

            player.setOnPreparedListener { mp ->
                handler.post {
                    if (closed || generation != currentGen || mediaPlayer !== mp) return@post
                    handler.removeCallbacks(prepareTimeout)
                    ready = true
                    durationSec = mp.duration.coerceAtLeast(0) / 1000.0
                    videoWidth = mp.videoWidth.coerceAtLeast(0)
                    videoHeight = mp.videoHeight.coerceAtLeast(0)
                    applyVolume(mp)
                    mp.isLooping = loop
                    val seekTarget = pendingSeekSec
                    if (seekTarget != null) {
                        pendingSeekSec = null
                        seekInternal(mp, seekTarget)
                    }
                    emitStatus("readyToPlay")
                    if (videoWidth > 0 && videoHeight > 0) {
                        emit(
                            VideoPlayerEvent(
                                playerId = id,
                                kind = VideoPlayerEventKind.SIZE,
                                width = videoWidth.toLong(),
                                height = videoHeight.toLong(),
                                duration = durationSec,
                            ),
                        )
                    }
                    publishSurfaceState()
                    if (requested) {
                        startPlayback(mp)
                    }
                }
            }

            player.setOnVideoSizeChangedListener { mp, width, height ->
                handler.post {
                    if (closed || generation != currentGen || mediaPlayer !== mp) return@post
                    if (width > 0 && height > 0) {
                        videoWidth = width
                        videoHeight = height
                        publishSurfaceState()
                        emit(
                            VideoPlayerEvent(
                                playerId = id,
                                kind = VideoPlayerEventKind.SIZE,
                                width = width.toLong(),
                                height = height.toLong(),
                                duration = durationSec,
                            ),
                        )
                    }
                }
            }

            player.setOnCompletionListener { mp ->
                handler.post {
                    if (closed || generation != currentGen || mediaPlayer !== mp) return@post
                    if (loop) return@post
                    handler.removeCallbacks(progressTick)
                    started = false
                    buffering = false
                    requested = false
                    positionSec = durationSec
                    abandonFocus()
                    emitPlaying(false)
                    emitRequested(false)
                    publishSurfaceState()
                    emit(
                        VideoPlayerEvent(
                            playerId = id,
                            kind = VideoPlayerEventKind.ENDED,
                            currentTime = positionSec,
                            duration = durationSec,
                        ),
                    )
                }
            }

            player.setOnInfoListener { mp, what, _ ->
                handler.post {
                    if (closed || generation != currentGen || mediaPlayer !== mp) return@post
                    when (what) {
                        MediaPlayer.MEDIA_INFO_BUFFERING_START -> setBuffering(true)
                        MediaPlayer.MEDIA_INFO_BUFFERING_END -> setBuffering(false)
                    }
                }
                false
            }

            player.setOnSeekCompleteListener { mp ->
                handler.post {
                    if (closed || generation != currentGen || mediaPlayer !== mp) return@post
                    syncLivePosition()
                    publishSurfaceState()
                }
            }

            player.setOnErrorListener { mp, _, _ ->
                handler.post {
                    if (mediaPlayer === mp) failCurrent(currentGen)
                }
                true
            }

            val scheme = uri.scheme?.lowercase()
            if (scheme == "http" || scheme == "https") {
                player.setDataSource(uri.toString())
            } else {
                player.setDataSource(appContext, uri)
            }
            handler.postDelayed(prepareTimeout, PREPARE_TIMEOUT_MS)
            player.prepareAsync()
        } catch (_: Exception) {
            failCurrent(currentGen)
        }
    }

    fun clear() {
        if (closed) return
        generation += 1
        teardownMediaPlayer()
        ready = false
        requested = false
        started = false
        buffering = false
        durationSec = 0.0
        positionSec = 0.0
        videoWidth = 0
        videoHeight = 0
        pendingSeekSec = null
        emitPlaying(false)
        emitRequested(false)
        emitStatus("idle")
        publishSurfaceState()
    }

    fun play() {
        if (closed || lastStatus == "error") return
        val mp = mediaPlayer ?: return
        requested = true
        emitRequested(true)
        if (ready) {
            startPlayback(mp)
        }
    }

    fun pause() {
        if (closed) return
        requested = false
        handler.removeCallbacks(progressTick)
        val mp = mediaPlayer
        if (mp != null && started) {
            runCatching { mp.pause() }
            syncLivePosition()
        }
        started = false
        buffering = false
        abandonFocus()
        emitPlaying(false)
        emitRequested(false)
        publishSurfaceState()
    }

    fun seek(seconds: Double) {
        if (closed || !seconds.isFinite()) return
        val clamped = if (durationSec > 0.0) seconds.coerceIn(0.0, durationSec) else seconds.coerceAtLeast(0.0)
        positionSec = clamped
        val mp = mediaPlayer
        if (mp != null && ready) {
            seekInternal(mp, clamped)
        } else {
            pendingSeekSec = clamped
        }
        publishSurfaceState()
    }

    fun configure(options: VideoPlaybackOptions) {
        if (closed) return
        options.muted?.let { muted = it }
        options.looping?.let { loop = it }
        options.volume?.takeIf { it.isFinite() }?.let { volume = it.toFloat().coerceIn(0f, 1f) }
        options.playbackRate?.takeIf { it.isFinite() && it > 0.0 }?.let { rate = it.toFloat() }
        options.preservesPitch?.let { preservesPitch = it }

        val mp = mediaPlayer ?: return
        applyVolume(mp)
        runCatching { mp.isLooping = loop }
        if (started) {
            applyPlaybackParams(mp)
        }
    }

    override fun close() {
        if (closed) return
        closed = true
        generation += 1
        teardownMediaPlayer()
        VideoSurfaceRegistry.unregisterTrack(id, this)
        surface = null
    }

    private fun setBuffering(value: Boolean) {
        if (buffering == value) return
        buffering = value
        if (!started) return
        handler.removeCallbacks(progressTick)
        if (!buffering) handler.postDelayed(progressTick, PROGRESS_INTERVAL_MS)
        emitPlaying(!buffering)
        publishSurfaceState()
    }

    private fun startPlayback(mp: MediaPlayer) {
        if (!requestFocus()) {
            requested = false
            emitRequested(false)
            emitPlaying(false)
            return
        }
        try {
            applyVolume(mp)
            mp.start()
            started = true
            if (rate != 1.0f || !preservesPitch) {
                applyPlaybackParams(mp)
            }
            emitPlaying(!buffering)
            publishSurfaceState()
            handler.removeCallbacks(progressTick)
            handler.postDelayed(progressTick, PROGRESS_INTERVAL_MS)
        } catch (_: Exception) {
            failCurrent(generation)
        }
    }

    private fun seekInternal(mp: MediaPlayer, seconds: Double) {
        val targetMs = (seconds * 1000.0).toInt().coerceAtLeast(0)
        runCatching { mp.seekTo(targetMs) }
    }

    private fun applyVolume(mp: MediaPlayer) {
        val effective = if (muted) 0f else volume
        runCatching { mp.setVolume(effective, effective) }
    }

    private fun applyPlaybackParams(mp: MediaPlayer) {
        runCatching {
            val params = PlaybackParams().setSpeed(rate)
            if (!preservesPitch) {
                params.setPitch(rate)
            } else {
                params.setPitch(1.0f)
            }
            mp.playbackParams = params
        }
    }

    private fun requestFocus(): Boolean {
        val manager = audioManager ?: return true
        if (focusRequest != null) return true
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(audioAttributes)
            .setOnAudioFocusChangeListener({ change ->
                when (change) {
                    AudioManager.AUDIOFOCUS_LOSS,
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> pause()
                }
            }, handler)
            .build()
        val granted = manager.requestAudioFocus(req) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (granted) focusRequest = req
        return granted
    }

    private fun abandonFocus() {
        val req = focusRequest ?: return
        focusRequest = null
        runCatching { audioManager?.abandonAudioFocusRequest(req) }
    }

    private fun teardownMediaPlayer() {
        handler.removeCallbacks(prepareTimeout)
        handler.removeCallbacks(progressTick)
        abandonFocus()
        val old = mediaPlayer
        mediaPlayer = null
        if (old != null) {
            runCatching { old.setSurface(null) }
            runCatching { old.reset() }
            runCatching { old.release() }
        }
    }

    private fun failCurrent(failedGen: Long) {
        if (closed || generation != failedGen) return
        teardownMediaPlayer()
        ready = false
        requested = false
        started = false
        buffering = false
        emitPlaying(false)
        emitRequested(false)
        emitStatus("error")
        publishSurfaceState()
    }

    private fun syncLivePosition() {
        val mp = mediaPlayer ?: return
        val ms = runCatching { mp.currentPosition }.getOrNull() ?: return
        if (ms >= 0) positionSec = ms / 1000.0
    }

    private fun publishSurfaceState() {
        VideoSurfaceRegistry.publishState(
            id,
            VideoSurfaceState(
                playing = started && !buffering,
                ready = ready,
                positionSec = positionSec,
                durationSec = durationSec,
                videoWidth = videoWidth,
                videoHeight = videoHeight,
            ),
        )
    }

    private fun emitStatus(status: String) {
        if (lastStatus == status) return
        lastStatus = status
        emit(
            VideoPlayerEvent(
                playerId = id,
                kind = VideoPlayerEventKind.STATUS,
                status = status,
                currentTime = positionSec,
                duration = durationSec,
            ),
        )
    }

    private fun emitPlaying(active: Boolean) {
        if (lastPlaying == active) return
        lastPlaying = active
        emit(
            VideoPlayerEvent(
                playerId = id,
                kind = VideoPlayerEventKind.PLAYING,
                active = active,
                currentTime = positionSec,
                duration = durationSec,
            ),
        )
    }

    private fun emitRequested(active: Boolean) {
        if (lastRequested == active) return
        lastRequested = active
        emit(
            VideoPlayerEvent(
                playerId = id,
                kind = VideoPlayerEventKind.REQUESTED,
                active = active,
            ),
        )
    }
}
