// Highlights on Android: the C lexer behind android/jni.c, which scripts/build-highlights.mts
// compiles to libthreaddesk_highlights.so. Spec: Highlights.native.ts next to this file.
package bakenative.app.highlights

import com.bakenative.generated.HighlightsSpec

/** The functions of libthreaddesk_highlights.so. Its memory is global: one call at a time. */
internal object HighlightsLibrary {
    init {
        System.loadLibrary("threaddesk_highlights")
    }

    @Synchronized
    external fun tokenize(source: ByteArray, language: Int): IntArray?
}

/** `native.Highlights`. `lexer` replaces the C library in tests. */
class HighlightsModule(
    private val lexer: (ByteArray, Int) -> IntArray? = HighlightsLibrary::tokenize,
) : HighlightsSpec() {
    override fun tokenize(code: String, language: Long): List<Long>? {
        if (language !in 0..255) return null
        // The records are unsigned; Kotlin's Int is not.
        return lexer(code.toByteArray(Charsets.UTF_8), language.toInt())?.map { it.toLong() and 0xffffffffL }
    }
}
