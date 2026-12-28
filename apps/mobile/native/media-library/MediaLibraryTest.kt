package bakenative.app.medialibrary

import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class MediaLibraryTest {
    private class Row : PendingMedia {
        var closed = false
        var discarded = false
        var published = false
        var publishable = true
        val bytes = object : ByteArrayOutputStream() {
            override fun close() {
                super.close()
                closed = true
            }
        }
        override fun output() = bytes
        override fun publish(): Boolean {
            check(closed)
            published = true
            return publishable
        }
        override fun discard() { discarded = true }
    }

    @Test fun publishesOnlyAfterTheLastByteAndClose() = runBlocking {
        val row = Row()
        val data = ByteArray(131073) { it.toByte() }
        assertTrue(exportMedia(data.inputStream()) { row })
        assertArrayEquals(data, row.bytes.toByteArray())
        assertTrue(row.published)
        assertFalse(row.discarded)
    }

    @Test fun dropsOnlyTheNewRowOnEmptyOrUnpublishedCopies() = runBlocking {
        for (size in listOf(0, 4)) {
            val row = Row().apply { publishable = false }
            val result = runCatching { exportMedia(ByteArray(size).inputStream()) { row } }
            assertTrue(result.exceptionOrNull() is IOException)
            assertEquals(size > 0, row.published)
            assertTrue(row.discarded)
            assertTrue(row.closed)
        }
    }

    @Test fun partialReadCannotPublish() = runBlocking {
        val row = Row()
        val broken = object : java.io.InputStream() {
            var first = true
            override fun read(): Int {
                if (!first) throw IOException("removed")
                first = false
                return 123
            }
        }
        val result = runCatching { exportMedia(broken) { row } }
        assertEquals("removed", result.exceptionOrNull()?.message)
        assertEquals(1, row.bytes.size())
        assertTrue(row.discarded)
        assertFalse(row.published)
    }

    @Test fun choosesOnlySupportedMediaAndRejectsPaths() {
        assertFalse(isVideo("image/jpeg", "photo.jpg"))
        assertTrue(isVideo("video/mp4", "clip.mp4"))
        for (name in listOf("", "..", "a/b", "a\\b", "\u0000")) {
            assertTrue(runCatching { isVideo("image/jpeg", name) }.isFailure)
        }
        assertTrue(runCatching { isVideo("text/html", "x.jpg") }.isFailure)
    }
}
