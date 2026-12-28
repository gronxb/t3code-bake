package bakenative.app.pdfreader

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bakenative.BakeNativeCustomView
import java.util.concurrent.Executors
import org.json.JSONObject

class PdfReaderView(context: Context) : RecyclerView(context), BakeNativeCustomView {
    private val main = Handler(Looper.getMainLooper())
    private var emit: ((String, String?) -> Unit)? = null
    private var payload: String? = null
    @Volatile private var active: PdfDocument? = null

    init {
        layoutManager = LinearLayoutManager(context)
        itemAnimator = null
        setItemViewCacheSize(0)
    }

    override fun setCustomEventEmitter(emitter: ((String, String?) -> Unit)?) {
        emit = emitter
    }

    override fun applyCustomPayload(payload: String) {
        if (this.payload == payload) return
        this.payload = payload
        if (isAttachedToWindow) start()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        start()
    }

    override fun onDetachedFromWindow() {
        stopReading()
        super.onDetachedFromWindow()
    }

    private fun stopReading() {
        val old = active
        active = null
        adapter = null
        if (old != null) worker.execute { old.close() }
    }

    private fun start() {
        stopReading()
        val raw = payload ?: return
        val request = try { PdfRequest(JSONObject(raw)) } catch (_: Exception) {
            emit?.invoke("error", null)
            return
        }
        val doc = PdfDocument(request)
        active = doc
        worker.execute {
            if (active !== doc) return@execute
            try {
                val count = doc.open(context.contentResolver)
                main.post {
                    if (active === doc) {
                        adapter = Pages(doc, request, count)
                        scrollToPosition(request.initialPage.coerceIn(0, count - 1))
                    }
                }
            } catch (error: Exception) {
                main.post {
                    if (active !== doc) return@post
                    stopReading()
                    if (error is PdfPasswordRequired)
                        emit?.invoke("passwordRequired", JSONObject().put("incorrect", request.password != null).toString())
                    else emit?.invoke("error", null)
                }
            }
        }
    }

    private class Holder(val page: PdfPage) : ViewHolder(page)

    private inner class Pages(
        val doc: PdfDocument, val request: PdfRequest, val count: Int
    ) : Adapter<Holder>() {
        override fun getItemCount() = count

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
            val page = PdfPage(parent.context) { url ->
                if (active === doc) emit?.invoke("linkPress", JSONObject().put("url", url).toString())
            }
            page.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
            return Holder(page)
        }

        override fun onViewRecycled(holder: Holder) {
            holder.page.ticket++
            holder.page.display(null)
        }

        override fun onBindViewHolder(holder: Holder, position: Int) {
            val page = holder.page
            val ticket = ++page.ticket
            page.doubleTap = request.doubleTap
            page.display(null)
            val viewport = maxOf(width, measuredWidth, 1)
            worker.execute {
                if (active !== doc || page.ticket != ticket) return@execute
                val result = try { doc.page(position, viewport) } catch (_: Exception) { null }
                main.post {
                    if (active !== doc || page.ticket != ticket) return@post
                    if (result == null) {
                        stopReading()
                        emit?.invoke("error", null)
                    } else page.display(result)
                }
            }
        }
    }

    private companion object {
        val worker = Executors.newSingleThreadExecutor()
    }
}
