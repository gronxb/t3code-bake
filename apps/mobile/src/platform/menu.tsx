import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "@bake-native/react";
import type { NativeSyntheticEvent } from "./react-native-gaps";

/** One line of a menu, with the names upstream's menus use. */
export interface MenuAction {
  readonly id?: string;
  title: string;
  titleColor?: string;
  subtitle?: string;
  attributes?: {
    destructive?: boolean;
    disabled?: boolean;
    hidden?: boolean;
    keepsMenuPresented?: boolean;
  };
  state?: "off" | "on" | "mixed";
  image?: string;
  imageColor?: string;
  subactions?: Array<MenuAction>;
  displayInline?: boolean;
  preferredElementSize?: "small" | "medium" | "large";
}
export type NativeActionEvent = NativeSyntheticEvent<{ readonly event: string }>;
export interface MenuComponentProps {
  readonly children?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly onPressAction?: (event: NativeActionEvent) => void;
  readonly onOpenMenu?: () => void;
  readonly onCloseMenu?: () => void;
  readonly actions: Array<MenuAction>;
  readonly title?: string;
  readonly isAnchoredToRight?: boolean;
  readonly shouldOpenOnLongPress?: boolean;
  readonly themeVariant?: string;
  readonly hitSlop?: { top: number; bottom: number; left: number; right: number };
  readonly testID?: string;
}
/** Only for the types of the iOS look, whose menus come later. */
export declare const MenuView: (props: MenuComponentProps) => ReactNode;
