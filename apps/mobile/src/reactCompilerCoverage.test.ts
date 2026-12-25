import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import reactCompiler from "babel-plugin-react-compiler";
import { describe, expect, it, vi } from "vite-plus/test";

import { compiler } from "../scripts/bake-plugins";

const mobileRoot = NodePath.resolve(__dirname, "..");

interface Compilation {
  readonly events: CompilerEvent[];
  ast: unknown;
}
const compilation = vi.hoisted(() => ({ current: null as Compilation | null }));

// The build's own plugin compiles the files. Only a logger is added to its React Compiler, and
// the tree it made is kept.
vi.mock("@babel/core", async (importOriginal) => {
  const babel = await importOriginal<typeof import("@babel/core")>();
  const transformAsync: typeof babel.transformAsync = async (code, options) => {
    const current = compilation.current!;
    const logEvent = (_file: string, event: CompilerEvent) => void current.events.push(event);
    const result = await babel.transformAsync(code, {
      ...options,
      ast: true,
      plugins: options?.plugins?.map((plugin) =>
        Array.isArray(plugin) && plugin[0] === reactCompiler
          ? [reactCompiler, { ...(plugin[1] as object), logger: { logEvent } }]
          : plugin,
      ),
    });
    current.ast = result?.ast;
    return result;
  };
  return { ...babel, transformAsync };
});

// Remove bailout entries and manual memoization when compilation starts; this check rejects stale entries.
const KNOWN_BAILOUTS: Record<string, string> = {
  "src/components/ui/Menu.tsx": "ref read during render",
  "src/features/diffs/nativeReviewDiffSurface.ts": "ref read during render",
  "src/features/home/thread-swipe-actions.tsx": "ref read during render",
  "src/features/threads/ThreadArrangementSheet.tsx": "ref read during render",
  "src/features/voice-input/useVoiceInputController.ts": "ref read during render",
  "src/native/T3ComposerEditor.ios.tsx": "ref read during render",
};

const sourceFiles = NodeFS.readdirSync(NodePath.join(mobileRoot, "src"), { recursive: true })
  .map(String)
  .filter((file) => /\.tsx?$/.test(file) && !/\.(test\.tsx?|d\.ts|generated\.ts)$/.test(file))
  .map((file) => `src/${file.split(NodePath.sep).join("/")}`)
  .sort();

type CompilerLoc = { readonly start?: { readonly line?: number } } | null;

interface CompilerEvent {
  readonly kind: string;
  readonly detail?: {
    readonly options?: {
      readonly category?: string;
      readonly reason?: string;
      readonly loc?: CompilerLoc;
      readonly details?: readonly { readonly loc?: CompilerLoc }[];
    };
  };
}

async function compile(file: string) {
  const path = NodePath.join(mobileRoot, file);
  const current: Compilation = { events: [], ast: null };
  compilation.current = current;
  const result = await compiler.transform(NodeFS.readFileSync(path, "utf8"), path);
  return { ...current, code: result?.code ?? "" };
}

async function compilerBailouts(file: string): Promise<string[]> {
  const { events } = await compile(file);
  return events
    .filter((event) => event.kind === "CompileError" || event.kind === "CompileSkip")
    .map(
      (event) =>
        `line ${(event.detail?.options?.loc ?? event.detail?.options?.details?.[0]?.loc)?.start?.line ?? "?"}: ${event.detail?.options?.category ?? event.kind} ${event.detail?.options?.reason ?? ""}`,
    );
}

interface AstNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

function walkAst(
  value: unknown,
  visit: (node: AstNode, ancestors: readonly AstNode[]) => void,
  ancestors: readonly AstNode[] = [],
) {
  if (typeof value !== "object" || value === null) return;
  const node = isAstNode(value) ? value : null;
  if (node) visit(node, ancestors);
  const childAncestors = node ? [...ancestors, node] : ancestors;
  for (const child of Object.values(value)) walkAst(child, visit, childAncestors);
}

// For each call to `callee`, whether it runs only on the cache-miss branch of
// an `if ($[n] !== dep)` block rather than on every render.
async function compilerCachedCalls(file: string, callee: string): Promise<boolean[]> {
  const { ast } = await compile(file);
  const cached: boolean[] = [];
  walkAst(ast, (node, ancestors) => {
    if (node.type !== "CallExpression" || !isAstNode(node.callee)) return;
    if (node.callee.type !== "Identifier" || node.callee.name !== callee) return;
    cached.push(
      ancestors.some(
        (ancestor, index) =>
          ancestor.type === "IfStatement" &&
          ancestors[index + 1] === ancestor.consequent &&
          JSON.stringify(ancestor.test).includes('"name":"$"'),
      ),
    );
  });
  return cached;
}

describe("React Compiler coverage", () => {
  it("the build's plugin applies the compiler", async () => {
    const file = "src/features/archive/ArchivedThreadsRouteScreen.tsx";
    expect((await compile(file)).code).toContain("react/compiler-runtime");
    expect(NodeFS.readFileSync(NodePath.join(mobileRoot, file), "utf8")).not.toContain(
      "react/compiler-runtime",
    );
  });
  it.each(sourceFiles)("compiles %s", async (file) => {
    const bailouts = await compilerBailouts(file);
    if (file in KNOWN_BAILOUTS) {
      expect(bailouts, `${file} compiles now; remove it from KNOWN_BAILOUTS`).not.toEqual([]);
    } else {
      expect(bailouts).toEqual([]);
    }
  });

  // The compiler once silently dropped this cache, so every
  // ThreadFeed render rebuilt the feed and handed LegendList a new data array.
  it("caches the thread feed derivation", async () => {
    expect(
      await compilerCachedCalls(
        "src/features/threads/ThreadFeed.tsx",
        "deriveThreadFeedPresentation",
      ),
    ).toEqual([true]);
  });

  // The compiler once silently dropped these caches, so the new-task context
  // value changed on every provider render and re-rendered every consumer.
  it("caches the new-task model options and host environments", async () => {
    const file = "src/features/threads/new-task-flow-provider.tsx";
    expect(await compilerCachedCalls(file, "buildModelOptions")).toEqual([true]);
    expect(await compilerCachedCalls(file, "repositoryGroupingKeyOf")).toEqual([true, true]);
  });

  // An uncached registration would re-register the workspace inspector on every render.
  it("registers the workspace inspector only when its renderer changes", async () => {
    expect(
      await compilerCachedCalls(
        "src/features/layout/AdaptiveWorkspaceLayout.tsx",
        "registerWorkspaceInspector",
      ),
    ).toEqual([true]);
  });

  it("lists only files that exist", () => {
    expect(Object.keys(KNOWN_BAILOUTS).filter((file) => !sourceFiles.includes(file))).toEqual([]);
  });
});
