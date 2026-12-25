// Sqlite on the web: browsers do not ship a native SQLite engine; methods reject with
// E_UNAVAILABLE and explain the alternatives (IndexedDB, OPFS + sql.js / wa-sqlite).
// Spec: Sqlite.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { Sqlite } from './Sqlite.native';

function unavailable(method: string): Promise<never> {
  return Promise.reject(
    Object.assign(
      new Error(
        `Sqlite.${method}: native SQLite is unavailable in web browsers (use IndexedDB or register a custom web SQLite implementation such as sql.js / wa-sqlite)`,
      ),
      { code: 'E_UNAVAILABLE' },
    ),
  );
}

const web: Sqlite = {
  open: () => unavailable('open'),
  close: () => unavailable('close'),
  execute: () => unavailable('execute'),
  query: () => unavailable('query'),
  executeBatch: () => unavailable('executeBatch'),
};

registerWebModule('Sqlite', web);
