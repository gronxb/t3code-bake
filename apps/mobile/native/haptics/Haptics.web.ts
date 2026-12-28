// Haptics on the web: navigator.vibrate where the browser has it (Android browsers), else nothing.
// Spec: Haptics.native.ts.
import { registerWebModule } from "@bake-native/core";
import type { Haptics } from "./Haptics.native";

const vibrate = (pattern: number | number[]) => {
  try {
    globalThis.navigator?.vibrate?.(pattern);
  } catch {}
};

const IMPACT = { light: 10, medium: 20, heavy: 35, soft: 15, rigid: 25 } as const;
const NOTIFICATION = {
  success: [20, 60, 20],
  warning: [30, 80, 30],
  error: [40, 60, 40, 60, 40],
} as const;

const web: Haptics = {
  impact(style = "medium") {
    vibrate(IMPACT[style] ?? IMPACT.medium);
  },
  notification(type = "success") {
    vibrate([...(NOTIFICATION[type] ?? NOTIFICATION.success)]);
  },
  selection() {
    vibrate(5);
  },
};

registerWebModule("Haptics", web);
