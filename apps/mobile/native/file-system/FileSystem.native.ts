// Read directory paths in an effect or event handler. The build-time render has no native paths.
import { NativeModuleRegistry, type Int, type NativeModule } from "@bake-native/core";

/** Text or binary string encoding for file reads and writes. */
export type FileEncoding = "utf8" | "base64";

/** Metadata for a file or directory URI. */
export interface FileInfo {
  exists: boolean;
  uri: string;
  isDirectory: boolean;
  /** File size in bytes; omitted for directories and non-existent paths. */
  size?: Int;
  /** Last modification time as a Unix timestamp in seconds. */
  modificationTime?: number;
  mimeType?: string;
}

/** Options for readAsString. */
export interface ReadOptions {
  encoding?: FileEncoding;
}

/** Options for writeAsString. */
export interface WriteOptions {
  encoding?: FileEncoding;
}

export interface DeleteOptions {
  idempotent?: boolean;
}

/** Options for makeDirectory. */
export interface MakeDirOptions {
  intermediates?: boolean;
}

/** Options for downloadFile. */
export interface DownloadOptions {
  headers?: Record<string, string>;
}

/** Result of downloading a remote file to a local URI. */
export interface DownloadResult {
  uri: string;
  status: Int;
  headers: Record<string, string>;
}

/** Mobile hosts restrict paths to accessible folders. Desktop hosts use the user?s permissions.
 * E_ARGUMENT covers invalid input, protected roots and overlapping directory operations.
 * Missing paths report E_NOT_FOUND. Other I/O and download failures report E_FAILED. */
export interface FileSystem extends NativeModule {
  /**
   * Writable persistent documents directory URI (trailing slash). A folder of this app: on a desktop
   * its path has the app id, and it is not the user's own Documents folder.
   * Read in an effect or event handler, never during initial render.
   */
  readonly documentDirectory: string;
  /**
   * Writable cache directory URI that the OS may reclaim under storage pressure (trailing slash).
   * A folder of this app, as `documentDirectory`.
   * Read in an effect or event handler, never during initial render.
   */
  readonly cacheDirectory: string;
  /**
   * Writable temporary directory URI for ephemeral handoff files (trailing slash).
   * A folder of this app, as `documentDirectory`.
   * Read in an effect or event handler, never during initial render.
   */
  readonly tempDirectory: string;
  /** Materializes any readable URI (`content://`, `file://`, `http(s)://`) as a local temporary file. */
  toTempFile(uri: string): Promise<FileInfo>;
  /** Returns existence and metadata for `uri`. */
  getInfo(uri: string): Promise<FileInfo>;
  /** Reads the contents of `uri` as a UTF-8 or base64 string. */
  readAsString(uri: string, options?: ReadOptions): Promise<string>;
  /**
   * Writes a UTF-8 or base64 string to `uri`, creating parent directories as needed.
   *
   * Here and in `copy`, `move` and `downloadFile`, the new file takes its place only when it is
   * complete. A call that fails leaves the old file, and calls for the same file wait for each other.
   */
  writeAsString(uri: string, content: string, options?: WriteOptions): Promise<void>;
  /**
   * Deletes a file or directory at `uri`. An app keeps `documentDirectory`, `cacheDirectory` and `tempDirectory`:
   * no call deletes, moves or replaces one of them or a folder above one (`E_ARGUMENT`).
   */
  delete(uri: string, options?: DeleteOptions): Promise<void>;
  /** Copies a file or directory from `from` to `to`. */
  copy(from: string, to: string): Promise<void>;
  /**
   * Moves or renames a file or directory from `from` to `to`. Between two disks this copies and then deletes. After
   * `E_FAILED` there, `to` can be complete and a part of `from` gone: do not delete `to` then.
   */
  move(from: string, to: string): Promise<void>;
  /** Creates a directory at `uri`. */
  makeDirectory(uri: string, options?: MakeDirOptions): Promise<void>;
  /**
   * Lists direct entry names inside directory `uri`, not encoded: the address of one is
   * `uri + encodeURIComponent(name)`, with a `/` at the end of `uri`. `tempDirectory` is left out where the
   * system has it inside `cacheDirectory`.
   */
  readDirectory(uri: string): Promise<string[]>;
  /** Downloads an HTTP(S) URL directly to `to`. */
  downloadFile(url: string, to: string, options?: DownloadOptions): Promise<DownloadResult>;
}

export const FileSystem =
  /* @__PURE__ */ NativeModuleRegistry.getEnforcing<FileSystem>("FileSystem");

declare module "@bake-native/core" {
  interface NativeModules {
    FileSystem: FileSystem;
  }
}
