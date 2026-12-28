package dev.bakenative.threaddesk

import android.app.Application
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Handler
import android.os.Looper
import bakenative.app.attachmentaudio.AttachmentTrack
import bakenative.app.attachmentaudio.AttachmentAudioModule
import com.bakenative.BakeNativeTestingApi
import com.bakenative.modules.invoke
import com.bakenative.modules.subscribe
import java.util.concurrent.LinkedBlockingQueue
import com.bakenative.generated.PlaybackUpdate
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowMediaPlayer
import org.robolectric.shadows.util.DataSource

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 35], application = Application::class)
class AttachmentAudioTest {
    private val context = RuntimeEnvironment.getApplication()
    private val main = shadowOf(Looper.getMainLooper())
    private val updates = mutableListOf<PlaybackUpdate>()
    private var speed = 1f
    // Robolectric leaves MediaPlayer's native playback parameter methods unimplemented.
    private val track = AttachmentTrack(context, Handler(Looper.getMainLooper()), 7.0, 500, {
        object : MediaPlayer() {
            override fun setPlaybackParams(params: PlaybackParams) {
                speed = params.speed
                super.setPlaybackParams(params)
            }
        }
    }) { updates.add(it) }
    private val url = "https://example.test/recording.wav"
    private lateinit var media: MediaPlayer
    private lateinit var shadow: ShadowMediaPlayer

    @Before fun setup() {
        ShadowMediaPlayer.setCreateListener { player, state ->
            media = player
            shadow = state
        }
        ShadowMediaPlayer.addMediaInfo(DataSource.toDataSource(url), ShadowMediaPlayer.MediaInfo(5000, 40))
    }

    @After fun teardown() {
        track.close()
        ShadowMediaPlayer.setCreateListener(null)
    }

    @Test fun pausingDuringPreparationDoesNotStartAndDelayDoesNotLeakTicks() {
        track.open(url)
        track.play(1.0)
        track.pause()
        main.idleFor(50, TimeUnit.MILLISECONDS)
        assertTrue(updates.last().prepared)
        assertFalse(media.isPlaying)
        assertEquals(5.0, updates.last().duration, 0.0)
        track.play(1.0)
        assertTrue(updates.last().playing)
        main.idleFor(510, TimeUnit.MILLISECONDS)
        assertTrue(updates.last().position > 0.0)
        track.pause()
        val count = updates.size
        track.rate(1.5)
        assertFalse(media.isPlaying)
        main.idleFor(1, TimeUnit.SECONDS)
        assertEquals(count, updates.size)
    }

    @Test fun seekBeforeReadyAndCoalescedSeeksResumeAtTheLatestPoint() {
        track.open(url)
        shadow.seekDelay = 100
        track.seek(1.0, 1.0)
        track.play(1.0)
        main.idleFor(50, TimeUnit.MILLISECONDS)
        assertFalse(media.isPlaying)
        track.seek(2.0, 2.0)
        track.seek(3.0, 3.0)
        main.idleFor(200, TimeUnit.MILLISECONDS)
        assertTrue(updates.last().playing)
        assertEquals(3.0, updates.last().completedSeek, 0.0)
        assertEquals(3.0, updates.last().position, 0.05)
    }

    @Test fun focusLossPausesAndCloseStopsEveryCallback() {
        track.open(url)
        track.play(1.0)
        main.idleFor(60, TimeUnit.MILLISECONDS)
        val focus = shadowOf(context.getSystemService(AudioManager::class.java)).lastAudioFocusRequest
        focus.listener.onAudioFocusChange(AudioManager.AUDIOFOCUS_LOSS)
        main.idle()
        assertTrue(updates.last().interrupted)
        assertFalse(media.isPlaying)
        track.close()
        val count = updates.size
        main.idleFor(10, TimeUnit.SECONDS)
        assertEquals(count, updates.size)
        assertEquals(ShadowMediaPlayer.State.END, shadow.state)
    }

    @Test fun finishesOnceAndCanReplay() {
        track.open(url)
        track.play(1.0)
        main.idleFor(6, TimeUnit.SECONDS)
        assertEquals(1, updates.count { it.finished })
        assertTrue(updates.last().finished)
        track.play(1.0)
        assertTrue(updates.last().playing)
    }

    @OptIn(BakeNativeTestingApi::class)
    @Test fun generatedBindingsKeepCommandOrderAndCancelTheWorker() {
        val module = AttachmentAudioModule(context)
        val received = LinkedBlockingQueue<Pair<Thread, Map<*, *>>>()
        val subscription = module.subscribe("onStatus") { event ->
            received.add(Thread.currentThread() to (event as Map<*, *>))
        }
        val worker: Thread
        try {
            val firstId = module.invoke("load", "invalid:first", 500.0)
            module.invoke("dispose", firstId)
            val secondId = module.invoke("load", "invalid:second", 500.0)
            assertNotEquals(firstId, secondId)
            val first = checkNotNull(received.poll(3, TimeUnit.SECONDS))
            val second = checkNotNull(received.poll(3, TimeUnit.SECONDS))
            worker = first.first
            assertNotSame(Thread.currentThread(), worker)
            assertSame(worker, second.first)
            assertEquals(firstId, first.second["sourceId"])
            assertEquals(secondId, second.second["sourceId"])
            assertEquals(true, first.second["failed"])
        } finally {
            subscription.cancel()
        }
        worker.join(3000)
        assertFalse(worker.isAlive)
    }

    @Test fun aLateFocusLossCannotStopTheNextPlayback() {
        track.open(url)
        track.play(1.0)
        main.idleFor(60, TimeUnit.MILLISECONDS)
        val manager = shadowOf(context.getSystemService(AudioManager::class.java))
        val old = manager.lastAudioFocusRequest
        track.pause()
        track.rate(1.5)
        track.play(1.5)
        assertTrue(media.isPlaying)
        assertEquals(1.5f, speed, 0.001f)
        old.listener.onAudioFocusChange(AudioManager.AUDIOFOCUS_LOSS)
        assertTrue(media.isPlaying)
        assertTrue(updates.last().playing)
    }

    @Test fun noSeekCallbackCannotKeepAPreviewWaitingForever() {
        track.open(url)
        shadow.seekDelay = -1
        track.seek(2.0, 2.0)
        main.idleFor(31, TimeUnit.SECONDS)
        assertTrue(updates.last().failed)
        assertEquals(ShadowMediaPlayer.State.END, shadow.state)
    }

    @Test fun seekAcrossCompletionRestartsOnlyIfStillRequested() {
        track.open(url)
        track.play(1.0, 1.0)
        main.idleFor(60, TimeUnit.MILLISECONDS)
        shadow.seekDelay = 100
        track.seek(2.0, 2.0)
        shadow.invokeCompletionListener()
        main.idleFor(120, TimeUnit.MILLISECONDS)
        assertTrue(media.isPlaying)
        assertEquals(2.0, updates.last().completedSeek, 0.0)
        assertEquals(2.0, updates.last().revision, 0.0)
        assertFalse(updates.last().finished)
    }

    @Test fun reloadInvalidatesTheOldSubscriptionWithoutCancellingTheNewOne() {
        val module = AttachmentAudioModule(context)
        val workers = LinkedBlockingQueue<Thread>()
        val old = module.onStatus { workers.add(Thread.currentThread()) }
        val firstId = module.load("invalid:first", 500.0)
        val first = checkNotNull(workers.poll(3, TimeUnit.SECONDS))
        module.releaseResources()
        module.releaseResources()
        first.join(3000)
        assertFalse(first.isAlive)
        val current = module.onStatus { workers.add(Thread.currentThread()) }
        try {
            old.cancel()
            assertNotEquals(firstId, module.load("invalid:second", 500.0))
            assertNotSame(first, checkNotNull(workers.poll(3, TimeUnit.SECONDS)))
        } finally {
            current.cancel()
        }
    }

    @Test fun invalidSourcesFailOnce() {
        track.open("javascript:invalid")
        track.play(1.0)
        track.close()
        assertTrue(updates.single().failed)
    }
}
