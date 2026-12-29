package bakenative.app.hardwareshortcuts

import android.view.KeyEvent
import android.view.KeyEvent.*
import com.bakenative.generated.HardwareShortcutsSpec
import com.bakenative.modules.BakeNativeSubscription

class HardwareShortcutsModule : HardwareShortcutsSpec() {
    private var enabled = emptySet<String>()
    private var listener: ((String) -> Unit)? = null
    private var held = false

    override fun setCommands(commands: List<String>) {
        enabled = commands.toSet()
        if ("thread.jump.1" !in enabled) releaseHints()
    }

    override fun onCommand(emit: (String) -> Unit): BakeNativeSubscription {
        releaseHints()
        listener = emit
        return BakeNativeSubscription {
            if (listener === emit) releaseResources()
        }
    }

    override fun releaseResources() {
        held = false
        listener = null
        enabled = emptySet()
    }

    fun releaseHints() {
        if (!held) return
        held = false
        listener?.invoke("threadJumpRelease")
    }

    fun dispatch(event: KeyEvent): Boolean {
        val send = listener ?: return false
        val code = event.keyCode
        val down = event.action == ACTION_DOWN
        val ctrl = code == KEYCODE_CTRL_LEFT || code == KEYCODE_CTRL_RIGHT
        val digit = code in KEYCODE_1..KEYCODE_9
        val alone = (event.isCtrlPressed || ctrl) && !event.isShiftPressed &&
            !event.isAltPressed && !event.isMetaPressed
        if (down && ctrl && alone) {
            if (!held && "thread.jump.1" in enabled) {
                held = true
                send("threadJumpHold")
            }
        } else if (ctrl || (down && !(alone && digit))) {
            releaseHints()
        }
        if (!down || event.repeatCount != 0 || !event.isCtrlPressed || event.isAltPressed) return false
        val command = when {
            event.isShiftPressed && code == KEYCODE_C -> "copyThreadReference"
            event.isShiftPressed && code == KEYCODE_H -> "cycleHost"
            !event.isShiftPressed && digit -> "thread.jump.${code - KEYCODE_1 + 1}"
            else -> return false
        }
        if (command !in enabled) return false
        send(command)
        return true
    }
}
