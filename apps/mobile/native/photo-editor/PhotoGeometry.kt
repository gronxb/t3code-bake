// Pure geometry, validation, and local file URI containment rules for Android PhotoEditor.
package bakenative.app.photoeditor

import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.nio.file.Path
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

internal const val MAX_ROTATED_DIMENSION = 32768

internal data class PixelSize(val width: Int, val height: Int)

internal data class CropRect(val x: Int, val y: Int, val width: Int, val height: Int)

internal enum class PhotoFormat { JPEG, PNG }

internal fun validatePositiveBound(value: Long?, name: String): Int? {
    if (value == null) return null
    if (value <= 0L || value > Int.MAX_VALUE.toLong()) {
        throw IllegalArgumentException("Invalid photo $name: $value")
    }
    return value.toInt()
}

/**
 * Aspect-fits [width] x [height] within optional [maxWidth] / [maxHeight].
 * Never enlarges an image beyond its original dimensions.
 */
internal fun fitWithinBounds(
    width: Int,
    height: Int,
    maxWidth: Long?,
    maxHeight: Long?,
): PixelSize {
    if (width <= 0 || height <= 0) {
        throw IllegalArgumentException("Invalid photo dimensions: ${width}x$height")
    }
    val boundW = validatePositiveBound(maxWidth, "maxWidth")
    val boundH = validatePositiveBound(maxHeight, "maxHeight")
    val targetMaxW = if (boundW != null) minOf(width, boundW) else width
    val targetMaxH = if (boundH != null) minOf(height, boundH) else height
    if (targetMaxW == width && targetMaxH == height) {
        return PixelSize(width, height)
    }
    val scale = minOf(
        1.0,
        targetMaxW.toDouble() / width.toDouble(),
        targetMaxH.toDouble() / height.toDouble(),
    )
    if (scale >= 1.0) {
        return PixelSize(width, height)
    }
    val outW = (width.toDouble() * scale).roundToInt().coerceIn(1, targetMaxW)
    val outH = (height.toDouble() * scale).roundToInt().coerceIn(1, targetMaxH)
    return PixelSize(outW, outH)
}

/**
 * Computes aspect-fit resize dimensions for an explicit resize edit.
 * Requires at least one of [width] or [height] and never enlarges the image.
 */
internal fun resolveResize(
    currentWidth: Int,
    currentHeight: Int,
    width: Long?,
    height: Long?,
): PixelSize {
    if (width == null && height == null) {
        throw IllegalArgumentException("Photo resize requires width or height")
    }
    return fitWithinBounds(currentWidth, currentHeight, width, height)
}

/** Validates and computes a display-orientation crop rectangle strictly inside the current image. */
internal fun resolveCrop(
    currentWidth: Int,
    currentHeight: Int,
    originX: Long?,
    originY: Long?,
    width: Long?,
    height: Long?,
): CropRect {
    if (currentWidth <= 0 || currentHeight <= 0) {
        throw IllegalArgumentException("Invalid photo dimensions: ${currentWidth}x$currentHeight")
    }
    val x = originX ?: throw IllegalArgumentException("Photo crop requires originX")
    val y = originY ?: throw IllegalArgumentException("Photo crop requires originY")
    val w = width ?: throw IllegalArgumentException("Photo crop requires width")
    val h = height ?: throw IllegalArgumentException("Photo crop requires height")
    if (x < 0L || y < 0L || w <= 0L || h <= 0L) {
        throw IllegalArgumentException("Invalid photo crop bounds")
    }
    if (x > currentWidth.toLong() || y > currentHeight.toLong() ||
        w > currentWidth.toLong() - x || h > currentHeight.toLong() - y
    ) {
        throw IllegalArgumentException("Photo crop exceeds image dimensions")
    }
    return CropRect(x.toInt(), y.toInt(), w.toInt(), h.toInt())
}

/** Validates rotation degrees and normalizes into [0f, 360f). */
internal fun resolveRotationDegrees(degrees: Double?): Float {
    val raw = degrees ?: throw IllegalArgumentException("Photo rotate requires degrees")
    if (!raw.isFinite()) {
        throw IllegalArgumentException("Invalid photo rotation: $raw")
    }
    var normalized = raw % 360.0
    if (normalized < 0.0) normalized += 360.0
    if (normalized == 360.0 || normalized == -0.0) normalized = 0.0
    return normalized.toFloat()
}

/** Computes output bounding size after rotating [width] x [height] by [degrees]. */
internal fun rotatedBoundingSize(width: Int, height: Int, degrees: Float): PixelSize {
    if (width <= 0 || height <= 0) {
        throw IllegalArgumentException("Invalid photo dimensions: ${width}x$height")
    }
    val outW: Int
    val outH: Int
    when (degrees) {
        0f, 180f -> {
            outW = width
            outH = height
        }
        90f, 270f -> {
            outW = height
            outH = width
        }
        else -> {
            val radians = Math.toRadians(degrees.toDouble())
            val c = abs(cos(radians))
            val s = abs(sin(radians))
            // Subtract epsilon so near-quarter turns do not gain a 1px transparent border.
            val rawW = ceil(width.toDouble() * c + height.toDouble() * s - 1e-9)
            val rawH = ceil(height.toDouble() * c + width.toDouble() * s - 1e-9)
            if (!rawW.isFinite() || !rawH.isFinite() ||
                rawW > MAX_ROTATED_DIMENSION.toDouble() || rawH > MAX_ROTATED_DIMENSION.toDouble()
            ) {
                throw IllegalArgumentException("Rotated photo exceeds maximum dimensions")
            }
            outW = rawW.toInt().coerceAtLeast(1)
            outH = rawH.toInt().coerceAtLeast(1)
        }
    }
    if (outW > MAX_ROTATED_DIMENSION || outH > MAX_ROTATED_DIMENSION) {
        throw IllegalArgumentException("Rotated photo exceeds maximum dimensions")
    }
    return PixelSize(outW, outH)
}

internal fun resolveOutputFormat(format: String): PhotoFormat =
    when (format.trim().lowercase(Locale.ROOT)) {
        "jpeg", "jpg" -> PhotoFormat.JPEG
        "png" -> PhotoFormat.PNG
        else -> throw IllegalArgumentException("Unsupported photo format: \"$format\"")
    }

internal fun resolveJpegQuality(quality: Double): Int {
    if (!quality.isFinite() || quality < 0.0 || quality > 1.0) {
        throw IllegalArgumentException("Invalid photo quality: $quality")
    }
    return (quality * 100.0).roundToInt().coerceIn(0, 100)
}

/**
 * Parses a local `file:` URI into a [File]. Rejects non-file schemes, bare paths, remote hosts,
 * userinfo/ports, query/fragment, backslashes, NUL bytes, encoded slashes, and invalid UTF-8 escapes.
 */
internal fun resolveLocalFileUri(
    rawUri: String,
    isWindows: Boolean = File.separatorChar == '\\',
): File {
    val parsedPath = parseLocalFileUriPath(rawUri, isWindows, rejectDirectorySlash = false)
    return File(parsedPath)
}

/**
 * Resolves a local `file:` URI that must point strictly inside [cacheDir] (canonicalizing existing
 * ancestors to prevent `..` traversal or symlink escapes) and must name a file, not a directory.
 */
internal fun resolveCacheOutputFile(
    rawUri: String,
    cacheDir: File,
    isWindows: Boolean = File.separatorChar == '\\',
): File {
    val parsedPath = parseLocalFileUriPath(rawUri, isWindows, rejectDirectorySlash = true)
    val target = File(parsedPath)
    val canonicalCacheRoot = cacheDir.canonicalFile.toPath()
    val resolvedTarget = resolveCanonicalPathWithMissingTail(target.toPath())
    if (!resolvedTarget.startsWith(canonicalCacheRoot) || resolvedTarget == canonicalCacheRoot) {
        throw IllegalArgumentException("Output URI must stay inside the app cache directory")
    }
    return resolvedTarget.toFile()
}

internal fun resolveCanonicalPathWithMissingTail(path: Path): Path {
    val normalized = path.toAbsolutePath().normalize()
    val missing = ArrayList<String>()
    var cursor: Path? = normalized
    while (cursor != null && !cursor.toFile().exists()) {
        val fileName = cursor.fileName
            ?: throw IllegalArgumentException("Invalid output path")
        missing.add(fileName.toString())
        cursor = cursor.parent
    }
    val existing = cursor ?: throw IllegalArgumentException("Invalid output path")
    var canonical = existing.toFile().canonicalFile.toPath()
    for (i in missing.lastIndex downTo 0) {
        canonical = canonical.resolve(missing[i])
    }
    return canonical.normalize()
}

private fun parseLocalFileUriPath(
    rawUri: String,
    isWindows: Boolean,
    rejectDirectorySlash: Boolean,
): String {
    if (rawUri.isEmpty()) {
        throw IllegalArgumentException("Expected a local file URI")
    }
    if (rawUri.first() <= ' ' || rawUri.last() <= ' ') {
        throw IllegalArgumentException("File URI must not have leading or trailing whitespace")
    }
    if (!hasAsciiPrefix(rawUri, 0, "file:")) {
        throw IllegalArgumentException("Expected a local file URI")
    }
    for (i in 5 until rawUri.length) {
        when (rawUri[i]) {
            '#', '?' -> throw IllegalArgumentException("File URI must not contain query or fragment")
            '\\' -> throw IllegalArgumentException("File URI must not contain backslashes")
            '\u0000', '\t', '\n', '\r' -> throw IllegalArgumentException("File URI contains invalid control characters")
        }
    }
    val pathStart = locateFilePathStart(rawUri)
    val rawPath = rawUri.substring(pathStart)
    if (rawPath.isEmpty() || rawPath[0] != '/') {
        throw IllegalArgumentException("Expected an absolute local file URI")
    }
    if (rejectDirectorySlash && rawPath.endsWith('/')) {
        throw IllegalArgumentException("Output file URI must not end with '/'")
    }

    val segments = ArrayList<String>()
    var hasDrive = false
    val rawParts = rawPath.substring(1).split('/')
    for (index in rawParts.indices) {
        val part = rawParts[index]
        val dotCheck = if ('%' in part) part.replace("%2E", ".", ignoreCase = true) else part
        when {
            dotCheck == "." -> {
                if (index == rawParts.lastIndex && !rejectDirectorySlash) segments.add("")
            }
            dotCheck == ".." -> {
                val floor = if (hasDrive) 1 else 0
                if (segments.size > floor) {
                    segments.removeAt(segments.lastIndex)
                }
                if (index == rawParts.lastIndex && !rejectDirectorySlash) segments.add("")
            }
            segments.isEmpty() && isDriveSegment(part) -> {
                segments.add("${part[0]}:")
                hasDrive = true
            }
            else -> {
                val decoded = percentDecodeSegment(part)
                if (decoded == "." || decoded == "..") {
                    throw IllegalArgumentException("Invalid path segment in file URI")
                }
                segments.add(decoded)
            }
        }
    }

    if (segments.isEmpty() || (hasDrive && segments.size == 1 && rejectDirectorySlash)) {
        throw IllegalArgumentException("Expected a file path in file URI")
    }
    if (rejectDirectorySlash && segments.last().isEmpty()) {
        throw IllegalArgumentException("Output file URI must name a file")
    }

    return if (isWindows && hasDrive) {
        segments.joinToString("/")
    } else {
        segments.joinToString("/", prefix = "/")
    }
}

private fun locateFilePathStart(uri: String): Int {
    if (!uri.startsWith("/", 5)) {
        throw IllegalArgumentException("Expected file:/// and an absolute path")
    }
    if (!uri.startsWith("//", 5)) {
        return 5
    }
    val slash = uri.indexOf('/', 7)
    val host = if (slash < 0) uri.substring(7) else uri.substring(7, slash)
    if (isDriveSegment(host)) {
        if (slash < 0) throw IllegalArgumentException("Expected an absolute local file URI")
        return 6
    }
    if (host.isNotEmpty() && !equalsAsciiIgnoreCase(host, "localhost")) {
        throw IllegalArgumentException("File URI must refer to the local device")
    }
    if (slash < 0) {
        throw IllegalArgumentException("Expected file:/// and an absolute path")
    }
    return slash
}

private fun percentDecodeSegment(segment: String): String {
    if ('%' !in segment) {
        if ('\u0000' in segment) throw IllegalArgumentException("File URI cannot contain NUL")
        return segment
    }
    val rawBytes = segment.toByteArray(Charsets.UTF_8)
    val out = ByteArrayOutputStream(rawBytes.size)
    var i = 0
    while (i < rawBytes.size) {
        if (rawBytes[i] == '%'.code.toByte()) {
            val high = hexValue(rawBytes, i + 1)
            val low = hexValue(rawBytes, i + 2)
            if (high < 0 || low < 0) {
                throw IllegalArgumentException("Invalid percent-encoding in file URI")
            }
            val value = (high shl 4) or low
            when (value) {
                0 -> throw IllegalArgumentException("File URI cannot contain NUL (%00)")
                '/'.code -> throw IllegalArgumentException("File URI segment cannot contain '/' (%2F)")
                '\\'.code -> throw IllegalArgumentException("File URI segment cannot contain '\\' (%5C)")
                else -> out.write(value)
            }
            i += 3
        } else {
            out.write(rawBytes[i].toInt() and 0xFF)
            i += 1
        }
    }
    val decoder = Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
    return try {
        decoder.decode(ByteBuffer.wrap(out.toByteArray())).toString()
    } catch (_: CharacterCodingException) {
        throw IllegalArgumentException("File URI percent-encoding is not valid UTF-8")
    }
}

private fun hexValue(bytes: ByteArray, index: Int): Int {
    if (index >= bytes.size) return -1
    val b = bytes[index].toInt() and 0xFF
    return when (b) {
        in '0'.code..'9'.code -> b - '0'.code
        in 'a'.code..'f'.code -> b - 'a'.code + 10
        in 'A'.code..'F'.code -> b - 'A'.code + 10
        else -> -1
    }
}

private fun isDriveSegment(name: String): Boolean =
    name.length == 2 &&
        (name[0] in 'a'..'z' || name[0] in 'A'..'Z') &&
        (name[1] == ':' || name[1] == '|')

private fun hasAsciiPrefix(text: String, offset: Int, lowerPrefix: String): Boolean {
    if (text.length < offset + lowerPrefix.length) return false
    for (i in lowerPrefix.indices) {
        val c = text[offset + i]
        val expected = lowerPrefix[i]
        if (c != expected && !(c in 'A'..'Z' && c + 32 == expected)) return false
    }
    return true
}

private fun equalsAsciiIgnoreCase(text: String, lowerTarget: String): Boolean =
    text.length == lowerTarget.length && hasAsciiPrefix(text, 0, lowerTarget)
