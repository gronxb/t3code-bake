import { files } from "../../platform/files";

// Opt in at bundle time for bounded Release diagnostics; never log source or RPC payloads.
const MAX_TRACE_EVENTS = 1_000;
let eventCount = 0;
let nextId = 0;
let lines = "";
// Diagnostics must not keep requests, source loaders, or their row graphs alive.
const objectIds = new WeakMap<object, number>();
const primitiveIds = new Map<unknown, number>();
let fileSink: Promise<import("../../platform/file-system").File | null> | undefined;

export function diffHighlightTraceHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++)
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return hash >>> 0;
}

function appendTraceLine(line: string) {
  fileSink ??= files()
    .then(({ File, Paths }) => {
      const file = new File(Paths.document, "t3-diff-highlight-trace.jsonl");
      file.create({ overwrite: true, intermediates: true });
      return file;
    })
    .catch(() => null);
  // A write replaces the file, so each one brings all lines. In sequence, to keep their order.
  lines += `${line}\n`;
  const contents = lines;
  fileSink = fileSink.then(async (file) => {
    if (!file) return null;
    try {
      await file.write(contents);
      return file;
    } catch {
      return null;
    }
  });
}

export function diffHighlightTraceId(value: unknown): number {
  if (process.env.EXPO_PUBLIC_T3_DIFF_TRACE !== "1" || eventCount >= MAX_TRACE_EVENTS) return 0;
  if ((typeof value === "object" && value !== null) || typeof value === "function") {
    let id = objectIds.get(value);
    if (id === undefined) {
      id = ++nextId;
      objectIds.set(value, id);
    }
    return id;
  }
  let id = primitiveIds.get(value);
  if (id === undefined) {
    id = ++nextId;
    primitiveIds.set(value, id);
  }
  return id;
}

export function traceDiffHighlight(
  event: string,
  fields: Readonly<Record<string, number | boolean | string | undefined>> = {},
) {
  if (process.env.EXPO_PUBLIC_T3_DIFF_TRACE !== "1" || eventCount >= MAX_TRACE_EVENTS) return;
  eventCount += 1;
  const line = JSON.stringify({
    event,
    seq: eventCount,
    at: Math.round(performance.now()),
    ...fields,
  });
  appendTraceLine(line);
  console.warn("[diff-highlight-trace] " + line);
  if (eventCount === MAX_TRACE_EVENTS) primitiveIds.clear();
}
