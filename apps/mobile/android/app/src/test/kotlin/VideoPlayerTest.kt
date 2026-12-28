package dev.bakenative.threaddesk

import android.app.Activity
import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.media.AudioManager
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import bakenative.app.videoplayer.VideoFrameRetriever
import bakenative.app.videoplayer.VideoPlayerModule
import bakenative.app.videoplayer.VideoSurfaceRegistry
import bakenative.app.videoplayer.VideoSurfaceState
import bakenative.app.videoplayer.VideoThumbnailer
import bakenative.app.videoplayer.VideoTrack
import bakenative.app.videoplayer.fitThumbnailBounds
import bakenative.app.videoplayer.validateVideoUri
import bakenative.app.videosurface.TextureScale
import bakenative.app.videosurface.VideoSurfaceView
import bakenative.app.videosurface.computeTextureScale
import bakenative.app.videosurface.formatMediaTime
import bakenative.app.videosurface.positionFromProgress
import bakenative.app.videosurface.progressFromPosition
import com.bakenative.BakeNativeCustomViewRegistry
import com.bakenative.BakeView
import com.bakenative.generated.VideoPlaybackOptions
import com.bakenative.generated.VideoPlayerEvent
import com.bakenative.generated.VideoPlayerEventKind
import com.bakenative.generated.registerBakeViews
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowMediaMetadataRetriever
import org.robolectric.shadows.ShadowMediaPlayer
import org.robolectric.shadows.util.DataSource

// A long GOP: the requested frame is between sync samples. The widths identify the frames.
@Implements(MediaMetadataRetriever::class)
class TimestampFrames : ShadowMediaMetadataRetriever() {
    @Implementation
    override fun getScaledFrameAtTime(timeUs: Long, option: Int, width: Int, height: Int): Bitmap? =
        if (timeUs == 2_000_000L) null else getFrameAtTime(timeUs, option)

    @Implementation
    override fun getFrameAtTime(timeUs: Long, option: Int): Bitmap {
        val width = when {
            option == MediaMetadataRetriever.OPTION_CLOSEST && timeUs == 1_000_000L -> 120
            option == MediaMetadataRetriever.OPTION_CLOSEST && timeUs == 2_000_000L -> 160
            else -> 80
        }
        return Bitmap.createBitmap(width, 64, Bitmap.Config.ARGB_8888)
    }
}

class VideoSurfaceGeometryTest {
    @Test
    fun computesContainCoverFillScaleWithoutDivisionByZero() {
        assertEquals(TextureScale(1f, 0.5625f), computeTextureScale(400, 400, 1920, 1080, "contain"))
        assertEquals(TextureScale(16f / 9f, 1f), computeTextureScale(400, 400, 1920, 1080, "cover"))
        assertEquals(TextureScale(1f, 1f), computeTextureScale(400, 400, 1920, 1080, "fill"))
        assertEquals(TextureScale(1f, 1f), computeTextureScale(0, 400, 1920, 1080, "contain"))
        assertEquals(TextureScale(1f, 1f), computeTextureScale(400, 400, 0, 1080, "contain"))
    }

    @Test
    fun formatsMediaTimeAndMapsSeekProgress() {
        assertEquals("0:00", formatMediaTime(0.0))
        assertEquals("0:00", formatMediaTime(-3.0))
        assertEquals("1:05", formatMediaTime(65.0))
        assertEquals("1:02:03", formatMediaTime(3723.0))
        assertEquals(500, progressFromPosition(5.0, 10.0, 1000))
        assertEquals(5.0, positionFromProgress(500, 10.0, 1000), 0.001)
        assertEquals(480 to 270, fitThumbnailBounds(1920, 1080, 480))
        assertEquals(320 to 240, fitThumbnailBounds(320, 240, 480))
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 34], application = Application::class)
class VideoPlayerTest {
    private lateinit var context: Application
    private lateinit var main: org.robolectric.shadows.ShadowLooper
    private lateinit var tempCache: File
    private lateinit var media: MediaPlayer
    private lateinit var shadowMedia: ShadowMediaPlayer
    private val sampleUrl = "https://example.test/clip.mp4"

    @Test
    @Config(shadows = [TimestampFrames::class])
    fun thumbnailsUseTheRequestedFrameBetweenKeyframesEvenWhenScalingFallsBack() {
        val decoder = VideoThumbnailer(context, tempCache)
        assertEquals(80L, decoder.extract(sampleUrl, 0.0, 480).width)
        assertEquals(120L, decoder.extract(sampleUrl, 1.0, 480).width)
        assertEquals(160L, decoder.extract(sampleUrl, 2.0, 480).width)
    }

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        main = shadowOf(Looper.getMainLooper())
        tempCache = File(context.cacheDir, "video-test-${UUID.randomUUID()}").apply { mkdirs() }
        VideoSurfaceRegistry.resetForTests()
        ShadowMediaPlayer.setCreateListener { player, state ->
            media = player
            shadowMedia = state
        }
        ShadowMediaPlayer.addMediaInfo(
            DataSource.toDataSource(sampleUrl),
            ShadowMediaPlayer.MediaInfo(5000, 40),
        )
    }

    @After
    fun tearDown() {
        ShadowMediaPlayer.setCreateListener(null)
        VideoSurfaceRegistry.resetForTests()
        tempCache.deleteRecursively()
    }

    @Test
    fun validatesAllowedVideoSchemesAndRejectsUnsafeInputs() {
        assertEquals("https", validateVideoUri("https://media.test/clip.mp4").scheme)
        assertEquals("content", validateVideoUri("content://media/external/video/1").scheme)
        assertEquals("file", validateVideoUri("file:///cache/clip.mp4").scheme)

        for (bad in listOf("", "   ", "javascript:alert(1)", "data:video/mp4;base64,AA==", "file:///cache/../etc/passwd", "https://")) {
            val err = runCatching { validateVideoUri(bad) }.exceptionOrNull()
            assertTrue("Expected BakeNativeModuleError for '$bad', got $err", err is BakeNativeModuleError)
        }
    }

    @Test
    fun trackPlaysPausesRespectsAudioFocusLossAndEmitsCompletionOnce() {
        val events = CopyOnWriteArrayList<VideoPlayerEvent>()
        var appliedRate = 1f
        val track = VideoTrack(
            context = context,
            handler = Handler(Looper.getMainLooper()),
            id = 42L,
            makePlayer = {
                object : MediaPlayer() {
                    override fun setPlaybackParams(params: PlaybackParams) {
                        appliedRate = params.speed
                        super.setPlaybackParams(params)
                    }
                }
            },
            emit = { events.add(it) },
        )
        try {
            track.load(Uri.parse(sampleUrl))
            track.configure(VideoPlaybackOptions(playbackRate = 1.5, preservesPitch = true))
            track.play()
            main.idleFor(60, TimeUnit.MILLISECONDS)

            assertTrue(events.any { it.kind == VideoPlayerEventKind.STATUS && it.status == "readyToPlay" })
            assertTrue(events.any { it.kind == VideoPlayerEventKind.PLAYING && it.active == true })
            assertTrue(media.isPlaying)
            assertEquals(1.5f, appliedRate, 0.01f)

            val focus = shadowOf(context.getSystemService(AudioManager::class.java)).lastAudioFocusRequest
            assertNotNull(focus)
            focus.listener.onAudioFocusChange(AudioManager.AUDIOFOCUS_LOSS)
            main.idle()
            assertFalse(media.isPlaying)
            assertTrue(events.last { it.kind == VideoPlayerEventKind.PLAYING }.active == false)

            // Resume and run to completion.
            track.play()
            main.idleFor(6, TimeUnit.SECONDS)
            assertEquals(1, events.count { it.kind == VideoPlayerEventKind.ENDED })
            assertFalse(media.isPlaying)

            track.close()
            assertEquals(ShadowMediaPlayer.State.END, shadowMedia.state)
        } finally {
            track.close()
        }
    }

    @Test
    fun bufferingLongerThanOneTickResumesProgressOnceAndPauseStopsIt() {
        val events = mutableListOf<VideoPlayerEvent>()
        val track = VideoTrack(context, Handler(Looper.getMainLooper()), 43L, emit = { events.add(it) })
        fun ticks() = events.count { it.kind == VideoPlayerEventKind.PROGRESS }
        try {
            track.load(Uri.parse(sampleUrl))
            track.play()
            main.idleFor(60, TimeUnit.MILLISECONDS)
            assertTrue(media.isPlaying)
            shadowMedia.invokeInfoListener(MediaPlayer.MEDIA_INFO_BUFFERING_START, 0)
            main.idleFor(600, TimeUnit.MILLISECONDS)
            assertEquals(0, ticks())
            repeat(2) { shadowMedia.invokeInfoListener(MediaPlayer.MEDIA_INFO_BUFFERING_END, 0) }
            main.idleFor(510, TimeUnit.MILLISECONDS)
            assertEquals(2, ticks())
            track.pause()
            main.idleFor(510, TimeUnit.MILLISECONDS)
            assertEquals(2, ticks())
        } finally {
            track.close()
        }
    }

    @Test
    fun thumbnailerScalesFrameIntoCacheWithoutTouchingAudioFocus() = runBlocking {
        val sourceFile = File(tempCache, "source.mp4").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        val audioBefore = shadowOf(context.getSystemService(AudioManager::class.java)).lastAudioFocusRequest
        val thumbnailer = VideoThumbnailer(
            context = context,
            cacheRoot = tempCache,
            makeRetriever = {
                object : VideoFrameRetriever {
                    override fun setDataSource(context: Context, uri: Uri) {}
                    override fun extractFrame(timeUs: Long, maxEdge: Int): Bitmap =
                        Bitmap.createBitmap(1200, 600, Bitmap.Config.ARGB_8888)
                    override fun close() {}
                }
            },
        )
        val module = VideoPlayerModule(context).apply {
            this.thumbnailer = thumbnailer
            this.ioDispatcher = Dispatchers.IO
        }
        try {
            val result = module.thumbnail(sourceFile.toURI().toASCIIString(), 0.0, 480L)
            assertEquals(480L, result.width)
            assertEquals(240L, result.height)
            assertTrue(result.uri.startsWith("file:"))
            val outputFile = File(Uri.parse(result.uri).path!!)
            assertTrue(outputFile.isFile)
            assertTrue(outputFile.length() > 0L)
            // Source file is never modified or deleted, and audio focus was never requested.
            assertTrue(sourceFile.isFile)
            assertEquals(
                audioBefore,
                shadowOf(context.getSystemService(AudioManager::class.java)).lastAudioFocusRequest,
            )
        } finally {
            module.releaseResources()
        }
    }

    private fun withMountedSurface(check: (VideoSurfaceView, ViewGroup) -> Unit) {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        try {
            val view = VideoSurfaceView(controller.get())
            controller.get().setContentView(view)
            view.applyCustomPayload("""{"playerId":81}""")
            main.idle()
            assertTrue(view.isAttachedToWindow)
            val stage = view.getChildAt(0) as ViewGroup
            check(view, stage.getChildAt(1) as ViewGroup)
        } finally {
            controller.pause().stop().destroy()
        }
    }

    @Test
    fun progressDoesNotPostponeAutoHideAndPauseShowsControls() = withMountedSurface { _, controls ->
        repeat(13) {
            VideoSurfaceRegistry.publishState(81, VideoSurfaceState(playing = true, positionSec = it * 0.25))
            main.idleFor(250, TimeUnit.MILLISECONDS)
        }
        assertEquals(View.GONE, controls.visibility)
        VideoSurfaceRegistry.publishState(81, VideoSurfaceState(playing = false))
        main.idle()
        assertEquals(View.VISIBLE, controls.visibility)
    }

    @Test
    fun oldTrackCannotChangeControlsAfterTheSurfaceIsReused() = withMountedSurface { view, controls ->
        val button = controls.getChildAt(0)
        assertEquals("Play", button.contentDescription)
        VideoSurfaceRegistry.publishState(81, VideoSurfaceState(playing = true))
        view.applyCustomPayload("""{"playerId":82}""")
        main.idle()
        assertEquals("Play", button.contentDescription)
        VideoSurfaceRegistry.publishState(82, VideoSurfaceState(playing = true))
        main.idle()
        assertEquals("Pause", button.contentDescription)
    }

    @Test
    fun videoSurfaceViewRegistersEmitsControlAndFullscreenEventsAndDetachesCleanly() {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val activity = controller.get()
        val host = FrameLayout(activity).also { activity.setContentView(it) }
        registerBakeViews()
        val typeId = BakeNativeCustomViewRegistry.typeIdFor("VideoSurface")
        val surfaceView = BakeNativeCustomViewRegistry.create(typeId, activity) as VideoSurfaceView
        val emitted = mutableListOf<Pair<String, String?>>()
        surfaceView.setCustomEventEmitter { event, payload -> emitted.add(event to payload) }

        try {
            val parent = BakeView(activity)
            host.addView(parent, 400, 240)
            parent.addView(surfaceView)
            surfaceView.applyCustomPayload(
                JSONObject()
                    .put("playerId", 77)
                    .put("contentFit", "contain")
                    .put("nativeControls", true)
                    .put("fullscreenEnabled", true)
                    .toString(),
            )
            surfaceView.measure(
                View.MeasureSpec.makeMeasureSpec(400, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(240, View.MeasureSpec.EXACTLY),
            )
            surfaceView.layout(0, 0, 400, 240)
            main.idle()

            surfaceView.enterFullscreen()
            surfaceView.exitFullscreen()
            main.idle()

            val actions = emitted
                .filter { it.first == "controlAction" && it.second != null }
                .map { JSONObject(it.second!!).getString("action") }
            assertEquals(listOf("fullscreenEnter", "fullscreenExit"), actions)
        } finally {
            controller.pause().stop().destroy()
            BakeNativeCustomViewRegistry.unregister("VideoSurface")
        }
    }
}
