package dev.bakenative.threaddesk

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.WindowManager
import androidx.fragment.app.FragmentActivity
import bakenative.app.activityresult.ActivityResultModule
import bakenative.app.hardwareshortcuts.HardwareShortcutsModule
import bakenative.app.incomingshare.IncomingShareModule
import bakenative.app.launchershortcuts.LauncherShortcutsModule
import bakenative.app.voicecapture.VoiceCaptureModule
import com.bakenative.BakeNativeScreen
import com.bakenative.BakeNativeRootView
import com.bakenative.generated.bakeRegistryModules
import com.bakenative.generated.registerBakeViews
import java.io.File

/**
 * The whole app: a direct [BakeNativeRootView] running the React app (src/App.tsx).
 */
class MainActivity : FragmentActivity() {
    private lateinit var shortcuts: LauncherShortcutsModule
    private lateinit var rootView: BakeNativeRootView

    private var hardwareShortcuts: HardwareShortcutsModule? = null

    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        hardwareShortcuts?.dispatch(event) == true || super.dispatchKeyEvent(event)

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) hardwareShortcuts?.releaseHints()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        VoiceCaptureModule.onRequestPermissionsResult(requestCode, permissions, grantResults)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        IncomingShareModule.onActivityCreate(this, intent, savedInstanceState)
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            }
        }
        rootView = BakeNativeRootView(this).apply {
            isAppRoot = true
            syncsHostWindowChrome = true
        }
        setContentView(rootView)
        BakeNativeScreen.installStack(this, rootView)
        registerBakeViews()
        for (module in bakeRegistryModules(rootView.context)) {
            if (module is LauncherShortcutsModule) {
                shortcuts = module
                if (savedInstanceState == null) shortcuts.accept(intent)
                else shortcuts.restorePending(savedInstanceState)
            }
            if (module is HardwareShortcutsModule) hardwareShortcuts = module
            rootView.registerModule(module)
        }
        val dm = resources.displayMetrics
        val width = dm.widthPixels / dm.density
        val height = dm.heightPixels / dm.density
        val dev = devBundle()
        if (dev == null) {
            intent.removeExtra("bake_dev_server")
            rootView.loadBundleFromAssets("bakenative/app", width, height)
        } else {
            val start = SystemClock.elapsedRealtime()
            // `bake dev --once` and devices without adb reverse rely on the logcat report.
            rootView.onMetricsUpdated = {
                if (rootView.isHydrated) {
                    rootView.onMetricsUpdated = null
                    Log.i("BakeNativeDev", "shown hydrated ${SystemClock.elapsedRealtime() - start} $dev")
                }
            }
            rootView.loadBundle(dev, width, height)
        }
    }

    // This is an exported Activity. Only a debug app may load an adb-staged bundle,
    // and it must be a numbered directory under this app's private files directory.
    private fun devBundle(): File? {
        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return null
        val path = intent.getStringExtra("bake_bundle") ?: return null
        val dir = File(path)
        if (dir.parentFile != File(filesDir, "bake-dev") || dir.name.toUIntOrNull() == null) return null
        if (!File(dir, "app.hbc").isFile) return null
        val server = intent.getStringExtra("bake_dev_server")
        if (server != null && !server.matches(Regex("127[.]0[.]0[.]1:[0-9]+"))) {
            intent.removeExtra("bake_dev_server")
        }
        return dir
    }

    // The photo and file pickers answer here.
    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        ActivityResultModule.onActivityResult(requestCode, resultCode, data)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        shortcuts.savePending(outState)
        IncomingShareModule.onSaveInstanceState(this, outState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (shortcuts.accept(intent)) return
        if (IncomingShareModule.onNewIntent(this, intent)) return
        intent.dataString?.let { rootView.sendEvent("url", it) }
    }

    override fun onDestroy() {
        IncomingShareModule.onActivityDestroy(this)
        rootView.destroy()
        super.onDestroy()
    }
}
