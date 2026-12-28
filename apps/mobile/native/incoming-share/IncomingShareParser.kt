// Pure parsing, classification, URI screening, fingerprinting, and JSON serialization for
// Android incoming shares. Zero ContentResolver or filesystem I/O so it runs safely on any thread.
package bakenative.app.incomingshare

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.webkit.MimeTypeMap
import java.net.URI
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

internal enum class IncomingShareItemKind(val wire: String) {
    TEXT("text"),
    URL("url"),
    URI("uri"),
    ;

    companion object {
        fun fromWire(value: String): IncomingShareItemKind? =
            entries.firstOrNull { it.wire == value }
    }
}

internal data class PendingShareItem(
    val kind: IncomingShareItemKind,
    val value: String,
    val intentMimeType: String? = null,
    val persistable: Boolean = false,
)

internal data class ResolvedShareItem(
    val shareType: String,
    val value: String,
    val mimeType: String? = null,
    val originalName: String? = null,
    val contentSize: Long? = null,
)

internal data class PendingShareBatch(
    val id: String,
    val intentFingerprint: String,
    val items: List<PendingShareItem>,
    val persistableUris: Set<String> = emptySet(),
)

internal data class PersistedQueueState(
    val pending: List<PendingShareBatch> = emptyList(),
    val acknowledged: List<String> = emptyList(),
)

internal const val MAX_SAFE_JS_INTEGER = 9_007_199_254_740_991L
private const val QUEUE_SCHEMA_VERSION = 1

private val EXTENSION_MIME_FALLBACKS = mapOf(
    "jpg" to "image/jpeg",
    "jpeg" to "image/jpeg",
    "png" to "image/png",
    "gif" to "image/gif",
    "webp" to "image/webp",
    "heic" to "image/heic",
    "heif" to "image/heif",
    "bmp" to "image/bmp",
    "svg" to "image/svg+xml",
    "mp4" to "video/mp4",
    "m4v" to "video/mp4",
    "mov" to "video/quicktime",
    "webm" to "video/webm",
    "mkv" to "video/x-matroska",
    "3gp" to "video/3gpp",
    "mp3" to "audio/mpeg",
    "m4a" to "audio/mp4",
    "aac" to "audio/aac",
    "wav" to "audio/wav",
    "ogg" to "audio/ogg",
    "opus" to "audio/opus",
    "flac" to "audio/flac",
    "pdf" to "application/pdf",
    "txt" to "text/plain",
    "md" to "text/markdown",
    "csv" to "text/csv",
    "json" to "application/json",
    "xml" to "application/xml",
    "zip" to "application/zip",
    "gz" to "application/gzip",
    "tar" to "application/x-tar",
)

internal fun isShareIntent(intent: Intent?): Boolean {
    val action = intent?.action ?: return false
    return action == Intent.ACTION_SEND || action == Intent.ACTION_SEND_MULTIPLE
}

internal fun isLaunchedFromHistory(intent: Intent): Boolean =
    (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0

internal fun hasReadGrantFlag(intent: Intent): Boolean =
    (intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0

internal fun hasPersistableReadGrantFlag(intent: Intent): Boolean =
    hasReadGrantFlag(intent) && (intent.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0

internal fun isAllowedContentUri(
    uri: Uri,
    ownPackageName: String,
    isOwnPrivateProvider: (String) -> Boolean,
): Boolean {
    if (!uri.scheme.equals("content", ignoreCase = true)) return false
    val authority = uri.authority?.trim()?.takeIf { it.isNotEmpty() } ?: return false
    if (authority.equals("$ownPackageName.attachments", ignoreCase = true)) return false
    if (isOwnPrivateProvider(authority)) return false
    return true
}

internal fun classifyTextShareType(trimmedText: String): String {
    if (trimmedText.isEmpty() || trimmedText.any { it.isWhitespace() }) return "text"
    return try {
        val parsed = URI(trimmedText)
        val scheme = parsed.scheme?.lowercase()
        if ((scheme == "http" || scheme == "https") && !parsed.host.isNullOrBlank()) {
            "url"
        } else {
            "text"
        }
    } catch (_: Exception) {
        "text"
    }
}

internal fun normalizeConcreteMime(raw: String?): String? {
    val cleaned = raw?.substringBefore(';')?.trim()?.lowercase().orEmpty()
    if (cleaned.isEmpty() || !cleaned.contains('/') || cleaned.contains('*')) return null
    val parts = cleaned.split('/')
    if (parts.size != 2 || parts[0].isBlank() || parts[1].isBlank()) return null
    return cleaned
}

internal fun mimeFromFileName(fileName: String): String? {
    val ext = fileName.substringAfterLast('.', missingDelimiterValue = "")
        .trim()
        .lowercase()
    if (ext.isEmpty()) return null
    val platform = runCatching {
        MimeTypeMap.getSingleton()?.getMimeTypeFromExtension(ext)
    }.getOrNull()?.let(::normalizeConcreteMime)
    return platform ?: EXTENSION_MIME_FALLBACKS[ext]
}

internal fun classifyStreamShareType(concreteMime: String?, rawIntentMime: String?): String {
    if (concreteMime != null) {
        return when {
            concreteMime.startsWith("image/") -> "image"
            concreteMime.startsWith("video/") -> "video"
            concreteMime.startsWith("audio/") -> "audio"
            else -> "file"
        }
    }
    val intentPrefix = rawIntentMime?.substringBefore(';')?.trim()?.lowercase().orEmpty()
    return when {
        intentPrefix.startsWith("image/") -> "image"
        intentPrefix.startsWith("video/") -> "video"
        intentPrefix.startsWith("audio/") -> "audio"
        else -> "file"
    }
}

internal fun sanitizeFileName(raw: String?): String? {
    if (raw == null) return null
    val stripped = raw
        .substringAfterLast('/')
        .substringAfterLast('\\')
        .filterNot { it.code <= 0x1F || it.code == 0x7F }
        .trim()
    if (stripped.isEmpty() || stripped == "." || stripped == "..") return null
    return stripped
}

internal fun extractShareItems(
    intent: Intent,
    isUriPermitted: (Uri) -> Boolean,
): List<PendingShareItem> {
    if (!isShareIntent(intent) || isLaunchedFromHistory(intent)) return emptyList()
    val rawIntentType = intent.type?.trim()?.takeIf { it.isNotEmpty() }
    val textMime = rawIntentType?.let(::normalizeConcreteMime)?.takeIf { it.startsWith("text/") }
        ?: "text/plain"
    val persistable = hasPersistableReadGrantFlag(intent)
    val items = ArrayList<PendingShareItem>()
    val seenTexts = HashSet<String>()
    val seenUris = HashSet<String>()

    fun addText(raw: CharSequence?) {
        val trimmed = raw?.toString()?.trim().orEmpty()
        if (trimmed.isEmpty() || !seenTexts.add(trimmed)) return
        val kind = if (classifyTextShareType(trimmed) == "url") {
            IncomingShareItemKind.URL
        } else {
            IncomingShareItemKind.TEXT
        }
        items.add(PendingShareItem(kind = kind, value = trimmed, intentMimeType = textMime))
    }

    fun addUri(uri: Uri?) {
        if (uri == null) return
        val uriString = uri.toString().trim()
        if (uriString.isEmpty() || !seenUris.add(uriString)) return
        if (!isUriPermitted(uri)) return
        items.add(
            PendingShareItem(
                kind = IncomingShareItemKind.URI,
                value = uriString,
                intentMimeType = rawIntentType,
                persistable = persistable,
            ),
        )
    }

    for (text in readExtraTexts(intent)) {
        addText(text)
    }
    for (uri in readExtraStreams(intent)) {
        addUri(uri)
    }
    val clip = intent.clipData
    if (clip != null) {
        for (i in 0 until clip.itemCount) {
            val clipItem = clip.getItemAt(i) ?: continue
            // Read direct fields only; never call coerceToText() which blocks on ContentResolver.
            addText(clipItem.text)
            addUri(clipItem.uri)
        }
    }
    return items
}

private fun readExtraTexts(intent: Intent): List<CharSequence> {
    val result = ArrayList<CharSequence>()
    if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
        val list = runCatching { intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT) }.getOrNull()
        if (list != null) {
            for (item in list) {
                if (item != null) result.add(item)
            }
            if (result.isNotEmpty()) return result
        }
    }
    runCatching { intent.getCharSequenceExtra(Intent.EXTRA_TEXT) }.getOrNull()?.let { result.add(it) }
    return result
}

private fun readExtraStreams(intent: Intent): List<Uri> {
    val result = ArrayList<Uri>()
    if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
        val list = readParcelableUriList(intent, Intent.EXTRA_STREAM)
        if (!list.isNullOrEmpty()) {
            list.filterIsInstanceTo<Uri, ArrayList<Uri>>(result)
            return result
        }
    }
    readParcelableUri(intent, Intent.EXTRA_STREAM)?.let { result.add(it) }
    return result
}

private fun readParcelableUri(intent: Intent, name: String): Uri? = runCatching {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableExtra(name, Uri::class.java)
    } else {
        @Suppress("DEPRECATION")
        intent.getParcelableExtra<Uri>(name)
    }
}.getOrNull()

private fun readParcelableUriList(intent: Intent, name: String): ArrayList<Uri>? = runCatching {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableArrayListExtra(name, Uri::class.java)
    } else {
        @Suppress("DEPRECATION")
        intent.getParcelableArrayListExtra<Uri>(name)
    }
}.getOrNull()

internal fun computeIntentFingerprint(intent: Intent, items: List<PendingShareItem>): String {
    val digest = MessageDigest.getInstance("SHA-256")
    fun updateField(value: String) {
        val bytes = value.toByteArray(Charsets.UTF_8)
        digest.update(bytes)
        digest.update(0)
    }
    updateField(intent.action.orEmpty())
    updateField(intent.type.orEmpty())
    for (item in items) {
        updateField(item.kind.wire)
        updateField(item.value)
        updateField(item.intentMimeType.orEmpty())
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}

internal fun serializeBatchJson(id: String, payloads: List<ResolvedShareItem>): String {
    val array = JSONArray()
    for (item in payloads) {
        val obj = JSONObject()
        obj.put("shareType", item.shareType)
        obj.put("value", item.value)
        item.mimeType?.takeIf { it.isNotBlank() }?.let { obj.put("mimeType", it) }
        item.originalName?.takeIf { it.isNotBlank() }?.let { obj.put("originalName", it) }
        item.contentSize?.takeIf { it in 0L..MAX_SAFE_JS_INTEGER }?.let { obj.put("contentSize", it) }
        array.put(obj)
    }
    return JSONObject()
        .put("id", id)
        .put("payloads", array)
        .toString()
}

internal fun serializeQueueState(state: PersistedQueueState): String {
    val pendingArray = JSONArray()
    for (batch in state.pending) {
        val itemsArray = JSONArray()
        for (item in batch.items) {
            val itemObj = JSONObject()
                .put("kind", item.kind.wire)
                .put("value", item.value)
                .put("persistable", item.persistable)
            item.intentMimeType?.let { itemObj.put("intentMimeType", it) }
            itemsArray.put(itemObj)
        }
        val persistableArray = JSONArray()
        for (uri in batch.persistableUris) {
            persistableArray.put(uri)
        }
        pendingArray.put(
            JSONObject()
                .put("id", batch.id)
                .put("intentFingerprint", batch.intentFingerprint)
                .put("items", itemsArray)
                .put("persistableUris", persistableArray),
        )
    }
    val ackArray = JSONArray()
    for (ackId in state.acknowledged) {
        ackArray.put(ackId)
    }
    return JSONObject()
        .put("version", QUEUE_SCHEMA_VERSION)
        .put("pending", pendingArray)
        .put("acknowledged", ackArray)
        .toString()
}

internal fun deserializeQueueState(raw: String): PersistedQueueState {
    if (raw.isBlank()) return PersistedQueueState()
    return try {
        val root = JSONObject(raw)
        if (root.optInt("version", -1) != QUEUE_SCHEMA_VERSION) return PersistedQueueState()
        val pending = ArrayList<PendingShareBatch>()
        val pendingArray = root.optJSONArray("pending")
        if (pendingArray != null) {
            for (i in 0 until pendingArray.length()) {
                val obj = pendingArray.optJSONObject(i) ?: continue
                val id = obj.optString("id").trim()
                if (id.isEmpty()) continue
                val fingerprint = obj.optString("intentFingerprint")
                val itemsArray = obj.optJSONArray("items") ?: continue
                val items = ArrayList<PendingShareItem>()
                for (j in 0 until itemsArray.length()) {
                    val itemObj = itemsArray.optJSONObject(j) ?: continue
                    val kind = IncomingShareItemKind.fromWire(itemObj.optString("kind")) ?: continue
                    val value = itemObj.optString("value")
                    if (value.isEmpty()) continue
                    val intentMimeType = if (itemObj.has("intentMimeType") && !itemObj.isNull("intentMimeType")) {
                        itemObj.optString("intentMimeType").takeIf { it.isNotBlank() }
                    } else {
                        null
                    }
                    items.add(
                        PendingShareItem(
                            kind = kind,
                            value = value,
                            intentMimeType = intentMimeType,
                            persistable = itemObj.optBoolean("persistable", false),
                        ),
                    )
                }
                if (items.isEmpty()) continue
                val persistableUris = LinkedHashSet<String>()
                val persistableArray = obj.optJSONArray("persistableUris")
                if (persistableArray != null) {
                    for (j in 0 until persistableArray.length()) {
                        val u = persistableArray.optString(j)
                        if (u.isNotEmpty()) persistableUris.add(u)
                    }
                }
                pending.add(
                    PendingShareBatch(
                        id = id,
                        intentFingerprint = fingerprint,
                        items = items,
                        persistableUris = persistableUris,
                    ),
                )
            }
        }
        val acknowledged = ArrayList<String>()
        val ackArray = root.optJSONArray("acknowledged")
        if (ackArray != null) {
            for (i in 0 until ackArray.length()) {
                val ackId = ackArray.optString(i).trim()
                if (ackId.isNotEmpty()) acknowledged.add(ackId)
            }
        }
        PersistedQueueState(pending = pending, acknowledged = acknowledged)
    } catch (_: Exception) {
        PersistedQueueState()
    }
}
