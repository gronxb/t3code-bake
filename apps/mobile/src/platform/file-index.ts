/** What is known of the app's own files: bytes for a file, "directory" for a directory. */
export type FileIndex = Map<string, number | "directory">;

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
  index.delete(uri);
  for (const known of [...index.keys()]) if (known.startsWith(`${uri}/`)) index.delete(known);
}

export function moveInIndex(index: FileIndex, from: string, to: string): void {
  for (const [uri, entry] of [...index]) {
    if (uri !== from && !uri.startsWith(`${from}/`)) continue;
    index.delete(uri);
    index.set(to + uri.slice(from.length), entry);
  }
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
