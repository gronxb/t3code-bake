// FIFO queue, lifecycle deduplication, deferred restart reconciliation, and coroutine-serialized
// peek/acknowledge coordination for Android incoming shares.
package bakenative.app.incomingshare

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.WeakHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal class IncomingShareStore(
    private val ownPackageName: String,
    private val persistence: ShareQueuePersistence,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val idGenerator: () -> String = { UUID.randomUUID().toString() },
) {
    private data class ActivityShareState(val currentBatchId: String, val currentFingerprint: String)

    private data class DeferredRestoredIntent(
        val batchId: String,
        val fingerprint: String,
        val items: List<PendingShareItem>,
        val host: ActivityIntentHost,
        val intentRef: WeakReference<Intent>,
    )

    private data class PendingListener(
        val owner: Any,
        val emit: (String) -> Unit,
    )

    private val stateLock = Any()
    private val operationMutex = Mutex()
    private val backgroundJob = SupervisorJob()
    private val backgroundScope = CoroutineScope(backgroundJob + ioDispatcher)

    private var saved: PersistedQueueState? = null
    private var hydrated = false
    private val queue = ArrayDeque<PendingShareBatch>()
    private val acknowledgedIds = LinkedHashSet<String>()
    private val seenIntents = WeakHashMap<Intent, String>()
    private val batchIntents = HashMap<String, WeakReference<Intent>>()
    private val batchHosts = HashMap<String, ActivityIntentHost>()
    private val activityStates = WeakHashMap<Any, ActivityShareState>()
    private val deferredRestored = ArrayList<DeferredRestoredIntent>()
    private val listeners = CopyOnWriteArrayList<PendingListener>()

    fun onActivityCreate(
        host: ActivityIntentHost,
        intent: Intent?,
        savedInstanceState: Bundle?,
        resolver: ShareContentResolver,
    ): Boolean {
        if (intent == null || !isShareIntent(intent) || isLaunchedFromHistory(intent)) {
            synchronized(stateLock) {
                activityStates.remove(host.activityKey)
            }
            return false
        }

        val items = extractPermittedItems(intent, resolver)
        if (items.isEmpty()) {
            synchronized(stateLock) {
                activityStates.remove(host.activityKey)
            }
            return false
        }

        val fingerprint = computeIntentFingerprint(intent, items)
        val restoredBatchId = savedInstanceState?.getString(STATE_HANDLED_BATCH_ID)?.takeIf { it.isNotBlank() }
        val restoredFingerprint = savedInstanceState?.getString(STATE_HANDLED_FINGERPRINT)

        var newBatchId: String? = null
        var clearStaleRestored = false
        synchronized(stateLock) {
            val alreadySeenId = seenIntents[intent]
            if (alreadySeenId != null) {
                attachActivityLocked(host, alreadySeenId, fingerprint, intent)
                return true
            }

            if (restoredBatchId != null && restoredFingerprint == fingerprint) {
                seenIntents[intent] = restoredBatchId
                attachActivityLocked(host, restoredBatchId, fingerprint, intent)
                if (hydrated) {
                    val existing = queue.any { it.id == restoredBatchId }
                    if (!existing && restoredBatchId !in acknowledgedIds) {
                        val batch = PendingShareBatch(
                            id = restoredBatchId,
                            intentFingerprint = fingerprint,
                            items = items,
                        )
                        queue.addLast(batch)
                        newBatchId = restoredBatchId
                    } else if (!existing) {
                        clearStaleRestored = true
                    }
                } else {
                    // Reconcile off main thread once persisted queue.json is loaded.
                    deferredRestored.add(
                        DeferredRestoredIntent(
                            batchId = restoredBatchId,
                            fingerprint = fingerprint,
                            items = items,
                            host = host,
                            intentRef = WeakReference(intent),
                        ),
                    )
                }
            } else {
                val id = idGenerator()
                val batch = PendingShareBatch(
                    id = id,
                    intentFingerprint = fingerprint,
                    items = items,
                )
                queue.addLast(batch)
                seenIntents[intent] = id
                attachActivityLocked(host, id, fingerprint, intent)
                newBatchId = id
            }
        }

        if (clearStaleRestored && restoredBatchId != null) {
            host.clearIntentIfMatching(intent) {
                isCurrentActivityBatch(host.activityKey, restoredBatchId)
            }
        }
        scheduleBackgroundSync(resolver)
        newBatchId?.let(::emitPending)
        return true
    }

    fun onNewIntent(
        host: ActivityIntentHost,
        intent: Intent?,
        resolver: ShareContentResolver,
    ): Boolean {
        if (intent == null || !isShareIntent(intent)) {
            // A newer non-share intent now owns activity.intent; do not clear it when older shares ack.
            synchronized(stateLock) {
                activityStates.remove(host.activityKey)
            }
            return false
        }
        if (isLaunchedFromHistory(intent)) {
            return true
        }

        val items = extractPermittedItems(intent, resolver)
        if (items.isEmpty()) {
            synchronized(stateLock) {
                activityStates.remove(host.activityKey)
            }
            return true
        }

        val fingerprint = computeIntentFingerprint(intent, items)
        var newBatchId: String? = null
        synchronized(stateLock) {
            val alreadySeenId = seenIntents[intent]
            if (alreadySeenId != null) {
                attachActivityLocked(host, alreadySeenId, fingerprint, intent)
                return true
            }
            val id = idGenerator()
            val batch = PendingShareBatch(
                id = id,
                intentFingerprint = fingerprint,
                items = items,
            )
            queue.addLast(batch)
            seenIntents[intent] = id
            attachActivityLocked(host, id, fingerprint, intent)
            newBatchId = id
        }

        scheduleBackgroundSync(resolver)
        newBatchId?.let(::emitPending)
        return true
    }

    fun onSaveInstanceState(activityKey: Any, outState: Bundle) {
        synchronized(stateLock) {
            val state = activityStates[activityKey] ?: return
            val batchId = state.currentBatchId
            val fingerprint = state.currentFingerprint
            outState.putString(STATE_HANDLED_BATCH_ID, batchId)
            outState.putString(STATE_HANDLED_FINGERPRINT, fingerprint)
        }
    }

    fun onActivityDestroy(activityKey: Any) {
        synchronized(stateLock) {
            activityStates.remove(activityKey)
        }
    }

    fun addPendingListener(owner: Any, emit: (String) -> Unit): BakeNativeSubscription {
        val entry = PendingListener(owner = owner, emit = emit)
        listeners.add(entry)
        return BakeNativeSubscription { listeners.remove(entry) }
    }

    fun removeListenersForOwner(owner: Any) {
        listeners.removeIf { it.owner === owner }
    }

    suspend fun peek(resolver: ShareContentResolver): String = withContext(ioDispatcher) {
        operationMutex.withLock {
            ensureHydratedAndSyncLocked(resolver)
            var result = ""
            while (true) {
                val head = synchronized(stateLock) { queue.firstOrNull() } ?: break
                val resolved = resolveBatchItems(head, resolver)
                if (resolved.isNotEmpty()) {
                    result = serializeBatchJson(head.id, resolved)
                    break
                }
                // Drop expired/unreadable head so the queue never wedges on a dead content:// grant.
                val dropped = removeExactHeadLocked(head.id)
                if (dropped != null) {
                    releaseUnusedPersistableGrants(dropped, resolver)
                    clearAcknowledgedActivityIntent(dropped)
                }
            }
            result
        }
    }

    suspend fun acknowledge(id: String, resolver: ShareContentResolver): Boolean {
        if (id.isBlank()) {
            throw BakeNativeModuleError("E_ARGUMENT", "IncomingShare.acknowledge: id must not be blank")
        }
        val outcome = withContext(ioDispatcher) {
            operationMutex.withLock {
                ensureHydratedAndSyncLocked(resolver)
                val removed = removeExactHeadLocked(id)
                    ?: throw BakeNativeModuleError(
                        "E_STALE",
                        "IncomingShare.acknowledge: batch \"$id\" is not the current pending head",
                    )
                val hasMore = synchronized(stateLock) { queue.isNotEmpty() }
                releaseUnusedPersistableGrants(removed, resolver)
                AckOutcome(removed = removed, hasMore = hasMore)
            }
        }
        clearAcknowledgedActivityIntent(outcome.removed)
        return outcome.hasMore
    }

    private data class AckOutcome(
        val removed: RemovedBatch,
        val hasMore: Boolean,
    )

    private data class RemovedBatch(
        val batch: PendingShareBatch,
        val intent: Intent?,
        val host: ActivityIntentHost?,
    )

    private fun extractPermittedItems(
        intent: Intent,
        resolver: ShareContentResolver,
    ): List<PendingShareItem> {
        val intentHasGrant = hasReadGrantFlag(intent)
        return extractShareItems(intent) { uri ->
            intentHasGrant && isAllowedContentUri(uri, ownPackageName, resolver::isOwnPrivateProvider)
        }
    }

    private fun attachActivityLocked(
        host: ActivityIntentHost,
        batchId: String,
        fingerprint: String,
        intent: Intent,
    ) {
        activityStates[host.activityKey] = ActivityShareState(batchId, fingerprint)
        if (batchId !in acknowledgedIds) {
            batchIntents[batchId] = WeakReference(intent)
            batchHosts[batchId] = host
        }
    }

    private fun emitPending(batchId: String) {
        for (listener in listeners) {
            runCatching { listener.emit(batchId) }
        }
    }

    private fun scheduleBackgroundSync(resolver: ShareContentResolver) {
        backgroundScope.launch {
            runCatching {
                operationMutex.withLock {
                    ensureHydratedAndSyncLocked(resolver)
                }
            }
        }
    }

    private fun ensureHydratedAndSyncLocked(resolver: ShareContentResolver) {
        if (!backgroundJob.isActive) return
        val newlyHydrated = !hydrated
        val staleRestoredToClear = ArrayList<DeferredRestoredIntent>()
        if (newlyHydrated) {
            val persisted = persistence.load()
            saved = persisted
            synchronized(stateLock) {
                for (ackId in persisted.acknowledged) {
                    recordAcknowledgedLocked(ackId)
                }
                val liveBatches = ArrayList(queue)
                val liveIds = liveBatches.mapTo(HashSet()) { it.id }
                queue.clear()
                for (batch in persisted.pending) {
                    if (batch.id !in acknowledgedIds && batch.id !in liveIds) {
                        queue.addLast(batch)
                    }
                }
                for (batch in liveBatches) {
                    if (batch.id !in acknowledgedIds) {
                        queue.addLast(batch)
                    }
                }
                // Reconcile any savedInstanceState-restored cold intent captured before hydration.
                for (restored in deferredRestored.asReversed()) {
                    val liveIntent = restored.intentRef.get()
                    val existing = queue.any { it.id == restored.batchId }
                    when {
                        existing -> {
                            if (liveIntent != null) batchIntents[restored.batchId] = WeakReference(liveIntent)
                            batchHosts[restored.batchId] = restored.host
                        }
                        restored.batchId in acknowledgedIds -> {
                            // Already acknowledged before process restart: clear stale activity intent after unlocking.
                            staleRestoredToClear.add(restored)
                        }
                        else -> {
                            val batch = PendingShareBatch(
                                id = restored.batchId,
                                intentFingerprint = restored.fingerprint,
                                items = restored.items,
                            )
                            queue.addFirst(batch)
                            if (liveIntent != null) batchIntents[restored.batchId] = WeakReference(liveIntent)
                            batchHosts[restored.batchId] = restored.host
                        }
                    }
                }
                deferredRestored.clear()
                hydrated = true
            }
        }

        for (restored in staleRestoredToClear) {
            restored.host.clearIntentIfMatching(restored.intentRef.get()) {
                isCurrentActivityBatch(restored.host.activityKey, restored.batchId)
            }
        }

        // Opportunistically persist URI permissions for batches flagged FLAG_GRANT_PERSISTABLE_URI_PERMISSION.
        val snapshot = synchronized(stateLock) { ArrayList(queue) }
        for (batch in snapshot) {
            val candidates = batch.items.filter {
                it.kind == IncomingShareItemKind.URI && it.persistable && it.value !in batch.persistableUris
            }
            if (candidates.isEmpty()) continue
            val granted = LinkedHashSet(batch.persistableUris)
            for (item in candidates) {
                val uri = runCatching { Uri.parse(item.value) }.getOrNull() ?: continue
                if (resolver.takePersistableReadPermission(uri)) {
                    granted.add(item.value)
                }
            }
            if (granted.size != batch.persistableUris.size) {
                synchronized(stateLock) {
                    val idx = queue.indexOfFirst { it.id == batch.id }
                    if (idx >= 0) {
                        queue[idx] = queue[idx].copy(persistableUris = granted)
                    }
                }
            }
        }

        persistCurrentStateLocked()
    }

    private fun resolveBatchItems(
        batch: PendingShareBatch,
        resolver: ShareContentResolver,
    ): List<ResolvedShareItem> {
        val resolved = ArrayList<ResolvedShareItem>(batch.items.size)
        for (item in batch.items) {
            when (item.kind) {
                IncomingShareItemKind.TEXT -> resolved.add(
                    ResolvedShareItem(
                        shareType = "text",
                        value = item.value,
                        mimeType = item.intentMimeType,
                    ),
                )
                IncomingShareItemKind.URL -> resolved.add(
                    ResolvedShareItem(
                        shareType = "url",
                        value = item.value,
                        mimeType = item.intentMimeType,
                    ),
                )
                IncomingShareItemKind.URI -> {
                    resolver.resolveStream(item, ownPackageName)?.let { resolved.add(it) }
                }
            }
        }
        return resolved
    }

    // Only the operation mutex holder can remove a head. Activity callbacks may append
    // while the write is in flight, so never replace the live queue with this snapshot.
    private fun removeExactHeadLocked(id: String): RemovedBatch? {
        val next = synchronized(stateLock) {
            if (queue.firstOrNull()?.id != id) return null
            PersistedQueueState(queue.drop(1), (acknowledgedIds.toList() + id).takeLast(MAX_ACKNOWLEDGED_IDS))
        }
        persistence.save(next)
        saved = next
        return synchronized(stateLock) {
            val head = queue.removeFirst()
            recordAcknowledgedLocked(id)
            RemovedBatch(head, batchIntents.remove(id)?.get(), batchHosts.remove(id))
        }
    }

    private fun recordAcknowledgedLocked(id: String) {
        acknowledgedIds.remove(id)
        acknowledgedIds.add(id)
        while (acknowledgedIds.size > MAX_ACKNOWLEDGED_IDS) {
            val oldest = acknowledgedIds.first()
            acknowledgedIds.remove(oldest)
        }
    }

    private fun persistCurrentStateLocked() {
        if (!backgroundJob.isActive) return
        val state = synchronized(stateLock) {
            PersistedQueueState(
                pending = ArrayList(queue),
                acknowledged = ArrayList(acknowledgedIds),
            )
        }
        if (state == saved) return
        persistence.save(state)
        saved = state
    }

    private fun releaseUnusedPersistableGrants(removed: RemovedBatch, resolver: ShareContentResolver) {
        if (removed.batch.persistableUris.isEmpty()) return
        val stillReferenced = synchronized(stateLock) {
            queue.flatMapTo(HashSet()) { it.persistableUris }
        }
        for (uriString in removed.batch.persistableUris) {
            if (uriString in stillReferenced) continue
            runCatching { Uri.parse(uriString) }.getOrNull()?.let { uri ->
                resolver.releasePersistableReadPermission(uri)
            }
        }
    }

    private fun isCurrentActivityBatch(activityKey: Any, batchId: String): Boolean =
        synchronized(stateLock) { activityStates[activityKey]?.currentBatchId == batchId }

    private fun clearAcknowledgedActivityIntent(removed: RemovedBatch) {
        val host = removed.host ?: return
        if (isCurrentActivityBatch(host.activityKey, removed.batch.id)) {
            host.clearIntentIfMatching(removed.intent) {
                isCurrentActivityBatch(host.activityKey, removed.batch.id)
            }
        }
    }

    internal fun resetForTests() {
        backgroundJob.cancel()
        synchronized(stateLock) {
            hydrated = false
            queue.clear()
            acknowledgedIds.clear()
            seenIntents.clear()
            batchIntents.clear()
            batchHosts.clear()
            activityStates.clear()
            deferredRestored.clear()
            listeners.clear()
        }
    }

    companion object {
        internal const val STATE_HANDLED_BATCH_ID = "bakenative.incoming_share.handled_batch_id"
        internal const val STATE_HANDLED_FINGERPRINT = "bakenative.incoming_share.handled_fingerprint"
        private const val MAX_ACKNOWLEDGED_IDS = 64
    }
}
