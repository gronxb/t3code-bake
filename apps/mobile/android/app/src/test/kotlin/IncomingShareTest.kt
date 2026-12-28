package dev.bakenative.threaddesk

import android.app.Activity
import android.app.Application
import android.content.ClipData
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ProviderInfo
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import bakenative.app.incomingshare.AndroidShareContentResolver
import bakenative.app.incomingshare.ShareQueuePersistence
import bakenative.app.incomingshare.PersistedQueueState
import bakenative.app.filesystem.FileSystemModule
import bakenative.app.incomingshare.AndroidActivityIntentHost
import bakenative.app.incomingshare.FileShareQueuePersistence
import bakenative.app.incomingshare.IncomingShareModule
import bakenative.app.incomingshare.IncomingShareStore
import bakenative.app.incomingshare.PendingShareItem
import bakenative.app.incomingshare.ResolvedShareItem
import bakenative.app.incomingshare.ShareContentResolver
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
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

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 34], application = Application::class)
class IncomingShareTest {
    private lateinit var app: Application
    private lateinit var senderDir: File
    private lateinit var provider: FakeSenderProvider

    private data class ProviderEntry(
        val file: File,
        val displayName: String,
        val mimeType: String,
        var readable: Boolean = true,
    )

    private class FakeSenderProvider(
        private val entries: MutableMap<String, ProviderEntry>,
    ) : ContentProvider() {
        val queryThreads = CopyOnWriteArrayList<Thread>()
        val openThreads = CopyOnWriteArrayList<Thread>()
        val deleteAttempts = AtomicInteger(0)

        override fun onCreate(): Boolean = true

        override fun getType(uri: Uri): String? = entries[uri.lastPathSegment]?.mimeType

        override fun query(
            uri: Uri,
            projection: Array<out String>?,
            selection: String?,
            selectionArgs: Array<out String>?,
            sortOrder: String?,
        ): Cursor? {
            queryThreads.add(Thread.currentThread())
            val entry = entries[uri.lastPathSegment] ?: return null
            if (!entry.readable) throw SecurityException("Permission denied for $uri")
            val cols = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
            val cursor = MatrixCursor(cols)
            val row = cols.map { col ->
                when (col) {
                    OpenableColumns.DISPLAY_NAME -> entry.displayName
                    OpenableColumns.SIZE -> entry.file.length()
                    else -> null
                }
            }
            cursor.addRow(row)
            return cursor
        }

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            openThreads.add(Thread.currentThread())
            val entry = entries[uri.lastPathSegment] ?: throw FileNotFoundException("Missing $uri")
            if (!entry.readable) throw SecurityException("Permission denied for $uri")
            return ParcelFileDescriptor.open(entry.file, ParcelFileDescriptor.MODE_READ_ONLY)
        }

        override fun insert(uri: Uri, values: ContentValues?): Uri? = null

        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int {
            deleteAttempts.incrementAndGet()
            return 0
        }

        override fun update(
            uri: Uri,
            values: ContentValues?,
            selection: String?,
            selectionArgs: Array<out String>?,
        ): Int = 0
    }

    private val providerEntries = LinkedHashMap<String, ProviderEntry>()

    @Before
    fun setUp() {
        app = RuntimeEnvironment.getApplication()
        IncomingShareModule.resetForTests(app)
        senderDir = File(app.cacheDir, "sender-test-${UUID.randomUUID()}").apply { mkdirs() }
        providerEntries.clear()
        provider = FakeSenderProvider(providerEntries)
        val info = ProviderInfo().apply {
            authority = SENDER_AUTHORITY
            packageName = "com.example.sender"
            exported = true
        }
        provider.attachInfo(app, info)
        org.robolectric.shadows.ShadowContentResolver.registerProviderInternal(SENDER_AUTHORITY, provider)
    }

    @After
    fun tearDown() {
        IncomingShareModule.resetForTests(app)
        senderDir.deleteRecursively()
    }

    private fun registerSenderFile(
        id: String,
        displayName: String,
        mimeType: String,
        bytes: ByteArray,
        readable: Boolean = true,
    ): Pair<Uri, File> {
        val file = File(senderDir, "$id-$displayName").apply { writeBytes(bytes) }
        providerEntries[id] = ProviderEntry(
            file = file,
            displayName = displayName,
            mimeType = mimeType,
            readable = readable,
        )
        return Uri.parse("content://$SENDER_AUTHORITY/items/$id") to file
    }

    @Test
    fun manifestRegistersMainActivityForSendAndSendMultiple() {
        val pm = app.packageManager
        val sendText = Intent(Intent.ACTION_SEND).apply { type = "text/plain" }
        val sendImage = Intent(Intent.ACTION_SEND).apply { type = "image/jpeg" }
        val sendMultiple = Intent(Intent.ACTION_SEND_MULTIPLE).apply { type = "*/*" }

        assertTrue(pm.queryIntentActivities(sendText, 0).any { it.activityInfo.name == MainActivity::class.java.name })
        assertTrue(pm.queryIntentActivities(sendImage, 0).any { it.activityInfo.name == MainActivity::class.java.name })
        assertTrue(pm.queryIntentActivities(sendMultiple, 0).any { it.activityInfo.name == MainActivity::class.java.name })
    }

    @Test
    fun coldSendTextAndUrlClassifyCleanlyAndAckClearsIntent() = runBlocking {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "  https://example.org/pr/42  ")
        }
        val controller = Robolectric.buildActivity(Activity::class.java, intent).create()
        val activity = controller.get()
        try {
            assertTrue(IncomingShareModule.onActivityCreate(activity, activity.intent, null))
            val module = IncomingShareModule(activity)
            val raw = module.peek()
            assertTrue(raw.isNotEmpty())
            val batch = JSONObject(raw)
            val id = batch.getString("id")
            val payloads = batch.getJSONArray("payloads")
            assertEquals(1, payloads.length())
            val item = payloads.getJSONObject(0)
            assertEquals("url", item.getString("shareType"))
            assertEquals("https://example.org/pr/42", item.getString("value"))
            assertEquals("text/plain", item.getString("mimeType"))

            assertFalse(module.acknowledge(id))
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(Intent.ACTION_MAIN, activity.intent.action)
            assertEquals("", module.peek())
        } finally {
            IncomingShareModule.onActivityDestroy(activity)
            controller.destroy()
        }
    }

    @Test
    fun sendMultipleAndClipDataPreserveOrderQueryOffMainThreadAndStageViaFileSystem() = runBlocking {
        val (imgUri, imgFile) = registerSenderFile("1", "photo.png", "image/png", byteArrayOf(1, 2, 3, 4))
        val (vidUri, vidFile) = registerSenderFile("2", "clip.mp4", "video/mp4", byteArrayOf(5, 6, 7))
        val (audUri, audFile) = registerSenderFile("3", "memo.m4a", "audio/mp4", byteArrayOf(8, 9))
        val (docUri, docFile) = registerSenderFile("4", "spec.pdf", "application/pdf", byteArrayOf(10, 11, 12, 13, 14))

        val intent = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "*/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            putExtra(Intent.EXTRA_TEXT, "Review these assets")
            putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(imgUri, vidUri))
            // ClipData mirrors imgUri + vidUri and adds audUri + docUri in order.
            clipData = ClipData.newRawUri("shares", imgUri).apply {
                addItem(ClipData.Item(vidUri))
                addItem(ClipData.Item(audUri))
                addItem(ClipData.Item(docUri))
            }
        }

        val controller = Robolectric.buildActivity(Activity::class.java, intent).create()
        val activity = controller.get()
        val mainThread = Looper.getMainLooper().thread
        try {
            assertTrue(IncomingShareModule.onActivityCreate(activity, activity.intent, null))
            // Zero provider IPC on the main thread during onCreate.
            assertTrue(provider.queryThreads.isEmpty())
            assertTrue(provider.openThreads.isEmpty())

            val module = IncomingShareModule(activity)
            val batch = JSONObject(module.peek())
            val payloads = batch.getJSONArray("payloads")
            assertEquals(5, payloads.length())

            // Provider queries and openFile must run off the main thread.
            assertTrue(provider.queryThreads.isNotEmpty())
            assertTrue(provider.openThreads.isNotEmpty())
            assertTrue(provider.queryThreads.none { it === mainThread })
            assertTrue(provider.openThreads.none { it === mainThread })

            assertEquals("text", payloads.getJSONObject(0).getString("shareType"))
            assertEquals("Review these assets", payloads.getJSONObject(0).getString("value"))

            assertEquals("image", payloads.getJSONObject(1).getString("shareType"))
            assertEquals(imgUri.toString(), payloads.getJSONObject(1).getString("value"))
            assertEquals("image/png", payloads.getJSONObject(1).getString("mimeType"))
            assertEquals("photo.png", payloads.getJSONObject(1).getString("originalName"))
            assertEquals(4L, payloads.getJSONObject(1).getLong("contentSize"))

            assertEquals("video", payloads.getJSONObject(2).getString("shareType"))
            assertEquals("clip.mp4", payloads.getJSONObject(2).getString("originalName"))
            assertEquals(3L, payloads.getJSONObject(2).getLong("contentSize"))

            assertEquals("audio", payloads.getJSONObject(3).getString("shareType"))
            assertEquals("memo.m4a", payloads.getJSONObject(3).getString("originalName"))
            assertEquals(2L, payloads.getJSONObject(3).getLong("contentSize"))

            assertEquals("file", payloads.getJSONObject(4).getString("shareType"))
            assertEquals("application/pdf", payloads.getJSONObject(4).getString("mimeType"))
            assertEquals("spec.pdf", payloads.getJSONObject(4).getString("originalName"))
            assertEquals(5L, payloads.getJSONObject(4).getLong("contentSize"))

            // App stages bytes via FileSystem.toTempFile before ack; sender files remain untouched.
            val fs = FileSystemModule(activity)
            val staged = fs.toTempFile(imgUri.toString())
            assertTrue(staged.exists)
            assertEquals(4L, staged.size)
            assertFalse(module.acknowledge(batch.getString("id")))
            assertEquals(0, provider.deleteAttempts.get())
            assertTrue(imgFile.exists() && vidFile.exists() && audFile.exists() && docFile.exists())
        } finally {
            IncomingShareModule.onActivityDestroy(activity)
            controller.destroy()
        }
    }

    @Test
    fun warmQueueAcknowledgesExactHeadRejectsStaleAckAndPreservesNewerIntent() = runBlocking {
        val firstIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "First share")
        }
        val secondIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "Second share")
        }

        val controller = Robolectric.buildActivity(Activity::class.java, firstIntent).create()
        val activity = controller.get()
        val module = IncomingShareModule(activity)
        val pendingIds = CopyOnWriteArrayList<String>()
        val subscription = module.onPending { id -> pendingIds.add(id) }
        try {
            assertTrue(IncomingShareModule.onActivityCreate(activity, firstIntent, null))
            assertEquals(1, pendingIds.size)
            val firstId = pendingIds[0]

            // Warm share arrives before first is acknowledged.
            activity.setIntent(secondIntent)
            assertTrue(IncomingShareModule.onNewIntent(activity, secondIntent))
            assertEquals(2, pendingIds.size)
            val secondId = pendingIds[1]
            assertNotEquals(firstId, secondId)

            // Reject non-head / stale / blank acknowledgements.
            assertStaleAckRejected(module, secondId)
            assertStaleAckRejected(module, "unknown-batch")
            assertArgAckRejected(module, "   ")

            // Peek still returns head (first share).
            val firstBatch = JSONObject(module.peek())
            assertEquals(firstId, firstBatch.getString("id"))
            assertEquals("First share", firstBatch.getJSONArray("payloads").getJSONObject(0).getString("value"))

            // Acknowledging head returns true (second remains) and must NOT clear secondIntent!
            assertTrue(module.acknowledge(firstId))
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(secondIntent, activity.intent)

            // Re-acknowledging firstId now fails as stale.
            assertStaleAckRejected(module, firstId)

            // Peek now advances to second share.
            val secondBatch = JSONObject(module.peek())
            assertEquals(secondId, secondBatch.getString("id"))
            assertEquals("Second share", secondBatch.getJSONArray("payloads").getJSONObject(0).getString("value"))

            // Acknowledging second share returns false and clears activity.intent.
            assertFalse(module.acknowledge(secondId))
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(Intent.ACTION_MAIN, activity.intent.action)
            assertEquals("", module.peek())
        } finally {
            subscription.cancel()
            module.releaseResources()
            IncomingShareModule.onActivityDestroy(activity)
            controller.destroy()
        }
    }

    @Test
    fun acknowledgingOlderShareDoesNotClearNewerDeepLinkIntent() = runBlocking {
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "Pending note")
        }
        val deepLinkIntent = Intent(Intent.ACTION_VIEW, Uri.parse("threaddesk://thread/99"))
        val controller = Robolectric.buildActivity(Activity::class.java, shareIntent).create()
        val activity = controller.get()
        val module = IncomingShareModule(activity)
        try {
            assertTrue(IncomingShareModule.onActivityCreate(activity, shareIntent, null))
            activity.setIntent(deepLinkIntent)
            assertFalse(IncomingShareModule.onNewIntent(activity, deepLinkIntent))

            val batch = JSONObject(module.peek())
            assertFalse(module.acknowledge(batch.getString("id")))
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(deepLinkIntent, activity.intent)
        } finally {
            IncomingShareModule.onActivityDestroy(activity)
            controller.destroy()
        }
    }

    @Test
    fun recreationAndHistoryDoNotDuplicateWhileIntentionalReshareEnqueues() = runBlocking {
        val coldIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "Keep once")
        }
        val firstController = Robolectric.buildActivity(Activity::class.java, coldIntent).create()
        val firstActivity = firstController.get()
        assertTrue(IncomingShareModule.onActivityCreate(firstActivity, coldIntent, null))

        val savedState = Bundle()
        IncomingShareModule.onSaveInstanceState(firstActivity, savedState)
        IncomingShareModule.onActivityDestroy(firstActivity)
        firstController.destroy()

        // Recreated Activity with a cloned Intent + savedInstanceState must NOT enqueue a duplicate.
        val recreatedIntent = Intent(coldIntent)
        val recreatedController = Robolectric.buildActivity(Activity::class.java, recreatedIntent).create(savedState)
        val recreatedActivity = recreatedController.get()
        try {
            assertTrue(IncomingShareModule.onActivityCreate(recreatedActivity, recreatedIntent, savedState))
            val module = IncomingShareModule(recreatedActivity)
            val batch = JSONObject(module.peek())
            val firstId = batch.getString("id")
            assertFalse(module.acknowledge(firstId))
            assertEquals("", module.peek())

            // History relaunch with same ACTION_SEND must be ignored.
            val historyIntent = Intent(coldIntent).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
            assertFalse(IncomingShareModule.onActivityCreate(recreatedActivity, historyIntent, null))
            assertEquals("", module.peek())

            // A brand-new warm share with identical text IS accepted with a fresh batch id.
            val repeatIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, "Keep once")
            }
            recreatedActivity.setIntent(repeatIntent)
            assertTrue(IncomingShareModule.onNewIntent(recreatedActivity, repeatIntent))
            val repeatBatch = JSONObject(module.peek())
            assertNotEquals(firstId, repeatBatch.getString("id"))
            assertFalse(module.acknowledge(repeatBatch.getString("id")))
        } finally {
            IncomingShareModule.onActivityDestroy(recreatedActivity)
            recreatedController.destroy()
        }
    }

    @Test
    fun rejectsArbitraryPathsUngrantedUrisOwnFileProviderAndUnreadableContent() = runBlocking {
        // Attach the app's own private FileProvider so we can prove self-provider URIs are blocked.
        requireNotNull(app.contentResolver.acquireContentProviderClient(app.packageName + ".attachments")).close()
        val ownFolder = File(app.cacheDir, "dev.bakenative.threaddesk/t3-attachment-downloads/private").apply { mkdirs() }
        val ownFile = File(ownFolder, "secret.txt").apply { writeText("top-secret") }
        // Use the Android URI from the attachments cache-path, independent of host path separators.
        val ownProviderUri = Uri.Builder().scheme("content").authority(app.packageName + ".attachments")
            .appendPath("attachments").appendPath("private").appendPath(ownFile.name).build()
        assertTrue(AndroidShareContentResolver(app).isOwnPrivateProvider(requireNotNull(ownProviderUri.authority)))

        val (ungrantedUri, _) = registerSenderFile("u1", "no-grant.png", "image/png", byteArrayOf(1, 2))
        val (deniedUri, _) = registerSenderFile("u2", "denied.png", "image/png", byteArrayOf(3, 4), readable = false)

        val controller = Robolectric.buildActivity(Activity::class.java).create()
        val activity = controller.get()
        val module = IncomingShareModule(activity)
        try {
            // 1. file:// path in EXTRA_STREAM is rejected.
            val fileIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                putExtra(Intent.EXTRA_STREAM, Uri.fromFile(ownFile))
            }
            assertFalse(IncomingShareModule.onActivityCreate(activity, fileIntent, null))
            assertEquals("", module.peek())

            // 2. http:// URI in EXTRA_STREAM is rejected (no network).
            val httpIntent = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                putExtra(Intent.EXTRA_STREAM, Uri.parse("https://example.invalid/evil.png"))
            }
            assertFalse(IncomingShareModule.onActivityCreate(activity, httpIntent, null))
            assertEquals("", module.peek())

            // 3. content:// without FLAG_GRANT_READ_URI_PERMISSION is rejected.
            val ungrantedIntent = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                putExtra(Intent.EXTRA_STREAM, ungrantedUri)
            }
            assertFalse(IncomingShareModule.onActivityCreate(activity, ungrantedIntent, null))
            assertEquals("", module.peek())

            // 4. Own private FileProvider URI is rejected even with FLAG_GRANT_READ_URI_PERMISSION.
            val ownProviderIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                putExtra(Intent.EXTRA_STREAM, ownProviderUri)
            }
            assertFalse(IncomingShareModule.onActivityCreate(activity, ownProviderIntent, null))
            assertEquals("", module.peek())

            // 5. Granted content:// whose provider throws SecurityException on read is dropped cleanly.
            val deniedIntent = Intent(Intent.ACTION_SEND).apply {
                type = "image/png"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                putExtra(Intent.EXTRA_STREAM, deniedUri)
            }
            assertTrue(IncomingShareModule.onActivityCreate(activity, deniedIntent, null))
            assertEquals("", module.peek())

            // 6. Mixed intent keeps safe text and strips forbidden file:// URI.
            val mixedIntent = Intent(Intent.ACTION_SEND).apply {
                type = "*/*"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                putExtra(Intent.EXTRA_TEXT, "Safe note")
                putExtra(Intent.EXTRA_STREAM, Uri.fromFile(ownFile))
            }
            activity.setIntent(mixedIntent)
            assertTrue(IncomingShareModule.onNewIntent(activity, mixedIntent))
            val mixedBatch = JSONObject(module.peek())
            val payloads = mixedBatch.getJSONArray("payloads")
            assertEquals(1, payloads.length())
            assertEquals("text", payloads.getJSONObject(0).getString("shareType"))
            assertEquals("Safe note", payloads.getJSONObject(0).getString("value"))
            assertFalse(module.acknowledge(mixedBatch.getString("id")))
        } finally {
            ownFolder.deleteRecursively()
            IncomingShareModule.onActivityDestroy(activity)
            controller.destroy()
        }
    }

    @Test
    fun persistedQueueSurvivesProcessRestartPreservesOrderAndReleasesPersistableGrantOnAck() = runBlocking {
        val queueFile = File(senderDir, "persisted-queue.json")
        val taken = CopyOnWriteArrayList<String>()
        val released = CopyOnWriteArrayList<String>()
        val resolvedOffMain = AtomicBoolean(true)
        val mainThread = Looper.getMainLooper().thread

        val uri1 = Uri.parse("content://$SENDER_AUTHORITY/items/p1")
        val uri2 = Uri.parse("content://$SENDER_AUTHORITY/items/p2")

        val fakeResolver = object : ShareContentResolver {
            override fun isOwnPrivateProvider(authority: String): Boolean = false
            override fun takePersistableReadPermission(uri: Uri): Boolean {
                taken.add(uri.toString())
                return true
            }
            override fun releasePersistableReadPermission(uri: Uri) {
                released.add(uri.toString())
            }
            override fun resolveStream(item: PendingShareItem, ownPackageName: String): ResolvedShareItem {
                if (Thread.currentThread() === mainThread) resolvedOffMain.set(false)
                return ResolvedShareItem(
                    shareType = "image",
                    value = item.value,
                    mimeType = "image/jpeg",
                    originalName = item.value.substringAfterLast('/') + ".jpg",
                    contentSize = 64L,
                )
            }
        }

        val intent1 = Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            putExtra(Intent.EXTRA_STREAM, uri1)
        }
        val intent2 = Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            putExtra(Intent.EXTRA_STREAM, uri2)
        }

        // Process 1: cold share 1 + warm share 2 arrive before either is acknowledged.
        val seq = AtomicInteger(0)
        val store1 = IncomingShareStore(
            ownPackageName = app.packageName,
            persistence = FileShareQueuePersistence(queueFile),
            ioDispatcher = Dispatchers.IO,
            idGenerator = { "batch-${seq.incrementAndGet()}" },
        )
        val c1 = Robolectric.buildActivity(Activity::class.java, intent1).create()
        val a1 = c1.get()
        val savedState = Bundle()
        try {
            val host1 = AndroidActivityIntentHost(a1)
            assertTrue(store1.onActivityCreate(host1, intent1, null, fakeResolver))
            a1.setIntent(intent2)
            assertTrue(store1.onNewIntent(host1, intent2, fakeResolver))
            // Force hydration + disk flush by peeking once before process death.
            val beforeDeath = JSONObject(store1.peek(fakeResolver))
            assertEquals("batch-1", beforeDeath.getString("id"))
            store1.onSaveInstanceState(a1, savedState)
        } finally {
            store1.onActivityDestroy(a1)
            store1.resetForTests()
            c1.destroy()
        }
        assertTrue(taken.contains(uri1.toString()))
        assertTrue(taken.contains(uri2.toString()))

        // Process 2: fresh store reads persisted queue; recreated Activity carries intent2 + savedState.
        val store2 = IncomingShareStore(
            ownPackageName = app.packageName,
            persistence = FileShareQueuePersistence(queueFile),
            ioDispatcher = Dispatchers.IO,
            idGenerator = { "unexpected-${seq.incrementAndGet()}" },
        )
        val restoredIntent2 = Intent(intent2)
        val c2 = Robolectric.buildActivity(Activity::class.java, restoredIntent2).create(savedState)
        val a2 = c2.get()
        try {
            val host2 = AndroidActivityIntentHost(a2)
            assertTrue(store2.onActivityCreate(host2, restoredIntent2, savedState, fakeResolver))

            // Batch 1 must still be head; batch 2 must NOT be duplicated.
            val first = JSONObject(store2.peek(fakeResolver))
            assertEquals("batch-1", first.getString("id"))
            assertTrue(store2.acknowledge("batch-1", fakeResolver))
            assertTrue(released.contains(uri1.toString()))
            assertFalse(released.contains(uri2.toString()))
            // a2.intent belongs to batch-2, so acknowledging batch-1 must NOT clear it.
            assertEquals(restoredIntent2, a2.intent)

            val second = JSONObject(store2.peek(fakeResolver))
            assertEquals("batch-2", second.getString("id"))
            assertFalse(store2.acknowledge("batch-2", fakeResolver))
            assertTrue(released.contains(uri2.toString()))
            assertEquals(Intent.ACTION_MAIN, a2.intent.action)
            assertEquals("", store2.peek(fakeResolver))
            assertTrue(resolvedOffMain.get())
        } finally {
            store2.onActivityDestroy(a2)
            store2.resetForTests()
            c2.destroy()
        }
    }

    @Test
    fun releaseResourcesRemovesOnlyOwnListenersAndPreservesPendingQueue() = runBlocking {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "Survives reload")
        }
        val controller = Robolectric.buildActivity(Activity::class.java, intent).create()
        val activity = controller.get()
        val firstModule = IncomingShareModule(activity)
        val secondModule = IncomingShareModule(activity)
        val firstEvents = CopyOnWriteArrayList<String>()
        val secondEvents = CopyOnWriteArrayList<String>()
        firstModule.onPending { firstEvents.add(it) }
        val secondSub = secondModule.onPending { secondEvents.add(it) }
        try {
            assertTrue(IncomingShareModule.onActivityCreate(activity, intent, null))
            assertEquals(1, firstEvents.size)
            assertEquals(1, secondEvents.size)

            firstModule.releaseResources()

            val warm = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, "Second")
            }
            activity.setIntent(warm)
            assertTrue(IncomingShareModule.onNewIntent(activity, warm))
            assertEquals(1, firstEvents.size)
            assertEquals(2, secondEvents.size)

            // Both pending batches are still readable from the surviving module.
            val first = JSONObject(secondModule.peek())
            assertNotNull(first.getString("id"))
            assertTrue(secondModule.acknowledge(first.getString("id")))
            val second = JSONObject(secondModule.peek())
            assertFalse(secondModule.acknowledge(second.getString("id")))
        } finally {
            secondSub.cancel()
            secondModule.releaseResources()
            IncomingShareModule.onActivityDestroy(activity)
            controller.destroy()
        }
    }

    private suspend fun assertStaleAckRejected(module: IncomingShareModule, id: String) {
        val thrown = runCatching { module.acknowledge(id) }.exceptionOrNull()
        assertTrue("Expected BakeNativeModuleError for stale id '$id', got $thrown", thrown is BakeNativeModuleError)
        assertEquals("E_STALE", (thrown as BakeNativeModuleError).code)
    }

    private suspend fun assertArgAckRejected(module: IncomingShareModule, id: String) {
        val thrown = runCatching { module.acknowledge(id) }.exceptionOrNull()
        assertTrue("Expected BakeNativeModuleError for invalid id '$id', got $thrown", thrown is BakeNativeModuleError)
        assertEquals("E_ARGUMENT", (thrown as BakeNativeModuleError).code)
    }

    companion object {
        private const val SENDER_AUTHORITY = "com.example.sender.incoming"
    }

    @Test
    fun failedAcknowledgementKeepsHeadAndRepeatedPeeksDoNotWrite() = runBlocking {
        val disk = object : ShareQueuePersistence {
            var state = PersistedQueueState()
            var writes = 0
            var full = false
            override fun load() = state
            override fun save(state: PersistedQueueState) {
                if (full) throw java.io.IOException("disk full")
                writes++
                this.state = state
            }
        }
        val resolver = AndroidShareContentResolver(app)
        val store = IncomingShareStore(app.packageName, disk, Dispatchers.Unconfined) { "first" }
        val intent = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "draft")
        val controller = Robolectric.buildActivity(Activity::class.java, intent).create()
        try {
            assertTrue(store.onActivityCreate(AndroidActivityIntentHost(controller.get()), intent, null, resolver))
            val first = store.peek(resolver)
            assertEquals("first", JSONObject(first).getString("id"))
            disk.full = true
            assertTrue(runCatching { store.acknowledge("first", resolver) }.exceptionOrNull() is java.io.IOException)
            assertEquals(first, store.peek(resolver))
            assertEquals("first", disk.state.pending.single().id)
            assertEquals(Intent.ACTION_SEND, controller.get().intent.action)
            disk.full = false
            assertEquals(first, store.peek(resolver))
            assertEquals(1, disk.writes)
            assertFalse(store.acknowledge("first", resolver))
            assertEquals(2, disk.writes)
            assertEquals(listOf("first"), disk.state.acknowledged)
            assertTrue(disk.state.pending.isEmpty())
        } finally {
            store.resetForTests()
            controller.destroy()
        }
    }

    @Test
    fun arrivalDuringAcknowledgementSurvivesDelayedIntentClear() = runBlocking {
        val disk = object : ShareQueuePersistence {
            var state = PersistedQueueState()
            var onWrite: (() -> Unit)? = null
            override fun load() = state
            override fun save(state: PersistedQueueState) {
                onWrite?.invoke()
                this.state = state
            }
        }
        val controller = Robolectric.buildActivity(Activity::class.java).create()
        val activity = controller.get()
        val clears = mutableListOf<() -> Unit>()
        val host = AndroidActivityIntentHost(activity) { clears.add(it) }
        val resolver = AndroidShareContentResolver(app)
        var sequence = 0
        val store = IncomingShareStore(app.packageName, disk, Dispatchers.Unconfined) { (++sequence).toString() }
        fun receive(text: String) {
            val intent = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
            activity.intent = intent
            assertTrue(store.onNewIntent(host, intent, resolver))
        }
        try {
            receive("one")
            disk.onWrite = {
                disk.onWrite = null
                receive("two")
            }
            assertTrue(store.acknowledge("1", resolver))
            assertEquals("2", JSONObject(store.peek(resolver)).getString("id"))
            assertEquals("2", disk.state.pending.single().id)
            assertFalse(store.acknowledge("2", resolver))
            receive("three")
            clears.single().invoke()
            assertEquals("three", activity.intent.getStringExtra(Intent.EXTRA_TEXT))
            assertEquals("3", disk.state.pending.single().id)
        } finally {
            store.resetForTests()
            controller.destroy()
        }
    }
}
