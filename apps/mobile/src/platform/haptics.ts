import { Haptics } from "../../native/haptics/Haptics.native";

/** A Windows PC has no motor, and the module has no part for it. As with `navigator.vibrate`, nothing happens. */
const hasHaptics = import.meta.env.BAKE_TARGET !== "windows";

export const ImpactFeedbackStyle = {
  Light: "light",
  Medium: "medium",
  Heavy: "heavy",
  Soft: "soft",
  Rigid: "rigid",
} as const;
export type ImpactFeedbackStyle = (typeof ImpactFeedbackStyle)[keyof typeof ImpactFeedbackStyle];

export const NotificationFeedbackType = {
  Success: "success",
  Warning: "warning",
  Error: "error",
} as const;
export type NotificationFeedbackType =
  (typeof NotificationFeedbackType)[keyof typeof NotificationFeedbackType];

export async function selectionAsync(): Promise<void> {
  if (hasHaptics) Haptics.selection();
}

export async function impactAsync(style: ImpactFeedbackStyle = "medium"): Promise<void> {
  if (hasHaptics) Haptics.impact(style);
}

export async function notificationAsync(type: NotificationFeedbackType = "success"): Promise<void> {
  if (hasHaptics) Haptics.notification(type);
}
