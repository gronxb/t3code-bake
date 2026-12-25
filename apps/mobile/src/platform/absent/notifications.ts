// Notifications are not in this version: nobody can allow them, so nothing registers for them.
import { absent, DENIED, NO_SUBSCRIPTION } from "./errors";

export interface Notification {
  readonly date: number;
  readonly request: {
    readonly identifier: string;
    readonly content: {
      readonly title: string | null;
      readonly body: string | null;
      readonly data: Record<string, unknown>;
    };
    readonly trigger: unknown;
  };
}
export interface NotificationResponse {
  readonly notification: Notification;
  readonly actionIdentifier: string;
}
export interface NotificationBehavior {
  readonly shouldShowBanner: boolean;
  readonly shouldShowList: boolean;
  readonly shouldPlaySound: boolean;
  readonly shouldSetBadge: boolean;
}
export interface DevicePushToken {
  readonly type: string;
  readonly data: string;
}
export const AndroidImportance = { NONE: 2, DEFAULT: 5, HIGH: 6 } as const;
export const IosAuthorizationStatus = {
  NOT_DETERMINED: 0,
  DENIED: 1,
  AUTHORIZED: 2,
  PROVISIONAL: 3,
  EPHEMERAL: 4,
} as const;

interface Permissions {
  readonly status: string;
  readonly granted: boolean;
  readonly canAskAgain: boolean;
  readonly ios?: { readonly status: number; readonly [setting: string]: unknown };
}
export const getPermissionsAsync = async (): Promise<Permissions> => DENIED;
export const requestPermissionsAsync = async (_options?: object): Promise<Permissions> => DENIED;
export const setNotificationHandler = (
  _handler: {
    readonly handleNotification: (notification: Notification) => Promise<NotificationBehavior>;
  } | null,
): void => {};
export const addNotificationResponseReceivedListener = (
  _listener: (response: NotificationResponse) => void,
) => NO_SUBSCRIPTION;
export const addPushTokenListener = (_listener: (token: DevicePushToken) => void) =>
  NO_SUBSCRIPTION;
export const getLastNotificationResponseAsync = async (): Promise<NotificationResponse | null> =>
  null;
export const clearLastNotificationResponseAsync = async (): Promise<void> => {};
export const dismissAllNotificationsAsync = async (): Promise<void> => {};
export const setNotificationChannelAsync = async (_id: string, _channel: object): Promise<null> =>
  null;
export const getNotificationChannelAsync = async (
  _id: string,
): Promise<{ readonly importance: number } | null> => null;
export const getDevicePushTokenAsync: () => Promise<DevicePushToken> = absent("Notifications");
