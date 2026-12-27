@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.systemcolors

import com.bakenative.modules.invoke
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** SystemColors.kt's member as JS calls it (`invoke`), without a runtime or a device. */
class SystemColorsTest {
    private val module = SystemColorsModule(null) { name ->
        when (name) {
            "system_accent1_600" -> 0xff123456.toInt()
            "system_neutral2_0" -> -1
            else -> null
        }
    }

    @Test fun coloursComeInTheOrderOfTheNamesWithoutAlpha() {
        assertEquals(listOf(0xffffffL, 0x123456L), module.invoke("read", listOf("neutral2_0", "accent1_600")))
    }

    @Test fun oneMissingColourGivesNone() {
        assertNull(module.invoke("read", listOf("accent1_600", "surface_light")))
    }
}
