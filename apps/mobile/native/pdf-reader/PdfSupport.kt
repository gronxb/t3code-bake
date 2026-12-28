package bakenative.app.pdfreader

internal enum class PdfSupport {
    BASIC, EXTENSION, PLATFORM;

    companion object {
        fun select(api: Int, sExtension: () -> Int): PdfSupport =
            when {
                api >= 35 -> PLATFORM
                api >= 31 && sExtension() >= 13 -> EXTENSION
                else -> BASIC
            }
    }
}
