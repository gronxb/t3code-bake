package com.bakenative.debug

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.view.ViewGroup

/** Installed by the host, never by an embedded BakeNativeRootView. */
internal class PerfMonitor(
    private val enabled: () -> Boolean,
    private val onResume: (Activity) -> Unit = {},
    private val onPause: (Activity) -> Unit = {},
) : Application.ActivityLifecycleCallbacks {
    // History survives catalog → example → catalog. Each resumed window starts a new frame clock.
    private var history = PerfHistory()
    private val panels = mutableMapOf<Activity, PerfOverlay?>()

    fun sync() {
        if (!enabled()) {
            history = PerfHistory()
        }
        for (activity in panels.keys.toList()) update(activity)
    }

    private fun update(activity: Activity) {
        val current = panels[activity]
        if (enabled()) {
            if (current != null) return
            val parent = activity.window.decorView as ViewGroup
            val panel = PerfOverlay(activity, history)
            parent.addView(panel, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            panels[activity] = panel
        } else {
            remove(activity)
            panels[activity] = null
        }
    }

    private fun remove(activity: Activity) {
        val panel = panels.remove(activity) ?: return
        (panel.parent as? ViewGroup)?.removeView(panel)
    }

    override fun onActivityResumed(activity: Activity) {
        update(activity)
        onResume(activity)
    }
    override fun onActivityPaused(activity: Activity) {
        onPause(activity)
        remove(activity)
    }
    override fun onActivityDestroyed(activity: Activity) {
        remove(activity)
    }
    override fun onActivityCreated(activity: Activity, state: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
}
