import type { ComponentProps } from "react";
import { Platform } from "../../platform/host-platform";
import { useSafeAreaInsets } from "../../platform/safe-area";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";

export function SheetScrollView(
  props: Omit<ComponentProps<typeof NativeScrollView>, "contentInsetAdjustmentBehavior">,
) {
  const insets = useSafeAreaInsets();
  return (
    <NativeScrollView
      {...props}
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerStyle={[
        props.contentContainerStyle,
        { paddingBottom: Math.max(20, insets.bottom) },
      ]}
    />
  );
}
