package bakenative.app.launchershortcuts

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.bakenative.generated.LauncherItem
import com.bakenative.generated.LauncherShortcutsSpec
import com.bakenative.modules.BakeNativeSubscription
import java.util.concurrent.atomic.AtomicReference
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
    private class Listener(val send: (String) -> Unit)
    private val listener = AtomicReference<Listener?>()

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
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) {
            return intent.action == action
        }
        if (intent.action != action) {
            if (intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE ||
                intent.data != null
            ) pending = null
            return false
        }
        val href = intent.getStringExtra(HREF)
        intent.removeExtra(HREF)
        if (href != null && destination.matches(href)) {
            pending = href
            deliver()
        }
        return true
    }

    fun savePending(state: Bundle) {
        state.putString(PENDING, pending)
    }

    fun restorePending(state: Bundle) {
        pending = state.getString(PENDING)?.takeIf(destination::matches)
    }

    private fun deliver() {
        val send = listener.get()?.send ?: return
        val href = pending ?: return
        pending = null
        send(href)
    }

    override fun onAction(emit: (String) -> Unit): BakeNativeSubscription {
        // Cancellation can precede the main queue task that drains a cold tap.
        val current = Listener(emit)
        listener.set(current)
        main.post { if (listener.get() === current) deliver() }
        return BakeNativeSubscription { listener.compareAndSet(current, null) }
    }

    override fun releaseResources() {
        listener.set(null)
    }

    private companion object {
        const val PENDING = "b3code.pendingShortcut"
        const val HREF = "shortcut_href"
        val destination = Regex("/new|/threads/[^/?#]+/[^/?#]+")
    }
}
