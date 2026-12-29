package bakenative.app.devicemotion

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import com.bakenative.generated.DeviceMotionSpec
import com.bakenative.generated.MotionSample
import com.bakenative.modules.BakeNativeSubscription
import java.util.concurrent.atomic.AtomicBoolean

class DeviceMotionModule(context: Context) : DeviceMotionSpec() {
    private val app = context.applicationContext

    override fun onSample(emit: (MotionSample) -> Unit): BakeNativeSubscription {
        val manager = app.getSystemService(SensorManager::class.java)
            ?: return BakeNativeSubscription {}
        val sensor = manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            ?: return BakeNativeSubscription {}
        val active = AtomicBoolean(true)
        val listener = object : SensorEventListener {
            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

            override fun onSensorChanged(event: SensorEvent) {
                if (!active.get()) return
                val gravity = SensorManager.GRAVITY_EARTH.toDouble()
                val values = event.values
                emit(MotionSample(
                    values[0] / gravity,
                    values[1] / gravity,
                    values[2] / gravity,
                    event.timestamp / 1_000_000.0,
                ))
            }
        }
        if (!manager.registerListener(listener, sensor, 50_000)) {
            active.set(false)
            return BakeNativeSubscription {}
        }
        return BakeNativeSubscription {
            if (active.getAndSet(false)) manager.unregisterListener(listener)
        }
    }
}
