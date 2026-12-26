package bakenative.app.highlights

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Highlights.kt around the C lexer, which a JVM test cannot load. */
class HighlightsTest {
    @Test fun givesTheLexerUtf8AndReadsItsRecordsUnsigned() {
        var source: ByteArray? = null
        val m = HighlightsModule { bytes, language ->
            source = bytes
            intArrayOf(1, language, 2, -1)
        }
        assertEquals(listOf(1L, 7L, 2L, 4294967295L), m.tokenize("é\n", 7))
        assertArrayEquals(byteArrayOf(0xc3.toByte(), 0xa9.toByte(), 10), source)
    }

    @Test fun isNullWhenTheLexerCannotRunOrThereIsNoSuchLanguage() {
        assertNull(HighlightsModule { _, _ -> null }.tokenize("a", 1))
        val never = HighlightsModule { _, _ -> error("the lexer takes one byte") }
        assertNull(never.tokenize("a", 256))
        assertNull(never.tokenize("a", -1))
    }
}
