import type { ReactNode } from "react";
import { StyleSheet } from "@bake-native/react";

import { SymbolView } from "../components/ui/AppSymbol";
import { MOBILE_FONT_FAMILIES } from "../lib/fontFamilies";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { target } from "../platform/host-platform";
import type { MarkdownCodeBlockStyle } from "../platform/markdown";
import { Pressable, Text, View } from "../platform/views";

// The code block that upstream's Markdown library draws itself, for the languages it colours. The
// numbers are its own: CodeBlockContainerView.kt and ENRMCodeBlockContainerView.m of 1.2.0-t3.21.
const phone = target === "ios";
const LABEL_SCALE = 0.85;
/** Line height of the system font, by its ascent and descent. */
const LABEL_LINE = phone ? 1.193 : 1.172;
const hairline = StyleSheet.hairlineWidth;

function codeFrame(style: MarkdownCodeBlockStyle) {
  const fontSize = style.fontSize ?? 14;
  const padding = style.padding ?? 0;
  const inset = phone ? padding + hairline : Math.ceil(padding + hairline);
  const headerHeight = inset + Math.ceil(fontSize * LABEL_SCALE * LABEL_LINE);
  return {
    labelSize: fontSize * LABEL_SCALE,
    padding: inset - hairline,
    // The line under the header lies halfway into the space above the code.
    divider: headerHeight + inset / 2 - hairline,
    // The line itself takes no space from the code.
    top: inset / 2 - 1,
    // The buttons stand side by side, and the last icon ends where the code does.
    button: phone ? headerHeight : 48,
    icon: phone ? fontSize * 0.72 : fontSize * 1.08,
  };
}

export function libraryCodePadding(style: MarkdownCodeBlockStyle) {
  const { padding, top } = codeFrame(style);
  return { paddingHorizontal: padding, paddingTop: top, paddingBottom: padding };
}

export function LibraryCodeFrame(props: {
  readonly label: string;
  readonly codeStyle: MarkdownCodeBlockStyle;
  readonly wrapped: boolean;
  readonly wrapLabel: string;
  readonly copyLabel: string;
  readonly onWrap: () => void;
  readonly onCopy: () => void;
  readonly children: ReactNode;
}) {
  const { codeStyle } = props;
  const color = codeStyle.color ?? "#000000";
  const muted = themeColorWithAlpha(color, 0.6);
  const frame = codeFrame(codeStyle);
  return (
    <View
      style={{
        overflow: "hidden",
        borderRadius: codeStyle.borderRadius,
        borderWidth: codeStyle.borderWidth,
        borderColor: codeStyle.borderColor,
        backgroundColor: codeStyle.backgroundColor,
      }}
    >
      <View
        style={{
          height: frame.divider + 1,
          paddingLeft: frame.padding,
          paddingRight: frame.padding - (frame.button - frame.icon) / 2,
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: themeColorWithAlpha(color, 0.2),
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            color: muted,
            fontFamily: MOBILE_FONT_FAMILIES.system.regular,
            fontSize: frame.labelSize,
            fontWeight: "500",
          }}
        >
          {props.label}
        </Text>
        <HeaderButton
          label={props.wrapLabel}
          width={frame.button}
          size={frame.icon}
          icon="text.alignleft"
          color={props.wrapped ? color : muted}
          onPress={props.onWrap}
        />
        <HeaderButton
          label={props.copyLabel}
          width={frame.button}
          size={frame.icon}
          icon="doc.on.doc"
          color={muted}
          onPress={props.onCopy}
        />
      </View>
      {props.children}
    </View>
  );
}

function HeaderButton(props: {
  readonly label: string;
  readonly width: number;
  readonly size: number;
  readonly icon: keyof typeof GLYPHS;
  readonly color: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={props.onPress}
      style={{
        width: props.width,
        alignSelf: "stretch",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {phone ? (
        <SymbolView name={props.icon} size={props.size} tintColor={props.color} type="monochrome" />
      ) : (
        <svg viewBox="0 0 24 24" width={props.size} height={props.size} aria-hidden>
          {GLYPHS[props.icon].map((path) => (
            <path
              key={path}
              d={path}
              fill="none"
              stroke={props.color}
              strokeWidth={24 / 20}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>
      )}
    </Pressable>
  );
}

// WrapGlyph.kt and CopyGlyph.kt. The library cuts the page at the back out around the one in front;
// here its outline ends there.
const GLYPHS = {
  "text.alignleft": ["M4 6H20M4 18H10M4 12H17A2 2 0 0 1 17 16H13", "M15 14L13 16L15 18"],
  "doc.on.doc": [
    "M9 5.2V3Q9 1 11 1H16L20 5V15Q20 17 18 17H15.8",
    "M16 1V5H20",
    "M3 9Q3 7 5 7H10L14 11V21Q14 23 12 23H5Q3 23 3 21Z",
    "M10 7V11H14",
  ],
} as const;
