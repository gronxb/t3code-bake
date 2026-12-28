package bakenative.app.pdfreader

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.pdf.LoadParams
import android.graphics.pdf.PdfRenderer
import android.graphics.pdf.PdfRendererPreV
import android.graphics.pdf.RenderParams
import android.os.ext.SdkExtensions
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
    private var renderer: Pages? = null

    fun open(resolver: ContentResolver): Int {
        require(request.uri.scheme in listOf("file", "content"))
        val support = PdfSupport.select(Build.VERSION.SDK_INT) {
            SdkExtensions.getExtensionVersion(Build.VERSION_CODES.S)
        }
        val fd = requireNotNull(resolver.openFileDescriptor(request.uri, "r"))
        val pages = try {
            when (support) {
                PdfSupport.BASIC -> PlatformPages(PdfRenderer(fd), false)
                PdfSupport.PLATFORM -> PlatformPages(Enhanced.open(fd, request.password), true)
                PdfSupport.EXTENSION -> ExtensionPages(fd, request.password)
            }
        } catch (failure: Exception) {
            fd.close()
            if (failure is SecurityException && support != PdfSupport.BASIC) throw PdfPasswordRequired()
            throw failure
        }
        renderer = pages
        return pages.count.also { require(it > 0) }
    }

    fun page(index: Int, viewport: Int): PageImage =
        checkNotNull(renderer).render(index, viewport, request.annotations)

    override fun close() {
        renderer?.close()
        renderer = null
    }

    private interface Pages : AutoCloseable {
        val count: Int
        fun render(index: Int, viewport: Int, annotations: Boolean): PageImage
    }

    private class PlatformPages(private val pdf: PdfRenderer, private val enhanced: Boolean) : Pages {
        override val count get() = pdf.pageCount
        override fun close() = pdf.close()
        override fun render(index: Int, viewport: Int, annotations: Boolean): PageImage =
            pdf.openPage(index).use { page ->
                raster(page.width, page.height, viewport) { bitmap, clip, matrix ->
                    if (enhanced) Enhanced.render(page, bitmap, clip, matrix, annotations)
                    else {
                        page.render(bitmap, clip, matrix, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        emptyList()
                    }
                }
            }
    }

    // The extension exposes a different renderer class. Keep its types off the basic path.
    @android.annotation.TargetApi(35)
    private class ExtensionPages(fd: ParcelFileDescriptor, password: String?) : Pages {
        private val pdf = if (password == null) PdfRendererPreV(fd)
            else PdfRendererPreV(fd, Enhanced.loadParams(password))

        override val count get() = pdf.pageCount
        override fun close() = pdf.close()
        override fun render(index: Int, viewport: Int, annotations: Boolean): PageImage =
            pdf.openPage(index).use { page ->
                raster(page.width, page.height, viewport) { bitmap, clip, matrix ->
                    page.render(bitmap, clip, matrix, Enhanced.params(annotations))
                    page.linkContents.map { PdfLink(it.bounds, it.uri.toString()) }
                }
            }
    }

    @android.annotation.TargetApi(35)
    private object Enhanced {
        fun loadParams(password: String): LoadParams = LoadParams.Builder().setPassword(password).build()

        fun open(fd: ParcelFileDescriptor, password: String?): PdfRenderer =
            if (password == null) PdfRenderer(fd) else PdfRenderer(fd, loadParams(password))

        fun params(annotations: Boolean): RenderParams {
            val builder = RenderParams.Builder(PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            if (annotations) builder.setRenderFlags(
                RenderParams.FLAG_RENDER_HIGHLIGHT_ANNOTATIONS or RenderParams.FLAG_RENDER_TEXT_ANNOTATIONS
            )
            return builder.build()
        }

        fun render(page: PdfRenderer.Page, bitmap: Bitmap, clip: Rect, matrix: Matrix,
                   annotations: Boolean): List<PdfLink> {
            page.render(bitmap, clip, matrix, params(annotations))
            return page.linkContents.map { PdfLink(it.bounds, it.uri.toString()) }
        }
    }
}

private inline fun raster(width: Int, height: Int, viewport: Int,
                          draw: (Bitmap, Rect, Matrix) -> List<PdfLink>): PageImage {
    val (w, h) = pagePixels(width, height, viewport)
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    bitmap.eraseColor(Color.WHITE)
    val matrix = Matrix().apply { setScale(w.toFloat() / width, h.toFloat() / height) }
    val links = draw(bitmap, Rect(0, 0, w, h), matrix)
    return PageImage(bitmap, width, height, links)
}
