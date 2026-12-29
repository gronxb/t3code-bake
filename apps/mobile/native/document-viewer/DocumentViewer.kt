package bakenative.app.documentviewer

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import bakenative.app.activityresult.ActivityResultModule
import com.bakenative.generated.DocumentViewerSpec
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.net.URI
import java.util.concurrent.atomic.AtomicBoolean

class DocumentViewerModule(private val context: Context) : DocumentViewerSpec() {
    private val results = ActivityResultModule(context)
    private val showing = AtomicBoolean()

    override suspend fun openFile(uri: String, mimeType: String) = handoff(uri, mimeType, null)

    override suspend fun shareFile(uri: String, mimeType: String, title: String) = handoff(uri, mimeType, title)

    private suspend fun handoff(uri: String, mimeType: String, title: String?) {
        if (!showing.compareAndSet(false, true)) {
            throw BakeNativeModuleError("E_BUSY", "A document viewer is already open.")
        }
        try {
            val file = File(URI(uri)).canonicalFile
            if (!file.isFile) throw BakeNativeModuleError("E_ARGUMENT", "The file is no longer available.")
            // The camera uses a different root on this same provider (attachment_paths.xml).
            val content = FileProvider.getUriForFile(context, context.packageName + ".attachments", file)
            if (content.pathSegments.firstOrNull() != "attachments") {
                throw BakeNativeModuleError("E_ARGUMENT", "Only staged attachments can be opened or shared.")
            }
            val intent = if (title == null) Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(content, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } else {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = mimeType
                    putExtra(Intent.EXTRA_STREAM, content)
                    clipData = ClipData.newRawUri(file.name, content)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                Intent.createChooser(send, title.ifBlank { null })
            }
            results.launchForResult(intent, if (title == null) "document viewer" else "share sheet")
        } finally {
            showing.set(false)
        }
    }
}
