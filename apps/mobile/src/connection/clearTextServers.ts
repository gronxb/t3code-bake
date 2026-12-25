import type { ConfirmedServers } from "../lib/clearTextGuard";

interface Store {
  readonly load: () => Promise<readonly string[]>;
  readonly save: (server: string) => Promise<void>;
}

/**
 * The servers whose clear-text notice the user confirmed. `lib/runtime.ts` guards every request
 * with it, and the saved preferences need that runtime, so they come in later through `connect`.
 */
export function createClearTextServers() {
  const servers = new Set<string>();
  const store = Promise.withResolvers<Store>();
  let loaded: Promise<void> | null = null;
  const ready = () =>
    (loaded ??= store.promise
      .then(({ load }) => load())
      .then(
        (saved) => saved.forEach((server) => servers.add(server)),
        (error: unknown) => {
          // The next request reads them again.
          loaded = null;
          throw error;
        },
      ));
  return {
    has: (server: string) => servers.has(server),
    ready,
    connect: (source: Store) => {
      store.resolve(source);
      // A socket cannot wait for them, so they are read ahead.
      ready().catch(() => undefined);
    },
    /** Settles when the server is saved, so the notice does not come back. */
    confirm: async (server: string) => {
      await (await store.promise).save(server);
      servers.add(server);
    },
  } satisfies ConfirmedServers & Record<string, unknown>;
}

export const clearTextServers = createClearTextServers();
