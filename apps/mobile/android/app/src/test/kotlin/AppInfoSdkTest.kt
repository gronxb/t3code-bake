@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.appinfo

import android.os.Build
import com.bakenative.modules.invoke
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class AppInfoSdkTest {
    @Test fun exposesTheSdkSeparatelyFromTheRelease() {
        val module = AppInfoModule(RuntimeEnvironment.getApplication())
        assertEquals(Build.VERSION.SDK_INT.toDouble(), module.invoke("androidApiLevel"))
        assertEquals(Build.VERSION.RELEASE, module.invoke("osVersion"))
    }
}
