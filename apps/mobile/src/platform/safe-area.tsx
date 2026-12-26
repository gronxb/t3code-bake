import { createContext, use, useState, type ReactNode } from "react";
import { SafeAreaView as HostSafeAreaView, type SafeAreaViewProps, View } from "@bake-native/react";

import { box } from "./box";

export const SafeAreaView = (props: SafeAreaViewProps) => (
  <HostSafeAreaView {...props} className={box(props.className)} />
);

export interface EdgeInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

const NONE: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

export const SafeAreaInsetsContext = createContext<EdgeInsets | null>(null);

/** Engine gap: the insets are not known before the first layout. */
export const initialWindowMetrics: {
  readonly frame: { readonly width: number; readonly height: number };
  readonly insets: EdgeInsets;
} | null = null;

export function useSafeAreaInsets(): EdgeInsets {
  return use(SafeAreaInsetsContext) ?? NONE;
}

/**
 * Engine gap: `env(safe-area-inset-*)` is right in styles, but no API gives the numbers, and this
 * app calculates with them in over 100 places. Two empty views have the insets as their size, and
 * their layout reports it, as one does on the web. So the first frame has zero insets.
 */
export function SafeAreaProvider({ children }: { readonly children: ReactNode }) {
  const [insets, setInsets] = useState(NONE);
  const update = (next: Partial<EdgeInsets>) =>
    setInsets((current) =>
      Object.entries(next).every(([edge, value]) => current[edge as keyof EdgeInsets] === value)
        ? current
        : { ...current, ...next },
    );
  return (
    <SafeAreaInsetsContext value={insets}>
      <View
        aria-hidden
        className="absolute h-[env(safe-area-inset-top)] w-[env(safe-area-inset-left)]"
        onLayout={({ nativeEvent: { layout } }) =>
          update({ left: layout.width, top: layout.height })
        }
      />
      <View
        aria-hidden
        className="absolute h-[env(safe-area-inset-bottom)] w-[env(safe-area-inset-right)]"
        onLayout={({ nativeEvent: { layout } }) =>
          update({ right: layout.width, bottom: layout.height })
        }
      />
      {children}
    </SafeAreaInsetsContext>
  );
}
