package bakenative.app.devicemotion

import android.hardware.Sensor
import android.hardware.SensorManager
import com.bakenative.generated.MotionSample
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSensor
import org.robolectric.shadows.ShadowSensorManager

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class DeviceMotionTest {
    private val app = RuntimeEnvironment.getApplication()
    private val module = DeviceMotionModule(app)
    private val sensors = shadowOf(checkNotNull(app.getSystemService(SensorManager::class.java)))

    @Test fun noAccelerometerLeavesManualControlsAvailable() {
        module.onSample { fail("No sensor") }.cancel()
        assertTrue(sensors.listeners.isEmpty())
    }

    @Test fun reportsGravityAndMonotonicMillisecondsOnlyWhileSubscribed() {
        val sensor = ShadowSensor.newInstance(Sensor.TYPE_ACCELEROMETER)
        sensors.addSensor(sensor)
        val seen = mutableListOf<MotionSample>()
        val subscription = module.onSample { seen.add(it) }
        val listener = sensors.listeners.single()
        assertTrue(sensors.hasListener(listener, sensor))
        val event = ShadowSensorManager.createSensorEvent(3, Sensor.TYPE_ACCELEROMETER)
        event.values[0] = SensorManager.GRAVITY_EARTH
        event.values[2] = -2 * SensorManager.GRAVITY_EARTH
        event.timestamp = 2_300_500_000L
        listener.onSensorChanged(event)
        subscription.cancel()
        assertFalse(sensors.hasListener(listener))
        listener.onSensorChanged(event)
        assertEquals(listOf(MotionSample(1.0, 0.0, -2.0, 2300.5)), seen)
    }
}
