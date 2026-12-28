/** What is known of the app's own files: bytes and optional host media type for a file, "directory" for a directory. */
export type FileIndex = Map<string, number | { size: number; mimeType: string } | "directory">;

export function fileEntry(info: { size?: number | undefined; mimeType?: string | undefined }) {
  const size = info.size ?? 0;
  return info.mimeType ? { size, mimeType: info.mimeType } : size;
}

/**
 * `a/b`, without a slash at the end; `..` cannot leave the root. Android names its folders
 * `file:/data`, which is written `file:///data` here, so one file has one address.
 */
export function joinUri(folder: string, ...parts: ReadonlyArray<string>): string {
  const base = folder.replace(/^file:\/(?!\/)/i, "file:///");
  const scheme = /^[a-z]+:\/\//i.exec(base)?.[0] ?? "";
  const kept: Array<string> = [];
  for (const part of [base.slice(scheme.length), ...parts].join("/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") kept.pop();
    else kept.push(part);
  }
  return `${scheme}/${kept.join("/")}`;
}

/**
 * The one spelling of a part of an address, so a file has one address however it was written: `a@b`, `a%40b`
 * and the host's own are the same file. `#` and `?` would end the path, so they are always encoded.
 */
function spell(part: string): string {
  // The drive of a Windows path.
  if (/^[a-z]:$/i.test(part)) return part;
  try {
    return encodeURIComponent(decodeURIComponent(part));
  } catch {
    // A plain name with a `%` in it.
    return encodeURIComponent(part);
  }
}

/** The address of a file from an address, or a folder's, and names below it. Another app's (`content:`) stays. */
export function fileUri(base: string, ...names: ReadonlyArray<string>): string {
  if (!/^file:/i.test(base)) return names.length === 0 ? base : joinUri(base, ...names);
  const [root, path] = ["file://", joinUri(base, ...names).slice("file://".length)];
  return root + path.split("/").map(spell).join("/");
}

export const parentUri = (uri: string) => uri.slice(0, uri.lastIndexOf("/"));

export const nameOfUri = (uri: string) => {
  const name = uri.slice(uri.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** Whether `uri` is below `folder`, also when `..` is written as `%2e%2e` or behind a backslash. */
export function isInside(folder: string, uri: string): boolean {
  if (!uri.startsWith(`${folder}/`)) return false;
  let path: string;
  try {
    path = decodeURIComponent(uri);
  } catch {
    return false;
  }
  return !path.split(/[\\/]/).includes("..");
}

export const childrenOf = (index: FileIndex, directory: string) =>
  [...index].filter(([uri]) => parentUri(uri) === directory);

export function removeFromIndex(index: FileIndex, uri: string): void {
  const directory = index.get(uri) === "directory";
  index.delete(uri);
  if (!directory) return;
  for (const known of index.keys()) if (known.startsWith(`${uri}/`)) index.delete(known);
}

export function moveInIndex(index: FileIndex, from: string, to: string): void {
  const file = index.get(from);
  if (file !== "directory") {
    index.delete(from);
    if (file !== undefined) index.set(to, file);
    return;
  }
  const moved: FileIndex = new Map();
  for (const [uri, entry] of index) {
    if (uri !== from && !uri.startsWith(`${from}/`)) continue;
    index.delete(uri);
    moved.set(to + uri.slice(from.length), entry);
  }
  for (const [uri, entry] of moved) index.set(uri, entry);
}

/** Notes `uri` as a directory, with every directory above it down to one that is known. */
export function addDirectory(index: FileIndex, uri: string): void {
  for (
    let at = uri;
    at.includes("://") && !index.has(at) && nameOfUri(at) !== "";
    at = parentUri(at)
  )
    index.set(at, "directory");
}

/** Watch only in-flight paths. Removing a directory invalidates its children even if recreated. */
export function watchMovePath(pending: Map<string, Set<symbol>>, uri: string) {
  pending.delete(uri);
  const token = Symbol();
  const paths: string[] = [];
  for (let at = uri; at.includes("://") && nameOfUri(at) !== ""; at = parentUri(at)) {
    const watchers = pending.get(at) ?? new Set<symbol>();
    watchers.add(token);
    pending.set(at, watchers);
    paths.push(at);
  }
  return {
    current: () => paths.every((path) => pending.get(path)?.has(token)),
    release() {
      for (const path of paths) {
        const watchers = pending.get(path);
        if (watchers?.delete(token) && watchers.size === 0) pending.delete(path);
      }
    },
  };
}
