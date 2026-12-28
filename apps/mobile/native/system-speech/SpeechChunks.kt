package bakenative.app.systemspeech

import kotlin.math.min

internal data class SpeechChunk(
    val text: String,
    val startOffset: Int,
)

/**
 * Splits `text` into chunks no longer than `maxLength` UTF-16 code units, preferring sentence
 * endings and whitespace while never splitting a UTF-16 surrogate pair. Each chunk records its
 * exact `startOffset` in `text` so `onRangeStart` offsets map back to the original string.
 */
internal fun chunkSpeechText(text: String, maxLength: Int): List<SpeechChunk> {
    if (text.isEmpty()) return emptyList()
    val limit = maxLength.coerceAtLeast(1)
    if (text.length <= limit) return listOf(SpeechChunk(text, 0))

    val chunks = mutableListOf<SpeechChunk>()
    var cursor = 0
    while (cursor < text.length) {
        val hardEnd = min(cursor + limit, text.length)
        var end = hardEnd
        if (end < text.length) {
            val minSplit = cursor + (limit / 2)
            var sentenceSplit = -1
            var whitespaceSplit = -1
            var i = hardEnd
            while (i > minSplit) {
                val ch = text[i - 1]
                if (ch == '\n' || ch == '.' || ch == '!' || ch == '?' || ch == '\u3002' || ch == '\uFF01' || ch == '\uFF1F') {
                    sentenceSplit = i
                    break
                }
                if (whitespaceSplit < 0 && ch.isWhitespace()) {
                    whitespaceSplit = i
                }
                i--
            }
            end = when {
                sentenceSplit > cursor -> sentenceSplit
                whitespaceSplit > cursor -> whitespaceSplit
                else -> hardEnd
            }
            if (end < text.length && end > cursor + 1 &&
                Character.isHighSurrogate(text[end - 1]) &&
                Character.isLowSurrogate(text[end])
            ) {
                end--
            }
        }
        chunks.add(SpeechChunk(text.substring(cursor, end), cursor))
        cursor = end
    }
    return chunks
}
