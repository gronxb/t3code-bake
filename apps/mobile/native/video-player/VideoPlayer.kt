// VideoPlayer on Android: native progressive MediaPlayer playback + MediaMetadataRetriever
// thumbnails. Spec: VideoPlayer.native.ts next to this file.
package bakenative.app.videoplayer

import android.content.Context
import android.media.MediaPlayer
import android.os.Handler
import android.os.HandlerThread
import com.bakenative.generated.VideoPlaybackOptions
import com.bakenative.generated.VideoPlayerEvent
import com.bakenative.generated.VideoPlayerSpec
import com.bakenative.generated.VideoThumbnailResult
import com.bakenative.modules.BakeNativeSubscription
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** `native.VideoPlayer` on Android. */
class VideoPlayerModule(context: Context) : VideoPlayerSpec() {
    private val appContext = context.applicationContext
    internal var playerFactory: () -> MediaPlayer = { MediaPlayer() }
    internal var thumbnailer: VideoThumbnailer = VideoThumbnailer(appContext)
    internal var ioDispatcher: CoroutineDispatcher = Dispatchers.IO

    private val lock = Any()
    private var workerThread: HandlerThread? = null
    private var workerHandler: Handler? = null
    private val tracks = ConcurrentHashMap<Long, VideoTrack>()
    private val listeners = CopyOnWriteArrayList<(VideoPlayerEvent) -> Unit>()

    private fun ensureWorker(): Handler = synchronized(lock) {
        val existing = workerHandler
        if (existing != null) return@synchronized existing
        val thread = HandlerThread("BakeVideoPlayer").apply { start() }
        val created = Handler(thread.looper)
        workerThread = thread
        workerHandler = created
        created
    }

    private fun dispatchEvent(event: VideoPlayerEvent) {
        for (listener in listeners) {
            runCatching { listener(event) }
        }
    }

    override fun create(): Long {
        val id = nextPlayerId.incrementAndGet()
        val handler = ensureWorker()
        val track = VideoTrack(
            context = appContext,
            handler = handler,
            id = id,
            makePlayer = playerFactory,
            emit = ::dispatchEvent,
        )
        tracks[id] = track
        return id
    }

    override suspend fun load(playerId: Long, uri: String) {
        val parsed = validateVideoUri(uri)
        val track = tracks[playerId] ?: return
        ensureWorker().post {
            if (tracks[playerId] === track) {
                track.load(parsed)
            }
        }
    }

    override fun clear(playerId: Long) {
        val track = tracks[playerId] ?: return
        ensureWorker().post {
            if (tracks[playerId] === track) {
                track.clear()
            }
        }
    }

    override fun play(playerId: Long) {
        val track = tracks[playerId] ?: return
        ensureWorker().post {
            if (tracks[playerId] === track) {
                track.play()
            }
        }
    }

    override fun pause(playerId: Long) {
        val track = tracks[playerId] ?: return
        ensureWorker().post {
            if (tracks[playerId] === track) {
                track.pause()
            }
        }
    }

    override fun seek(playerId: Long, seconds: Double) {
        val track = tracks[playerId] ?: return
        ensureWorker().post {
            if (tracks[playerId] === track) {
                track.seek(seconds)
            }
        }
    }

    override fun configure(playerId: Long, options: VideoPlaybackOptions) {
        val track = tracks[playerId] ?: return
        ensureWorker().post {
            if (tracks[playerId] === track) {
                track.configure(options)
            }
        }
    }

    override fun release(playerId: Long) {
        val track = tracks.remove(playerId) ?: return
        ensureWorker().post { track.close() }
    }

    override suspend fun thumbnail(
        uri: String,
        timeSec: Double,
        maxEdge: Long,
    ): VideoThumbnailResult = withContext(ioDispatcher) {
        thumbnailer.extract(uri, timeSec, maxEdge.coerceIn(16L, 2048L).toInt())
    }

    override fun onEvent(emit: (VideoPlayerEvent) -> Unit): BakeNativeSubscription {
        listeners.add(emit)
        return BakeNativeSubscription { listeners.remove(emit) }
    }

    override fun releaseResources() {
        listeners.clear()
        val toClose = ArrayList(tracks.values)
        tracks.clear()
        val thread: HandlerThread?
        val handler: Handler?
        synchronized(lock) {
            thread = workerThread
            handler = workerHandler
            workerThread = null
            workerHandler = null
        }
        if (handler != null && thread != null) {
            handler.post {
                for (track in toClose) {
                    runCatching { track.close() }
                }
                thread.quitSafely()
            }
        } else {
            for (track in toClose) {
                runCatching { track.close() }
            }
        }
    }

    companion object {
        private val nextPlayerId = AtomicLong(0L)
    }
}
