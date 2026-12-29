package bakenative.app.launchershortcuts

import android.content.Intent
import android.content.pm.ShortcutManager
import android.os.Looper
import com.bakenative.generated.LauncherItem
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class LauncherShortcutsTest {
    private val app = RuntimeEnvironment.getApplication()
    private val module = LauncherShortcutsModule(app)
    private fun tap(href: String) = Intent(app.packageName + ".OPEN_SHORTCUT").putExtra("shortcut_href", href)

    @Test fun launchAndLaterTapsAreConsumedOnce() {
        val seen = mutableListOf<String>()
        val launch = tap("/new")
        assertTrue(module.accept(launch))
        val subscription = module.onAction { seen.add(it) }
        shadowOf(Looper.getMainLooper()).idle()
        module.accept(launch)
        module.accept(tap("/threads/a/b"))
        assertFalse(module.accept(Intent(Intent.ACTION_VIEW).putExtra("shortcut_href", "/new")))
        module.accept(tap("/settings"))
        subscription.cancel()
        shadowOf(Looper.getMainLooper()).idle()
        module.accept(tap("/new"))
        module.accept(tap("/threads/e%2Fa/x%23y"))
        module.onAction { seen.add(it) }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("/new", "/threads/a/b", "/threads/e%2Fa/x%23y"), seen)
    }

    @Test fun publishedShortcutsTargetTheAppAndReplaceStaleThreads() = runBlocking {
        val manager = checkNotNull(app.getSystemService(ShortcutManager::class.java))
        val newTask = LauncherItem("new-task", "New task", "/new")
        val recent = LauncherItem("thread:/threads/a/b", "Recent", "/threads/a/b")
        module.publish(listOf(newTask, recent))
        val items = manager.dynamicShortcuts.sortedBy { it.rank }
        assertEquals(listOf("New task", "Recent"), items.map { it.shortLabel.toString() })
        val launch = checkNotNull(items.last().intent)
        assertEquals(app.packageName, launch.component?.packageName)
        assertEquals("/threads/a/b", launch.getStringExtra("shortcut_href"))
        module.publish(listOf(newTask))
        assertEquals("new-task", manager.dynamicShortcuts.single().id)
    }
}
