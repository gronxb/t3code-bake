import type { StyleProp, ViewStyle } from "@bake-native/react";
import type { ReactNode } from "react";

/** Names of Apple's and Google's symbols. Only the ones with a picture in AppSymbol are drawn. */
export type SFSymbol = string & {};
export type AndroidSymbol = string & {};
export interface SymbolViewProps {
  readonly name: SFSymbol | { readonly ios?: SFSymbol; readonly android?: AndroidSymbol };
  readonly size?: number;
  readonly tintColor?: string;
  readonly type?: string;
  readonly weight?: string;
  readonly scale?: string;
  readonly resizeMode?: string;
  readonly fallback?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}
