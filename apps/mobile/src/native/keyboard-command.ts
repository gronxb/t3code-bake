import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts/keybindings";
import type { HardwareKeyboardCommand } from "../features/keyboard/hardwareKeyboardCommands";

type Key = Partial<
  Pick<
    KeyboardEvent,
    | "key"
    | "code"
    | "ctrlKey"
    | "metaKey"
    | "altKey"
    | "shiftKey"
    | "repeat"
    | "isComposing"
    | "keyCode"
    | "defaultPrevented"
  >
>;

const primary = new Map<string, HardwareKeyboardCommand>([
  ["k", "commandPalette"],
  ["n", "newTask"],
  ["f", "focusSearch"],
  ["[", "back"],
  ["\\", "toggleSidebar"],
]);
const shifted = new Map<string, HardwareKeyboardCommand>([
  ["f", "files"],
  ["t", "terminal"],
  ["r", "review"],
  ["c", "copyThreadReference"],
  ["h", "cycleHost"],
]);
const palette = new Map<string, HardwareKeyboardCommand>([
  ["ArrowDown", "paletteNext"],
  ["ArrowUp", "palettePrevious"],
  ["Escape", "paletteDismiss"],
]);

export function isCompositionKey(event: Key) {
  return event.isComposing || event.keyCode === 229;
}

export function jumpDigit(event: Key) {
  if (/^[1-9]$/.test(event.key ?? "")) return event.key;
  return /^Digit[1-9]$/.test(event.code ?? "") ? event.code?.slice(5) : undefined;
}

export function keyboardCommand(
  event: Key,
  enabled: readonly HardwareKeyboardCommand[],
  host?: "macos" | "windows",
) {
  if (
    isCompositionKey(event) ||
    event.defaultPrevented ||
    event.altKey ||
    (event.ctrlKey && event.metaKey)
  )
    return;
  let command: HardwareKeyboardCommand | undefined;
  if (event.ctrlKey || event.metaKey) {
    if (
      event.repeat ||
      (host === "macos" && !event.metaKey) ||
      (host === "windows" && !event.ctrlKey)
    )
      return;
    const key =
      !/^[a-z]$/i.test(event.key ?? "") && event.code && /^Key[A-Z]$/.test(event.code)
        ? event.code.slice(3).toLowerCase()
        : (event.key?.toLowerCase() ?? "");
    command = event.shiftKey ? shifted.get(key) : primary.get(key);
    if (!event.shiftKey && !command) {
      const digit = jumpDigit(event);
      if (digit) command = THREAD_JUMP_KEYBINDING_COMMANDS[Number(digit) - 1];
    }
  } else if (!event.shiftKey) {
    command = palette.get(event.key ?? "");
  }
  return command && enabled.includes(command) ? command : undefined;
}
