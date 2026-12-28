import { fileSnapshot } from "./file-snapshot";
import { FileSystem } from "../../native/file-system/FileSystem.native";
import { APP_ID } from "./app-id";
import {
  addDirectory,
  childrenOf,
  fileEntry,
  fileUri,
  isInside,
  moveInIndex,
  nameOfUri,
  parentUri,
  removeFromIndex,
  watchMovePath,
  type FileIndex,
} from "./file-index";

/**
 * Synchronous calls use an index of the app's own folders, never the user's desktop folders.
 * Async calls wait for earlier writes and surface any failure from a synchronous call.
 */
const index: FileIndex = new Map();
const pendingTransfers = new Map<string, Set<symbol>>();
let work: Promise<void> = Promise.resolve();
let failure: { readonly error: unknown } | null = null;

function enqueue(run: () => Promise<void>, report: "caller" | "nextRead"): Promise<void> {
  const step = work.then(run);
  work = step.catch((error) => {
    if (report === "nextRead") failure ??= { error };
  });
  return step;
}
/** For work that nobody waits for: `settled` gives its error. */
const later = (run: () => Promise<void>) => void enqueue(run, "nextRead").catch(() => undefined);

async function settled(): Promise<void> {
  await work;
  const failed = failure;
  failure = null;
  if (failed) throw failed.error;
}

/** The app keeps folders in folders, no deeper. The host does not tell a link from a folder. */
const DEEPEST = 3;

async function readTree(directory: string, depth = 1): Promise<void> {
  index.set(directory, "directory");
  const names = await FileSystem.readDirectory(directory);
  await Promise.all(
    names.map(async (name) => {
      const uri = fileUri(directory, encodeURIComponent(name));
      const info = await FileSystem.getInfo(uri);
      if (!info.isDirectory) {
        if (info.exists) index.set(uri, fileEntry(info));
      } else if (depth < DEEPEST) await readTree(uri, depth + 1);
    }),
  );
}

async function readOwnFolders(): Promise<void> {
  await Promise.all(
    ownFolders().map(async (uri) => {
      await FileSystem.makeDirectory(uri, { intermediates: true });
      await readTree(uri);
    }),
  );
}

let listed: Promise<void> | undefined;
/** Reads the app's own files once. What is written meanwhile waits behind it. */
export function loadFileIndex(): Promise<void> {
  if (listed) return listed;
  const step = work.then(readOwnFolders);
  work = step.catch(() => {
    listed = undefined;
  });
  return (listed = step);
}

type Part = string | File | Directory;
const uriOf = ([base, ...parts]: ReadonlyArray<Part>) =>
  fileUri(
    typeof base === "string" ? base : base!.uri,
    ...parts.map((part) => (typeof part === "string" ? part : part.uri)),
  );

/** A file, or the place in a directory where one with this name goes. The name is no address: `a%20b` stays. */
const placeIn = (to: File | Directory, name: string) =>
  to instanceof Directory ? new File(to, encodeURIComponent(name)) : to;

/** For every call that changes something on the disk. */
function own(uri: string): string {
  if (ownFolders().some((folder) => isInside(folder, uri))) return uri;
  throw new Error(`${nameOfUri(uri)} is not in the folder of the app.`);
}

function trackTransfer(uri: string) {
  const watch = watchMovePath(pendingTransfers, uri);
  const previous = index.get(uri);
  return {
    current: watch.current,
    release: watch.release,
    async reconcile() {
      if (!watch.current()) return;
      let entry = previous;
      try {
        const info = await FileSystem.getInfo(uri);
        entry = !info.exists ? undefined : info.isDirectory ? "directory" : fileEntry(info);
      } catch {
        // If metadata is unavailable, keep the last known entry and report the transfer error.
      }
      if (!watch.current()) return;
      if (entry === undefined) index.delete(uri);
      else index.set(uri, entry);
    },
  };
}

export interface CreateOptions {
  readonly intermediates?: boolean;
  readonly overwrite?: boolean;
  readonly idempotent?: boolean;
}

abstract class Entry {
  readonly uri: string;
  constructor(...parts: Array<Part>) {
    this.uri = uriOf(parts);
  }
  get name(): string {
    return nameOfUri(this.uri);
  }
  get exists(): boolean {
    return index.has(this.uri);
  }
  get parentDirectory(): Directory {
    return new Directory(parentUri(this.uri));
  }
  delete(): void {
    if (!this.exists) throw new Error(`${this.name} does not exist.`);
    own(this.uri);
    pendingTransfers.delete(this.uri);
    removeFromIndex(index, this.uri);
    later(() => FileSystem.delete(this.uri, { idempotent: true }));
  }
  protected prepare(options: CreateOptions): void {
    const parent = parentUri(own(this.uri));
    if (index.get(parent) === "directory") return;
    if (!options.intermediates) throw new Error(`The directory of ${this.name} does not exist.`);
    addDirectory(index, parent);
    later(() => FileSystem.makeDirectory(parent, { intermediates: true }));
  }
}

export class Directory extends Entry {
  create(options: CreateOptions = {}): void {
    if (this.exists) {
      if (options.idempotent) return;
      if (!options.overwrite) throw new Error(`${this.name} already exists.`);
      this.delete();
    }
    this.prepare(options);
    pendingTransfers.delete(this.uri);
    index.set(this.uri, "directory");
    later(() => FileSystem.makeDirectory(this.uri, { intermediates: true }));
  }
  list(): Array<File | Directory> {
    return childrenOf(index, this.uri).map(([uri, entry]) =>
      entry === "directory" ? new Directory(uri) : new File(uri),
    );
  }
}

export const FileMode = { ReadOnly: "r" } as const;
export const UploadType = { BINARY_CONTENT: 0 } as const;

interface MoveOptions {
  readonly overwrite?: boolean;
}
interface UploadOptions {
  readonly httpMethod?: string;
  readonly uploadType?: number;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
  readonly onProgress?: (event: { bytesSent: number; totalBytes: number }) => void;
}

const toBase64 = (bytes: Uint8Array) => {
  let letters = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    letters += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(letters);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

export class File extends Entry {
  /** Known for the app's own files; a file from elsewhere (a picker's) is known once it is read. */
  get size(): number | null {
    const entry = index.get(this.uri);
    return typeof entry === "object" ? entry.size : typeof entry === "number" ? entry : null;
  }
  get type(): string {
    const entry = index.get(this.uri);
    return typeof entry === "object" ? entry.mimeType : "";
  }

  create(options: CreateOptions = {}): void {
    if (this.exists && !options.overwrite) throw new Error(`${this.name} already exists.`);
    this.prepare(options);
    pendingTransfers.delete(this.uri);
    index.set(this.uri, 0);
    later(() => FileSystem.writeAsString(this.uri, ""));
  }

  async write(
    contents: string | Uint8Array,
    options: { readonly encoding?: "utf8" | "base64" } = {},
  ): Promise<void> {
    own(this.uri);
    const binary = typeof contents !== "string";
    await enqueue(async () => {
      await FileSystem.writeAsString(this.uri, binary ? toBase64(contents) : contents, {
        encoding: binary ? "base64" : (options.encoding ?? "utf8"),
      });
      await this.refresh();
    }, "caller");
  }

  /** Index a new file created directly by a platform encoder, in queue order. */
  async writeFromHost(write: (uri: string) => Promise<void>): Promise<void> {
    own(this.uri);
    await enqueue(async () => {
      if (this.exists) throw new Error(`${this.name} already exists.`);
      await write(this.uri);
      await this.refresh();
      if (!this.exists) throw new Error("The host did not create the file.");
    }, "caller");
  }

  // End capture immediately, then queue metadata behind any pending filesystem writes.
  async indexHostRecording(): Promise<void> {
    own(this.uri);
    await enqueue(async () => {
      await this.refresh();
      if (!this.exists || !this.size) throw new Error("The host did not save a recording.");
    }, "caller");
  }

  private async refresh(current?: () => boolean): Promise<void> {
    const info = await FileSystem.getInfo(this.uri);
    if (current && !current()) return;
    if (info.exists) index.set(this.uri, fileEntry(info));
    else index.delete(this.uri);
  }

  async text(): Promise<string> {
    await settled();
    return FileSystem.readAsString(this.uri);
  }
  async base64(): Promise<string> {
    await settled();
    return FileSystem.readAsString(this.uri, { encoding: "base64" });
  }
  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return fromBase64(await this.base64());
  }
  open(_mode?: string) {
    let position = 0;
    let bytes: ReturnType<typeof fileSnapshot> | undefined;
    return {
      readBytes: async (length: number) => {
        const all = await (bytes ??= fileSnapshot(this, settled));
        position += length;
        return all.slice(position - length, position);
      },
      close: () => {},
    };
  }

  async copy(to: File | Directory, _options?: MoveOptions): Promise<void> {
    // The caller handles this rejection. Only a fire-and-forget copy needs the next read to report it.
    await this.queueCopy(to, "caller");
  }
  /** Notes the copy at once; the promise tells when it is on the disk. */
  copySync(to: File | Directory, _options?: MoveOptions): Promise<void> {
    return this.queueCopy(to, "nextRead");
  }
  private queueCopy(to: File | Directory, report: "caller" | "nextRead"): Promise<void> {
    const target = placeIn(to, this.name);
    own(target.uri);
    const destination = trackTransfer(target.uri);
    const source = index.get(this.uri);
    index.set(target.uri, source === undefined || source === "directory" ? 0 : source);
    return enqueue(async () => {
      try {
        // Another app's file, or one that a person chose in a browser, has no place to copy from.
        if (/^(content|blob):/i.test(this.uri)) {
          const staged = await FileSystem.toTempFile(this.uri);
          await FileSystem.move(staged.uri, target.uri);
        } else await FileSystem.copy(this.uri, target.uri);
        await target.refresh(destination.current);
      } catch (error) {
        await destination.reconcile();
        throw error;
      } finally {
        destination.release();
      }
    }, report);
  }
  move(to: File | Directory, options?: MoveOptions): Promise<void> {
    return this.moveSync(to, options);
  }
  /** Notes the move at once; the promise tells when it is on the disk. */
  moveSync(to: File | Directory, options: MoveOptions = {}): Promise<void> {
    const target = placeIn(to, this.name);
    own(target.uri);
    own(this.uri);
    if (target.exists && !options.overwrite) throw new Error(`${target.name} already exists.`);
    const source = trackTransfer(this.uri);
    const destination = trackTransfer(target.uri);
    removeFromIndex(index, target.uri);
    moveInIndex(index, this.uri, target.uri);
    return enqueue(async () => {
      try {
        await FileSystem.move(this.uri, target.uri);
      } catch (error) {
        // The host may have copied the file but failed to remove the source.
        await Promise.all([source.reconcile(), destination.reconcile()]);
        throw error;
      } finally {
        source.release();
        destination.release();
      }
    }, "caller");
  }

  /** The host sends a body from memory and tells no progress on the way, only the end. */
  async upload(
    url: string,
    options: UploadOptions = {},
  ): Promise<{ status: number; body: string }> {
    const body = await this.bytes();
    const response = await fetch(url, {
      method: options.httpMethod ?? "POST",
      headers: options.headers,
      body,
      signal: options.signal,
    });
    options.onProgress?.({ bytesSent: body.length, totalBytes: body.length });
    return { status: response.status, body: await response.text() };
  }

  static async downloadFileAsync(
    url: string,
    to: File | Directory,
    options: { readonly signal?: AbortSignal; readonly idempotent?: boolean } = {},
  ): Promise<File> {
    const target = placeIn(to, nameOfUri(new URL(url).pathname));
    own(target.uri);
    options.signal?.throwIfAborted();
    await enqueue(async () => {
      const { status } = await FileSystem.downloadFile(url, target.uri);
      if (status < 200 || status >= 300) throw new Error(`The download failed (${status}).`);
      await target.refresh();
    }, "caller");
    options.signal?.throwIfAborted();
    return target;
  }
}

// Read when asked, not when this module loads: the first frame is drawn without native modules.
export const Paths = {
  get document(): Directory {
    return new Directory(FileSystem.documentDirectory, APP_ID);
  },
  get cache(): Directory {
    return new Directory(FileSystem.cacheDirectory, APP_ID);
  },
  appleSharedContainers: undefined as Readonly<Record<string, Directory>> | undefined,
};
const ownFolders = () => [Paths.document.uri, Paths.cache.uri];
