package bakenative.app.launchershortcuts

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.os.Handler
import android.os.Looper
import com.bakenative.generated.LauncherItem
import com.bakenative.generated.LauncherShortcutsSpec
import com.bakenative.modules.BakeNativeSubscription
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class LauncherShortcutsModule(context: Context) : LauncherShortcutsSpec() {
    private val app = context.applicationContext
    private val action = app.packageName + ".OPEN_SHORTCUT"
    private val main = Handler(Looper.getMainLooper())
    private val writes = Mutex()
    private var pending: String? = null
    private var listener: ((String) -> Unit)? = null

    override suspend fun publish(items: List<LauncherItem>) = writes.withLock {
        withContext(Dispatchers.IO) {
            val manager = checkNotNull(app.getSystemService(ShortcutManager::class.java))
            val component = checkNotNull(app.packageManager.getLaunchIntentForPackage(app.packageName)?.component)
            val icon = app.applicationInfo.icon
            val shortcuts = items.take(manager.maxShortcutCountPerActivity).mapIndexed { rank, item ->
                require(destination.matches(item.href))
                val launch = Intent(action).setComponent(component).putExtra(HREF, item.href)
                ShortcutInfo.Builder(app, item.id)
                    .setActivity(component)
                    .setRank(rank)
                    .setShortLabel(item.title)
                    .apply { if (icon != 0) setIcon(Icon.createWithResource(app, icon)) }
                    .setIntent(launch)
                    .build()
            }
            check(manager.setDynamicShortcuts(shortcuts)) { "Launcher updates are rate limited" }
        }
    }

    // MainActivity owns this instance. A newer tap supersedes a launch still waiting for JS.
    fun accept(intent: Intent): Boolean {
        if (intent.action != action) return false
        val href = intent.getStringExtra(HREF)
        intent.removeExtra(HREF)
        if (href != null && destination.matches(href)) {
            pending = href
            deliver()
        }
        return true
    }

    private fun deliver() {
        val send = listener ?: return
        val href = pending ?: return
        pending = null
        send(href)
    }

    override fun onAction(emit: (String) -> Unit): BakeNativeSubscription {
        main.post {
            listener = emit
            deliver()
        }
        return BakeNativeSubscription { main.post { if (listener === emit) listener = null } }
    }

    override fun releaseResources() {
        main.post { listener = null }
    }

    private companion object {
        const val HREF = "shortcut_href"
        val destination = Regex("/new|/threads/[^/?#]+/[^/?#]+")
    }
}
