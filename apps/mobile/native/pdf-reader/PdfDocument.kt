package bakenative.app.pdfreader

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RectF
import android.graphics.pdf.LoadParams
import android.graphics.pdf.PdfRenderer
import android.graphics.pdf.RenderParams
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import org.json.JSONObject

internal class PdfPasswordRequired : Exception()

internal class PdfRequest(json: JSONObject) {
    val uri = Uri.parse(json.getString("uri"))
    val password = if (json.isNull("password")) null else json.getString("password")
    val initialPage = json.optInt("initialPage", 0)
    val annotations = json.optBoolean("annotations")
    val doubleTap = json.optBoolean("doubleTapZoom")
}

internal data class PdfLink(val bounds: List<RectF>, val url: String)
internal class PageImage(val bitmap: Bitmap, val width: Int, val height: Int, val links: List<PdfLink>)

// The renderer and each page are confined to the same serial worker.
internal class PdfDocument(private val request: PdfRequest) : AutoCloseable {
    private var renderer: PdfRenderer? = null

    fun open(resolver: ContentResolver): Int {
        require(request.uri.scheme in listOf("file", "content"))
        val descriptor = requireNotNull(resolver.openFileDescriptor(request.uri, "r"))
        val pdf = try {
            if (Build.VERSION.SDK_INT >= 35) Modern.open(descriptor, request.password)
            else PdfRenderer(descriptor)
        } catch (failure: Exception) {
            descriptor.close()
            if (failure is SecurityException && Build.VERSION.SDK_INT >= 35) throw PdfPasswordRequired()
            throw failure
        }
        renderer = pdf
        return pdf.pageCount.also { require(it > 0) }
    }

    fun page(index: Int, viewport: Int): PageImage =
        checkNotNull(renderer).openPage(index).use { page ->
            val (w, h) = pagePixels(page.width, page.height, viewport)
            val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            val links = if (Build.VERSION.SDK_INT >= 35) {
                Modern.render(page, bitmap, request.annotations)
            } else {
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                emptyList()
            }
            PageImage(bitmap, page.width, page.height, links)
        }

    override fun close() {
        renderer?.close()
        renderer = null
    }

    @android.annotation.TargetApi(35)
    private object Modern {
        fun open(fd: ParcelFileDescriptor, password: String?): PdfRenderer =
            if (password == null) PdfRenderer(fd)
            else PdfRenderer(fd, LoadParams.Builder().setPassword(password).build())

        fun render(page: PdfRenderer.Page, bitmap: Bitmap, annotations: Boolean): List<PdfLink> {
            val params = RenderParams.Builder(PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            if (annotations) params.setRenderFlags(
                RenderParams.FLAG_RENDER_HIGHLIGHT_ANNOTATIONS or RenderParams.FLAG_RENDER_TEXT_ANNOTATIONS
            )
            page.render(bitmap, null, null, params.build())
            return page.linkContents.map { PdfLink(it.bounds, it.uri.toString()) }
        }
    }
}
