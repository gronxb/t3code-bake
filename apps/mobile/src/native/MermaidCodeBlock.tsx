import { T, useGT, Var } from "gt-react";
import type { DiagramType } from "pele/lazy";
import { Suspense, use, useState } from "react";
import { StyleSheet } from "@bake-native/react";
import { Platform } from "../platform/host-platform";
import { Text, View } from "../platform/views";
import { SvgXml } from "../platform/svg";

import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { mermaidSvgForNative } from "../lib/mermaidSvg";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { CodeBlockFrame, CodeBlockHeaderButton } from "./CodeBlockFrame";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

type Pele = typeof import("pele/lazy");
type Diagram =
  | {
      readonly status: "ready";
      readonly svg: string;
      readonly width: number;
      readonly height: number;
    }
  | { readonly status: "error"; readonly reason: "load" }
  | { readonly status: "error"; readonly reason: "render"; readonly message: string | null };

let peleLoad: Promise<Pele | null> | null = null;
// Each diagram type is its own chunk, so a thread with one flowchart only
// evaluates the flowchart parser and layout.
const typeLoads = new Map<DiagramType, Promise<boolean>>();
// A message scrolled back into view reuses its settled promise, which `use`
// reads without suspending, instead of flashing the source.
const diagramLoads = new Map<string, Promise<Diagram>>();
const DIAGRAM_CACHE_LIMIT = 64;

function loadDiagram(source: string): Promise<Diagram> {
  let load = diagramLoads.get(source);
  if (!load) {
    if (diagramLoads.size >= DIAGRAM_CACHE_LIMIT) {
      diagramLoads.delete(diagramLoads.keys().next().value!);
    }
    load = renderDiagram(source);
    diagramLoads.set(source, load);
  }
  return load;
}

// Pele measures labels with metrics close to Helvetica when no canvas is available.
const DIAGRAM_FONT = Platform.OS === "ios" ? "Helvetica" : "sans-serif";

async function renderDiagram(source: string): Promise<Diagram> {
  peleLoad ??= import("pele/lazy").catch(() => null);
  const pele = await peleLoad;
  if (!pele) {
    // Not cached, so the next mount tries again.
    peleLoad = null;
    diagramLoads.delete(source);
    return { status: "error", reason: "load" };
  }
  let type: DiagramType | null = null;
  try {
    type = pele.detectType(source);
  } catch {
    // An unknown type falls through to render, which reports why.
  }
  if (type) {
    let load = typeLoads.get(type);
    if (!load) {
      load = pele.load(type).then(
        () => true,
        () => false,
      );
      typeLoads.set(type, load);
    }
    if (!(await load)) {
      typeLoads.delete(type);
      diagramLoads.delete(source);
      return { status: "error", reason: "load" };
    }
  }
  try {
    const { svg, width, height } = pele.render(source, {
      links: false,
      images: false,
      // Keep the author's direction; a wide diagram scales down to fit instead of turning vertical.
      autoDirection: false,
    });
    return { status: "ready", svg, width, height };
  } catch (error) {
    return {
      status: "error",
      reason: "render",
      message: error instanceof Error ? error.message : null,
    };
  }
}

type MermaidCodeBlockProps = {
  readonly code: string;
  readonly textStyle: NativeMarkdownTextStyle;
};

/** A complete ```mermaid fence, drawn as its diagram with a toggle back to the source. */
export function MermaidCodeBlock(props: MermaidCodeBlockProps) {
  return (
    <Suspense fallback={<MermaidBlock {...props} diagram={null} />}>
      <RenderedMermaidBlock {...props} />
    </Suspense>
  );
}

function RenderedMermaidBlock(props: MermaidCodeBlockProps) {
  return <MermaidBlock {...props} diagram={use(loadDiagram(props.code.trim()))} />;
}

function MermaidBlock(props: MermaidCodeBlockProps & { readonly diagram: Diagram | null }) {
  const { code, textStyle, diagram } = props;
  const gt = useGT();
  const [showCode, setShowCode] = useState(false);
  const secondaryColor = themeColorWithAlpha(textStyle.codeColor, 0.6);
  const codeFontSize = textStyle.fontSize * 0.9;
  const diagramError =
    diagram?.status !== "error"
      ? null
      : diagram.reason === "load"
        ? gt`The diagram renderer failed to load.`
        : (diagram.message ?? gt`The diagram could not be rendered.`);
  const svg =
    diagram?.status === "ready"
      ? mermaidSvgForNative(diagram.svg, {
          "--pele-bg": textStyle.codeBlockBackgroundColor,
          "--pele-fg": textStyle.color,
          "--pele-muted": themeColorWithAlpha(textStyle.color, 0.65),
          "--pele-line": themeColorWithAlpha(textStyle.color, 0.55),
          "--pele-surface": themeColorWithAlpha(textStyle.color, 0.06),
          "--pele-surface-alt": themeColorWithAlpha(textStyle.color, 0.12),
          "--pele-border": themeColorWithAlpha(textStyle.color, 0.28),
          "--pele-accent": textStyle.linkColor,
          "--pele-font": DIAGRAM_FONT,
          "--pele-font-mono": textStyle.monoFontFamily,
        })
      : null;
  return (
    <CodeBlockFrame
      label="Mermaid"
      textStyle={textStyle}
      actions={
        <>
          {svg ? (
            <CodeBlockHeaderButton
              icon={showCode ? "flowchart" : "chevron.left.forwardslash.chevron.right"}
              label={showCode ? gt`Show diagram` : gt`Show code`}
              textStyle={textStyle}
              onPress={() => setShowCode((value) => !value)}
            />
          ) : null}
          <CodeBlockHeaderButton
            icon="doc.on.doc"
            label={gt`Copy code`}
            textStyle={textStyle}
            onPress={() => copyTextWithHaptic(code)}
          />
        </>
      }
    >
      <View style={styles.content}>
        {diagram?.status === "error" ? (
          <Text style={[styles.error, { color: secondaryColor, fontSize: codeFontSize * 0.85 }]}>
            <T>
              Unable to render diagram: <Var>{diagramError}</Var>
            </T>
          </Text>
        ) : null}
        {svg && diagram?.status === "ready" && !showCode ? (
          // In a row the width resolves first, so the height follows the shrunk width;
          // a column with maxWidth would size the height from the full width.
          <View style={styles.diagramRow}>
            {/* Engine gap (#1170): a drawing cannot be read back as a picture, and the full screen
                viewer that a tap opens takes a picture. */}
            <View
              accessibilityRole="image"
              accessibilityLabel={gt`${{ name: "Mermaid" }} diagram`}
              style={{
                flexBasis: diagram.width,
                flexShrink: 1,
                aspectRatio: diagram.width / diagram.height,
              }}
            >
              <SvgXml xml={svg} width="100%" height="100%" />
            </View>
          </View>
        ) : (
          <Text
            selectable
            style={{
              color: textStyle.codeColor,
              fontFamily: textStyle.monoFontFamily,
              fontSize: codeFontSize,
              lineHeight: codeFontSize * 1.45,
            }}
          >
            {code}
          </Text>
        )}
      </View>
    </CodeBlockFrame>
  );
}

const styles = StyleSheet.create({
  content: { padding: 12 },
  diagramRow: { flexDirection: "row", justifyContent: "center" },
  error: { marginBottom: 8 },
});
