import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Pressable, ScrollView, Text } from "@bake-native/react";
import type { MarkdownStyle } from "../platform/markdown";

import { Menu } from "../components/ui/Menu";
import { CopyTextButton } from "../features/threads/CopyTextButton";
import { useMarkdownCodeHighlight } from "../features/threads/markdownCodeHighlightState";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { type HighlightScheme, withTokenStarts } from "../lib/highlights";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { CodeBlockFrame, CodeBlockHeaderButton } from "./CodeBlockFrame";
import { LibraryCodeFrame, libraryCodePadding } from "./LibraryCodeFrame";
import { fencedCodeMarkdown } from "./codeBlockMarkdown";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

// Header names from enriched-markdown's CodeBlockLanguages.cpp that are not the fence capitalized.
const FENCE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  cc: "C++",
  cpp: "C++",
  cxx: "C++",
  cs: "C#",
  csharp: "C#",
  graphql: "GraphQL",
  objc: "Objective-C",
  objectivec: "Objective-C",
  php: "PHP",
  rb: "Ruby",
  scss: "SCSS",
  sql: "SQL",
  toml: "TOML",
  xml: "XML",
};

// The native block's long-press menu, with its labels and iOS symbols.
const CODE_MENU_ACTIONS = [
  {
    id: "copy-code",
    title: msg({ context: "verb, copies the code" })`Copy`,
    image: "doc.on.doc",
  },
  { id: "copy-markdown", title: msg("Copy as Markdown"), image: "doc.text" },
];

/** A fence. `asLibrary` is one that enriched-markdown draws itself in upstream's app. */
export function HighlightedCodeBlock(props: {
  readonly code: string;
  readonly fence: string;
  readonly language: string;
  readonly asLibrary: boolean;
  /** False only while the library withholds an unclosed fence (`streamingAnimation`, which T3 never enables, so always true today); highlighting waits for it. */
  readonly complete: boolean;
  readonly scheme: HighlightScheme;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly codeStyle: NonNullable<MarkdownStyle["codeBlock"]>;
}) {
  const { code, codeStyle, textStyle } = props;
  const gt = useGT();
  const resolve = useMessages();
  const [wrapped, setWrapped] = useState(false);
  const lines = useMarkdownCodeHighlight({
    code,
    language: props.language,
    theme: props.scheme,
    enabled: props.complete,
    colors: props.asLibrary ? codeStyle.syntaxColors : undefined,
  });
  const fence = props.fence.toLowerCase();
  const label = FENCE_DISPLAY_NAMES[fence] ?? fence.charAt(0).toUpperCase() + fence.slice(1);
  const text = (
    // Not selectable: as in the native block, a long-press opens the copy menu instead.
    <Text
      style={{
        color: codeStyle.color,
        fontFamily: codeStyle.fontFamily,
        fontSize: codeStyle.fontSize,
        lineHeight: codeStyle.lineHeight,
      }}
    >
      {(lines ? withTokenStarts(lines) : undefined)?.flatMap((line, lineIndex) => {
        const separator = lineIndex > 0 ? "\n" : "";
        return [
          separator,
          ...line.map(({ token, start }) => {
            return (
              <Text key={start} style={token.color ? { color: token.color } : undefined}>
                {token.content}
              </Text>
            );
          }),
        ];
      }) ?? code}
    </Text>
  );
  const insets = props.asLibrary
    ? libraryCodePadding(codeStyle)
    : {
        paddingHorizontal: codeStyle.padding,
        paddingTop: codeStyle.padding,
        paddingBottom: codeStyle.padding,
      };
  // Inside the scroller: on iOS an ancestor JS responder disables a ScrollView's panning.
  const content = (
    <Menu
      shouldOpenOnLongPress
      actions={CODE_MENU_ACTIONS.map((action) => ({ ...action, title: resolve(action.title) }))}
      style={{ flexGrow: 1 }}
      onPressAction={({ nativeEvent }) => {
        copyTextWithHaptic(
          nativeEvent.event === "copy-markdown" ? fencedCodeMarkdown(code, props.fence) : code,
        );
      }}
    >
      <Pressable
        style={{
          paddingHorizontal: insets.paddingHorizontal,
          paddingTop: insets.paddingTop,
          paddingBottom: insets.paddingBottom,
        }}
      >
        {text}
      </Pressable>
    </Menu>
  );
  const pane = wrapped ? (
    content
  ) : (
    <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
      {content}
    </ScrollView>
  );
  const wrapLabel = wrapped ? gt`Disable line wrap` : gt`Wrap lines`;
  const toggleWrap = () => setWrapped((value) => !value);
  if (props.asLibrary)
    return (
      <LibraryCodeFrame
        label={label}
        codeStyle={codeStyle}
        wrapped={wrapped}
        wrapLabel={wrapLabel}
        copyLabel={gt({ context: "verb" })`Copy`}
        onWrap={toggleWrap}
        onCopy={() => copyTextWithHaptic(code)}
      >
        {pane}
      </LibraryCodeFrame>
    );
  return (
    <CodeBlockFrame
      label={label}
      textStyle={textStyle}
      actions={
        <>
          <CodeBlockHeaderButton
            icon="text.alignleft"
            label={wrapLabel}
            textStyle={textStyle}
            active={wrapped}
            onPress={toggleWrap}
          />
          <CopyTextButton
            accessibilityLabel={gt`Copy code`}
            text={code}
            buttonSize={18}
            iconSize={14}
            tintColor={themeColorWithAlpha(textStyle.codeColor, 0.6)}
            copiedTintColor={textStyle.codeColor}
          />
        </>
      }
    >
      {pane}
    </CodeBlockFrame>
  );
}
