// Android TextureView video surface with native playback controls and smooth fullscreen Dialog
// handoff. Spec: VideoSurface.native.ts next to this file.
package bakenative.app.videosurface

import android.app.Dialog
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import bakenative.app.videoplayer.VideoSurfaceClient
import bakenative.app.videoplayer.VideoSurfaceRegistry
import bakenative.app.videoplayer.VideoSurfaceState
import com.bakenative.BakeNativeCustomView
import org.json.JSONObject

private const val SEEK_MAX = 1000
private const val CONTROLS_AUTO_HIDE_MS = 3_000L

class VideoSurfaceView(context: Context) :
    FrameLayout(context),
    BakeNativeCustomView,
    TextureView.SurfaceTextureListener,
    VideoSurfaceClient {

    private val main = Handler(Looper.getMainLooper())
    private var emit: ((String, String?) -> Unit)? = null
    private var lastPayload: String? = null

    private var playerId: Long = -1L
    private var contentFit: String = "contain"
    private var nativeControls: Boolean = true
    private var fullscreenEnabled: Boolean = true

    private var surface: Surface? = null
    private var surfaceState = VideoSurfaceState()
    private var scrubbing = false
    private var controlsVisible = true
    private var fullscreenDialog: Dialog? = null
    private var inFullscreen = false

    private val stage = FrameLayout(context).apply {
        setBackgroundColor(Color.BLACK)
        layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    }

    private val textureView = TextureView(context).apply {
        layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        surfaceTextureListener = this@VideoSurfaceView
    }

    private val playPauseButton = Button(context).apply {
        text = "Play"
        contentDescription = "Play"
        setTextColor(Color.WHITE)
        setBackgroundColor(Color.TRANSPARENT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        minWidth = dp(44)
        minimumWidth = dp(44)
        minHeight = dp(44)
        minimumHeight = dp(44)
        setPadding(dp(8), 0, dp(8), 0)
        setOnClickListener {
            val action = if (surfaceState.playing) "pause" else "play"
            emitControl(action)
            scheduleControlsAutoHide()
        }
    }

    private val timeView = TextView(context).apply {
        text = "0:00 / 0:00"
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setPadding(dp(6), 0, dp(6), 0)
    }

    private val seekBar: SeekBar = SeekBar(context).apply {
        max = SEEK_MAX
        layoutParams = LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f)
        setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser && surfaceState.durationSec > 0.0) {
                    val previewSec = positionFromProgress(progress, surfaceState.durationSec, SEEK_MAX)
                    timeView.text = "${formatMediaTime(previewSec)} / ${formatMediaTime(surfaceState.durationSec)}"
                }
            }

            override fun onStartTrackingTouch(bar: SeekBar?) {
                scrubbing = true
                main.removeCallbacks(hideControls)
            }

            override fun onStopTrackingTouch(bar: SeekBar?) {
                scrubbing = false
                val target = positionFromProgress(bar?.progress ?: 0, surfaceState.durationSec, SEEK_MAX)
                emitControl("seek", target)
                scheduleControlsAutoHide()
            }
        })
    }

    private val fullscreenButton = Button(context).apply {
        text = "Full"
        contentDescription = "Fullscreen"
        setTextColor(Color.WHITE)
        setBackgroundColor(Color.TRANSPARENT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        minWidth = dp(44)
        minimumWidth = dp(44)
        minHeight = dp(44)
        minimumHeight = dp(44)
        setPadding(dp(8), 0, dp(8), 0)
        setOnClickListener {
            if (fullscreenDialog != null) exitFullscreen() else enterFullscreen()
        }
    }

    private val controlsBar = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setBackgroundColor(0x99000000.toInt())
        setPadding(dp(6), dp(4), dp(6), dp(4))
        layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
        addView(playPauseButton)
        addView(seekBar)
        addView(timeView)
        addView(fullscreenButton)
    }

    private val hideControls = Runnable {
        if (nativeControls && surfaceState.playing && !scrubbing) {
            controlsVisible = false
            controlsBar.visibility = View.GONE
        }
    }

    // BakeView positions this view, but Android does not re-traverse custom-view children when
    // controls change visibility or layout. Reuse the host frame on the next animation frame.
    private var pendingLayout = false
    private val relayout = Runnable {
        pendingLayout = false
        if (isAttachedToWindow && width > 0 && height > 0 && isLayoutRequested) {
            measure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
            )
            layout(left, top, right, bottom)
        }
    }

    init {
        setBackgroundColor(Color.BLACK)
        stage.addView(textureView)
        stage.addView(controlsBar)
        stage.setOnClickListener {
            if (!nativeControls) return@setOnClickListener
            controlsVisible = !controlsVisible
            updateControlsChrome()
            if (controlsVisible) scheduleControlsAutoHide()
        }
        addView(stage)
        updateControlsChrome()
    }

    override fun requestLayout() {
        super.requestLayout()
        if (!pendingLayout && isAttachedToWindow && width > 0 && height > 0) {
            pendingLayout = true
            postOnAnimation(relayout)
        }
    }

    override fun draw(canvas: Canvas) {
        val checkpoint = canvas.save()
        canvas.clipRect(0, 0, width, height)
        try {
            super.draw(canvas)
        } finally {
            canvas.restoreToCount(checkpoint)
        }
    }

    override fun setCustomEventEmitter(emitter: ((String, String?) -> Unit)?) {
        emit = emitter
    }

    override fun applyCustomPayload(payload: String) {
        if (payload == lastPayload) return
        lastPayload = payload
        val json = runCatching { JSONObject(payload) }.getOrNull() ?: return
        val nextId = if (json.has("playerId") && !json.isNull("playerId")) {
            json.optLong("playerId", -1L)
        } else {
            -1L
        }
        val nextFit = json.optString("contentFit", "contain")
        val nextControls = json.optBoolean("nativeControls", true)
        val nextFullscreen = json.optBoolean("fullscreenEnabled", true)

        val playerChanged = nextId != playerId
        if (playerChanged && playerId > 0L) {
            VideoSurfaceRegistry.detachSurface(playerId, this)
        }
        playerId = nextId
        contentFit = nextFit
        nativeControls = nextControls
        fullscreenEnabled = nextFullscreen

        if (playerChanged) {
            scrubbing = false
            controlsVisible = true
            surfaceState = if (playerId > 0L && isAttachedToWindow) {
                VideoSurfaceRegistry.attachSurface(playerId, surface, this)
            } else VideoSurfaceState()
        }
        scheduleControlsAutoHide()
        if (!fullscreenEnabled && fullscreenDialog != null) {
            exitFullscreen()
        }
        updateTextureTransform()
        updateControlsChrome()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (playerId > 0L) {
            surfaceState = VideoSurfaceRegistry.attachSurface(playerId, surface, this)
            scheduleControlsAutoHide()
            updateTextureTransform()
            updateControlsChrome()
        }
    }

    override fun onDetachedFromWindow() {
        exitFullscreen()
        main.removeCallbacks(hideControls)
        removeCallbacks(relayout)
        pendingLayout = false
        if (playerId > 0L) {
            VideoSurfaceRegistry.detachSurface(playerId, this)
        }
        releaseSurface()
        super.onDetachedFromWindow()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        updateTextureTransform()
    }

    override fun onSurfaceTextureAvailable(st: SurfaceTexture, width: Int, height: Int) {
        releaseSurface()
        val created = Surface(st)
        surface = created
        if (playerId > 0L) {
            VideoSurfaceRegistry.updateSurface(playerId, created, this)
        }
        updateTextureTransform()
    }

    override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, width: Int, height: Int) {
        updateTextureTransform()
    }

    override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
        if (playerId > 0L) {
            VideoSurfaceRegistry.updateSurface(playerId, null, this)
        }
        releaseSurface()
        return true
    }

    override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}

    override fun onVideoSurfaceState(state: VideoSurfaceState) {
        main.post {
            if (!VideoSurfaceRegistry.isCurrent(playerId, this, state)) return@post
            val previous = surfaceState
            surfaceState = state
            if (previous.videoWidth != state.videoWidth || previous.videoHeight != state.videoHeight) {
                updateTextureTransform()
            }
            if (previous.playing != state.playing) {
                if (!state.playing) controlsVisible = true
                scheduleControlsAutoHide()
            }
            updateControlsChrome()
        }
    }

    internal fun enterFullscreen() {
        if (!fullscreenEnabled || fullscreenDialog != null) return
        val parentGroup = stage.parent as? ViewGroup ?: return
        parentGroup.removeView(stage)
        val dialog = Dialog(context, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.setContentView(
            stage,
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        dialog.setOnDismissListener {
            if (fullscreenDialog === dialog) {
                restoreStageFromFullscreen()
            }
        }
        fullscreenDialog = dialog
        fullscreenButton.text = "Exit"
        fullscreenButton.contentDescription = "Exit fullscreen"
        runCatching { dialog.show() }.onFailure {
            restoreStageFromFullscreen(emitExit = false)
            return
        }
        inFullscreen = true
        emitControl("fullscreenEnter")
    }

    internal fun exitFullscreen() {
        val dialog = fullscreenDialog ?: return
        fullscreenDialog = null
        runCatching { dialog.dismiss() }
        restoreStageFromFullscreen(emitExit = true)
    }

    private fun restoreStageFromFullscreen(emitExit: Boolean = true) {
        fullscreenDialog = null
        val wasFullscreen = inFullscreen
        inFullscreen = false
        (stage.parent as? ViewGroup)?.removeView(stage)
        if (stage.parent == null) {
            addView(stage, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        }
        fullscreenButton.text = "Full"
        fullscreenButton.contentDescription = "Fullscreen"
        updateTextureTransform()
        if (emitExit && wasFullscreen) {
            emitControl("fullscreenExit")
        }
    }

    private fun updateTextureTransform() {
        val vw = textureView.width.takeIf { it > 0 } ?: width
        val vh = textureView.height.takeIf { it > 0 } ?: height
        val scale = computeTextureScale(vw, vh, surfaceState.videoWidth, surfaceState.videoHeight, contentFit)
        val matrix = Matrix()
        matrix.setScale(scale.scaleX, scale.scaleY, vw / 2f, vh / 2f)
        textureView.setTransform(matrix)
    }

    private fun updateControlsChrome() {
        controlsBar.visibility = if (nativeControls && controlsVisible) View.VISIBLE else View.GONE
        fullscreenButton.visibility = if (fullscreenEnabled) View.VISIBLE else View.GONE
        playPauseButton.text = if (surfaceState.playing) "Pause" else "Play"
        playPauseButton.contentDescription = if (surfaceState.playing) "Pause" else "Play"
        if (!scrubbing) {
            seekBar.progress = progressFromPosition(surfaceState.positionSec, surfaceState.durationSec, SEEK_MAX)
            timeView.text = "${formatMediaTime(surfaceState.positionSec)} / ${formatMediaTime(surfaceState.durationSec)}"
        }
    }

    private fun scheduleControlsAutoHide() {
        main.removeCallbacks(hideControls)
        if (nativeControls && surfaceState.playing && !scrubbing) {
            main.postDelayed(hideControls, CONTROLS_AUTO_HIDE_MS)
        }
    }

    private fun emitControl(action: String, positionSec: Double? = null) {
        val payload = JSONObject().put("action", action)
        if (positionSec != null && positionSec.isFinite()) {
            payload.put("positionSec", positionSec)
        }
        emit?.invoke("controlAction", payload.toString())
    }

    private fun releaseSurface() {
        val old = surface
        surface = null
        old?.release()
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
