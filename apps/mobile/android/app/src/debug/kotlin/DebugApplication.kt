package com.bakenative.debug

import android.app.Activity
import android.app.AlertDialog
import android.app.Application
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager

/** The debug manifest installs this only in the standalone app. */
class DebugApplication : Application() {
    private var enabled = false
    private var menu: ShakeMenu? = null
    private val monitor = PerfMonitor({ enabled }, ::startListening, ::stopListening)

    override fun onCreate() {
        super.onCreate()
        registerActivityLifecycleCallbacks(monitor)
    }

    private fun stopListening(activity: Activity) {
        if (menu?.activity !== activity) return
        menu?.stop()
        menu = null
    }

    private fun startListening(activity: Activity) {
        menu?.stop()
        menu = ShakeMenu(activity, { enabled }) {
            enabled = !enabled
            monitor.sync()
        }.apply { start() }
    }
}

private class ShakeMenu(
    val activity: Activity,
    private val isEnabled: () -> Boolean,
    private val toggle: () -> Unit,
) : SensorEventListener {
    private val detector = ShakeDetector()
    private val sensors = activity.getSystemService(SensorManager::class.java)
    private var dialog: AlertDialog? = null

    fun start() {
        val accelerometer = sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
        sensors.registerListener(this, accelerometer, SensorManager.SENSOR_DELAY_GAME)
    }

    fun stop() {
        sensors?.unregisterListener(this)
        dialog?.dismiss()
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    override fun onSensorChanged(event: SensorEvent) {
        if (dialog?.isShowing == true || activity.isFinishing || activity.isDestroyed) return
        val (x, y, z) = event.values
        if (!detector.sample(event.timestamp / 1_000_000L, x * x + y * y + z * z)) return
        val title = if (isEnabled()) "Hide Perf monitor" else "Show Perf monitor"
        dialog = AlertDialog.Builder(activity)
            .setTitle("BakeNative Developer Menu")
            .setItems(arrayOf(title)) { _, _ -> toggle() }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }
}
