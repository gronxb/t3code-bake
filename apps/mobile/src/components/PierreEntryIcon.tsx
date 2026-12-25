import { SymbolView } from "./ui/AppSymbol";
import { Image, type StyleProp, type ViewStyle } from "@bake-native/react";

import { markdownFileIconSource } from "../lib/markdownFileIcons";
import { resolveMarkdownFileIcon } from "../lib/markdownLinks";

export function PierreEntryIcon(props: {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly size?: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const size = props.size ?? 16;
  if (props.kind === "directory") {
    return (
      <SymbolView
        name="folder"
        size={size}
        tintColorClassName={"accent-icon-subtle"}
        type="monochrome"
      />
    );
  }

  return (
    <Image
      source={markdownFileIconSource(resolveMarkdownFileIcon(props.path))}
      resizeMode="contain"
      style={[{ width: size, height: size }, props.style]}
    />
  );
}
