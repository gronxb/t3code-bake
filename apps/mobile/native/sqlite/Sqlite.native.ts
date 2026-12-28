import { NativeModuleRegistry, type Int, type NativeModule } from "@bake-native/core";

/** Result of a write/DDL statement executed via `execute`. */
export interface SqliteExecuteResult {
  /** Number of rows modified by the statement. */
  changes: Int;
  /** Rowid of the last inserted row (0 if none). */
  lastInsertRowId: Int;
}

/** Tabular result of a `SELECT` query executed via `query`. */
export interface SqliteQueryResult {
  /** Ordered column names returned by the query. */
  columns: string[];
  /**
   * Result rows, each aligned positionally with `columns`.
   * `BLOB` columns are returned as base64-encoded strings.
   */
  rows: unknown[][];
}

/**
 * Local SQLite database access.
 * @throws E_ARGUMENT invalid database handle, empty SQL, or invalid SQL parameters
 * @throws E_FAILED SQLite returned an error
 * @throws E_UNAVAILABLE SQLite is not available on this host
 */
export interface Sqlite extends NativeModule {
  /**
   * Opens (or creates) a database by name (or `":memory:"`) and resolves with its handle.
   * The file is in a folder of this app: on a desktop its path has the app id.
   */
  open(name: string): Promise<string>;
  /** Closes an open database handle. Calling `close` on an already-closed or unknown handle is a no-op. */
  close(handle: string): Promise<void>;
  /** Executes a single parameterized SQL statement (INSERT/UPDATE/DELETE/DDL). */
  execute(handle: string, sql: string, params?: unknown[]): Promise<SqliteExecuteResult>;
  /** Executes a parameterized SQL query and returns columns and positional rows (`BLOB` columns are base64-encoded strings). */
  query(handle: string, sql: string, params?: unknown[]): Promise<SqliteQueryResult>;
  /** Executes multiple SQL statements atomically inside a single transaction. */
  executeBatch(handle: string, statements: string[]): Promise<void>;
}

export const Sqlite = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Sqlite>("Sqlite");

declare module "@bake-native/core" {
  interface NativeModules {
    Sqlite: Sqlite;
  }
}
