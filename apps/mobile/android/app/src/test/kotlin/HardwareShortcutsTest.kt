package bakenative.app.hardwareshortcuts

import android.view.KeyEvent
import android.view.KeyEvent.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class HardwareShortcutsTest {
    private val module = HardwareShortcutsModule()
    private val calls = mutableListOf<String>()
    private val ctrlShift = META_CTRL_ON or META_SHIFT_ON
    private fun key(code: Int, meta: Int = META_CTRL_ON, repeat: Int = 0, action: Int = ACTION_DOWN) =
        module.dispatch(KeyEvent(0, 0, action, code, repeat, meta))

    @Test fun onlyEnabledCommandsConsumeKeyDown() {
        module.setCommands(listOf("copyThreadReference", "cycleHost", "thread.jump.9"))
        assertFalse(key(KEYCODE_C, ctrlShift))
        val subscription = module.onCommand { calls.add(it) }
        assertFalse(key(KEYCODE_C))
        assertFalse(key(KEYCODE_C, ctrlShift or META_ALT_ON))
        assertFalse(key(KEYCODE_H, ctrlShift, 1))
        assertFalse(key(KEYCODE_1))
        assertFalse(key(KEYCODE_9, ctrlShift))
        assertFalse(key(KEYCODE_9, action = ACTION_UP))
        assertTrue(key(KEYCODE_9))
        assertTrue(key(KEYCODE_C, ctrlShift))
        assertTrue(key(KEYCODE_H, ctrlShift))
        subscription.cancel()
        assertFalse(key(KEYCODE_H, ctrlShift))
        assertEquals(listOf("thread.jump.9", "copyThreadReference", "cycleHost"), calls)
    }

    @Test fun holdSurvivesDigitUntilFocusLossOrModifierRelease() {
        module.setCommands(listOf("thread.jump.1"))
        module.onCommand { calls.add(it) }
        assertFalse(key(KEYCODE_CTRL_LEFT, 0))
        assertFalse(key(KEYCODE_CTRL_LEFT, repeat = 1))
        assertTrue(key(KEYCODE_1))
        assertFalse(key(KEYCODE_1, action = ACTION_UP))
        module.releaseHints()
        module.releaseHints()
        assertFalse(key(KEYCODE_CTRL_RIGHT))
        assertFalse(key(KEYCODE_CTRL_RIGHT, 0, action = ACTION_UP))
        assertEquals(listOf("threadJumpHold", "thread.jump.1", "threadJumpRelease",
            "threadJumpHold", "threadJumpRelease"), calls)
    }
}
