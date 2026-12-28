package dev.bakenative.threaddesk

import android.app.Application
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import bakenative.app.attachmentaudio.AttachmentMediaSession
import bakenative.app.attachmentaudio.AttachmentTrack
import bakenative.app.attachmentaudio.AttachmentAudioModule
import bakenative.app.attachmentaudio.LockScreenHost
import com.bakenative.BakeNativeTestingApi
import com.bakenative.modules.invoke
import com.bakenative.modules.subscribe
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import com.bakenative.generated.LockScreenMetadata
import com.bakenative.generated.PlaybackUpdate
import com.bakenative.generated.RemotePlaybackCommand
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

    private class FakeLockScreenHost : LockScreenHost {
        data class Metadata(val title: String, val artist: String, val durationMs: Long)
        data class State(val state: Int, val positionMs: Long, val speed: Float, val actions: Long)

        @Volatile var onPlay: (() -> Unit)? = null
        @Volatile var onPause: (() -> Unit)? = null
        @Volatile var active = false
            private set
        @Volatile var closed = false
            private set
        val readyLatch = CountDownLatch(1)
        val closedLatch = CountDownLatch(1)
        val metadataHistory = mutableListOf<Metadata>()
        val stateHistory = mutableListOf<State>()
        val metadata: Metadata? get() = metadataHistory.lastOrNull()
        val state: State? get() = stateHistory.lastOrNull()

        override fun setCallbacks(onPlay: () -> Unit, onPause: () -> Unit) {
            this.onPlay = onPlay
            this.onPause = onPause
        }

        override fun setMetadata(title: String, artist: String, durationMs: Long) {
            metadataHistory.add(Metadata(title, artist, durationMs))
        }

        override fun setPlaybackState(state: Int, positionMs: Long, speed: Float, actions: Long) {
            stateHistory.add(State(state, positionMs, speed, actions))
        }

        override fun setActive(active: Boolean) {
            this.active = active
            if (active) readyLatch.countDown()
        }

        override fun close() {
            closed = true
            active = false
            closedLatch.countDown()
        }
    }

    private fun status(
        sourceId: Double,
        playing: Boolean = false,
        prepared: Boolean = true,
        buffering: Boolean = false,
        finished: Boolean = false,
        failed: Boolean = false,
        position: Double = 0.0,
        duration: Double = 5.0,
    ) = PlaybackUpdate(
        sourceId = sourceId,
        revision = 1.0,
        playing = playing,
        prepared = prepared,
        buffering = buffering,
        finished = finished,
        failed = failed,
        interrupted = false,
        position = position,
        duration = duration,
        completedSeek = 0.0,
    )

    @Test fun lockScreenPublishesMetadataStateAndRoutesRemoteCommands() {
        val hosts = mutableListOf<FakeLockScreenHost>()
        val commands = mutableListOf<RemotePlaybackCommand>()
        val controls = AttachmentMediaSession(
            makeHost = { FakeLockScreenHost().also { hosts.add(it) } },
            sendRemote = { commands.add(it) },
        )

        controls.configure(1.0, active = true, title = "B3Code", artist = "Read aloud", trackAlive = true)
        val host = hosts.single()
        assertTrue(host.active)
        assertEquals(FakeLockScreenHost.Metadata("B3Code", "Read aloud", 0L), host.metadata)
        assertEquals(PlaybackState.STATE_PAUSED, host.state?.state)

        controls.onTrackUpdate(status(1.0, playing = true, position = 1.25, duration = 12.5), speed = 1.5f)
        assertEquals(FakeLockScreenHost.Metadata("B3Code", "Read aloud", 12_500L), host.metadata)
        assertEquals(PlaybackState.STATE_PLAYING, host.state?.state)
        assertEquals(1_250L, host.state?.positionMs)
        assertEquals(1.5f, host.state?.speed ?: 0f, 0.001f)

        host.onPause?.invoke()
        host.onPlay?.invoke()
        assertEquals(
            listOf(RemotePlaybackCommand(1.0, false), RemotePlaybackCommand(1.0, true)),
            commands,
        )

        controls.onTrackUpdate(status(1.0, playing = false, buffering = true, position = 2.0, duration = 12.5), speed = 1.5f)
        assertEquals(PlaybackState.STATE_BUFFERING, host.state?.state)
        assertEquals(0f, host.state?.speed ?: -1f, 0.001f)

        controls.onTrackUpdate(status(1.0, playing = false, finished = true, position = 12.5, duration = 12.5), speed = 1.5f)
        assertEquals(PlaybackState.STATE_STOPPED, host.state?.state)

        controls.configure(1.0, active = false, title = "", artist = "", trackAlive = true)
        assertTrue(host.closed)
        assertFalse(host.active)

        // Stale callbacks captured before revocation must be ignored.
        host.onPlay?.invoke()
        host.onPause?.invoke()
        assertEquals(2, commands.size)
    }

    @Test fun lockScreenTransfersOwnershipAndIgnoresStaleOwnerCallbacksUpdatesAndDispose() {
        val hosts = mutableListOf<FakeLockScreenHost>()
        val commands = mutableListOf<RemotePlaybackCommand>()
        val controls = AttachmentMediaSession(
            makeHost = { FakeLockScreenHost().also { hosts.add(it) } },
            sendRemote = { commands.add(it) },
        )

        controls.configure(1.0, active = true, title = "First", artist = "One", trackAlive = true)
        val host = hosts.single()
        val stalePlay = checkNotNull(host.onPlay)
        val stalePause = checkNotNull(host.onPause)
        controls.onTrackUpdate(status(1.0, playing = true, position = 1.0, duration = 10.0), speed = 1.0f)

        controls.configure(2.0, active = true, title = "Second", artist = "Two", trackAlive = true)
        assertEquals(1, hosts.size)
        assertEquals(FakeLockScreenHost.Metadata("Second", "Two", 0L), host.metadata)
        assertEquals(PlaybackState.STATE_PAUSED, host.state?.state)

        // Stale track updates, revocation, disposal, and callbacks must not touch the new owner.
        controls.onTrackUpdate(status(1.0, playing = true, position = 4.0, duration = 10.0), speed = 1.0f)
        controls.onTrackUpdate(status(1.0, failed = true), speed = 1.0f)
        controls.configure(1.0, active = false, title = "", artist = "", trackAlive = false)
        controls.onTrackDisposed(1.0)
        stalePlay()
        stalePause()
        assertFalse(host.closed)
        assertTrue(host.active)
        assertEquals(FakeLockScreenHost.Metadata("Second", "Two", 0L), host.metadata)
        assertTrue(commands.isEmpty())

        host.onPlay?.invoke()
        assertEquals(listOf(RemotePlaybackCommand(2.0, true)), commands)

        // Disposing the active owner releases the MediaSession and invalidates its callbacks.
        val secondPlay = checkNotNull(host.onPlay)
        controls.onTrackDisposed(2.0)
        assertTrue(host.closed)
        secondPlay()
        assertEquals(1, commands.size)

        // Failing an active owner revokes MediaSession and prevents re-activating a failed source.
        controls.configure(3.0, active = true, title = "Third", artist = "Three", trackAlive = true)
        val thirdHost = hosts.last()
        controls.onTrackUpdate(status(3.0, failed = true), speed = 1.0f)
        assertTrue(thirdHost.closed)
        val countBeforeFailedReactivate = hosts.size
        controls.configure(3.0, active = true, title = "Third", artist = "Three", trackAlive = false)
        assertEquals(countBeforeFailedReactivate, hosts.size)
    }

    @Test fun lockScreenClosesOnDisposeStatusCancellationAndReload() {
        val hosts = LinkedBlockingQueue<FakeLockScreenHost>()
        val statusEvents = LinkedBlockingQueue<PlaybackUpdate>()
        val remoteEvents = LinkedBlockingQueue<RemotePlaybackCommand>()
        val module = AttachmentAudioModule(
            context = context,
            makePlayer = { MediaPlayer() },
            makeLockScreen = { _, _ -> FakeLockScreenHost().also { hosts.add(it) } },
        )

        // Subscribing onRemote before onStatus must survive onStatus initialization.
        val remoteSub = module.onRemote { remoteEvents.add(it) }
        val statusSub = module.onStatus { statusEvents.add(it) }
        try {
            val id = module.load(url, 500.0)
            module.lockScreen(id, true, LockScreenMetadata("B3Code", "Read aloud"))
            val host = checkNotNull(hosts.poll(3, TimeUnit.SECONDS))
            assertTrue(host.readyLatch.await(3, TimeUnit.SECONDS))
            val onPlay = checkNotNull(host.onPlay)
            onPlay()
            assertEquals(RemotePlaybackCommand(id, true), remoteEvents.poll(3, TimeUnit.SECONDS))

            // Disposing the active source closes its MediaSession.
            module.dispose(id)
            assertTrue(host.closedLatch.await(3, TimeUnit.SECONDS))
            onPlay()
            assertNull(remoteEvents.poll(100, TimeUnit.MILLISECONDS))

            // Reload (releaseResources) closes any active MediaSession and clears onRemote.
            val nextId = module.load(url, 500.0)
            module.lockScreen(nextId, true, LockScreenMetadata("B3Code", "Read aloud"))
            val nextHost = checkNotNull(hosts.poll(3, TimeUnit.SECONDS))
            assertTrue(nextHost.readyLatch.await(3, TimeUnit.SECONDS))
            module.releaseResources()
            assertTrue(nextHost.closedLatch.await(3, TimeUnit.SECONDS))
            nextHost.onPlay?.invoke()
            assertNull(remoteEvents.poll(100, TimeUnit.MILLISECONDS))

            // Cancelling onStatus also closes an active MediaSession.
            val freshRemote = module.onRemote { remoteEvents.add(it) }
            val freshStatus = module.onStatus { statusEvents.add(it) }
            try {
                remoteSub.cancel()
                val thirdId = module.load(url, 500.0)
                module.lockScreen(thirdId, true, LockScreenMetadata("B3Code", "Read aloud"))
                val thirdHost = checkNotNull(hosts.poll(3, TimeUnit.SECONDS))
                assertTrue(thirdHost.readyLatch.await(3, TimeUnit.SECONDS))
                thirdHost.onPause?.invoke()
                assertEquals(RemotePlaybackCommand(thirdId, false), remoteEvents.poll(3, TimeUnit.SECONDS))
                freshStatus.cancel()
                assertTrue(thirdHost.closedLatch.await(3, TimeUnit.SECONDS))
                thirdHost.onPlay?.invoke()
                assertNull(remoteEvents.poll(100, TimeUnit.MILLISECONDS))
            } finally {
                freshStatus.cancel()
                freshRemote.cancel()
            }
        } finally {
            statusSub.cancel()
            remoteSub.cancel()
            module.releaseResources()
        }
    }
}
