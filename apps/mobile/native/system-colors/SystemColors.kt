// SystemColors on Android: the framework's `system_*` colour resources. Spec: SystemColors.native.ts
// next to this file.
package bakenative.app.systemcolors

import android.content.Context
import com.bakenative.generated.SystemColorsSpec

/** `native.SystemColors`. `lookup`: the colour of a resource, null when there is none (tests pass their own). */
class SystemColorsModule(
    context: Context?,
    lookup: ((String) -> Int?)? = null,
) : SystemColorsSpec() {
    private val lookup: (String) -> Int? =
        lookup ?: requireNotNull(context) { "SystemColorsModule needs a context or a lookup" }.let { view ->
            { name ->
                val id = view.resources.getIdentifier(name, "color", "android")
                if (id == 0) null else view.getColor(id)
            }
        }

    override fun read(names: List<String>): List<Long>? =
        names.map { (lookup("system_$it") ?: return null).toLong() and 0xffffffL }
}
