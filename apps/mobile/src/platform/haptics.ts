import { Haptics } from "../../native/haptics/Haptics.native";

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
  Haptics.selection();
}

export async function impactAsync(style: ImpactFeedbackStyle = "medium"): Promise<void> {
  Haptics.impact(style);
}

export async function notificationAsync(
  type: NotificationFeedbackType = "success",
): Promise<void> {
  Haptics.notification(type);
}
