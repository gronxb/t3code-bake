// IncomingShare on Android: queues cold and warm ACTION_SEND / ACTION_SEND_MULTIPLE shares
// (including ClipData) in arrival order, validates granted content:// URIs off the main thread,
// persists pending metadata across restarts, and clears only the acknowledged Activity intent.
// Spec: IncomingShare.native.ts next to this file.
package bakenative.app.incomingshare

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.bakenative.generated.IncomingShareSpec
import com.bakenative.modules.BakeNativeSubscription
import java.io.File

/** `native.IncomingShare` on Android. */
class IncomingShareModule(context: Context) : IncomingShareSpec() {
    private val appContext: Context = context.applicationContext
    private val resolver = AndroidShareContentResolver(appContext)

    override suspend fun peek(): String = sharedStore(appContext).peek(resolver)

    override suspend fun acknowledge(id: String): Boolean = sharedStore(appContext).acknowledge(id, resolver)

    override fun onPending(emit: (String) -> Unit): BakeNativeSubscription =
        sharedStore(appContext).addPendingListener(this, emit)

    override fun releaseResources() {
        sharedStore(appContext).removeListenersForOwner(this)
    }

    companion object {
        private val storeLock = Any()
        @Volatile
        private var store: IncomingShareStore? = null

        private fun queueFile(appContext: Context): File {
            val base = appContext.noBackupFilesDir ?: appContext.filesDir
            return File(File(base, "bakenative-incoming-share"), "queue.json")
        }

        internal fun sharedStore(context: Context): IncomingShareStore {
            val existing = store
            if (existing != null) return existing
            val app = context.applicationContext
            return synchronized(storeLock) {
                store ?: IncomingShareStore(
                    ownPackageName = app.packageName,
                    persistence = FileShareQueuePersistence(queueFile(app)),
                ).also { store = it }
            }
        }

        /** True for `ACTION_SEND` and `ACTION_SEND_MULTIPLE` intents. */
        @JvmStatic
        fun isShareIntent(intent: Intent?): Boolean =
            bakenative.app.incomingshare.isShareIntent(intent)

        /**
         * Forward from `MainActivity.onCreate` to capture cold-start share intents without
         * duplicating Activity recreations or blocking the main thread on ContentResolver IPC.
         */
        @JvmStatic
        fun onActivityCreate(
            activity: Activity,
            intent: Intent?,
            savedInstanceState: Bundle?,
        ): Boolean = sharedStore(activity).onActivityCreate(
            host = AndroidActivityIntentHost(activity),
            intent = intent,
            savedInstanceState = savedInstanceState,
            resolver = AndroidShareContentResolver(activity.applicationContext),
        )

        /**
         * Forward from `MainActivity.onNewIntent` to enqueue warm shares and keep newer non-share
         * intents from being cleared when an older pending share is acknowledged.
         */
        @JvmStatic
        fun onNewIntent(activity: Activity, intent: Intent?): Boolean =
            sharedStore(activity).onNewIntent(
                host = AndroidActivityIntentHost(activity),
                intent = intent,
                resolver = AndroidShareContentResolver(activity.applicationContext),
            )

        /** Forward from `MainActivity.onSaveInstanceState` so recreation does not duplicate shares. */
        @JvmStatic
        fun onSaveInstanceState(activity: Activity, outState: Bundle) {
            store?.onSaveInstanceState(activity, outState)
        }

        /** Forward from `MainActivity.onDestroy` to detach the Activity reference. */
        @JvmStatic
        fun onActivityDestroy(activity: Activity) {
            store?.onActivityDestroy(activity)
        }

        internal fun resetForTests(context: Context? = null) {
            synchronized(storeLock) {
                store?.resetForTests()
                store = null
            }
            if (context != null) {
                runCatching { queueFile(context.applicationContext).delete() }
            }
        }
    }
}
