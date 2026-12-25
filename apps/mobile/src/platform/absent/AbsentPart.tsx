import { Text, View } from "@bake-native/react";

/** Stands where a part of upstream's app is missing in this port, and names it. */
export function AbsentPart(props: { readonly name: string }) {
  return (
    <View className="min-h-11 items-center justify-center rounded-lg border border-dashed border-border p-3">
      <Text className="text-center font-sans text-xs text-foreground-muted">
        {`${props.name}: not in this version`}
      </Text>
    </View>
  );
}
