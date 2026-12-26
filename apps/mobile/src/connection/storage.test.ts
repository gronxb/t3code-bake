import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

vi.mock("../platform/host-platform", () => ({
  Platform: { OS: "ios" },
}));

vi.mock("../platform/secure-store", () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import { CONNECTION_CATALOG_KEY, LEGACY_CONNECTIONS_KEY, make } from "./catalog-store";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import {
  registerConnectionInCatalog,
  removeConnectionFromCatalog,
} from "@t3tools/client-runtime/platform";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as MobileSecureStorage from "../persistence/mobile-secure-storage";

function makeStorage(initial: Readonly<Record<string, string>>) {
  const values = new Map(Object.entries(initial));
  const deleted: Array<string> = [];
  const storage = MobileSecureStorage.MobileSecureStorage.of({
    getItem: (key) => Effect.sync(() => values.get(key) ?? null),
    setItem: (key, value) =>
      Effect.sync(() => {
        values.set(key, value);
      }),
    removeItem: (key) =>
      Effect.sync(() => {
        deleted.push(key);
        values.delete(key);
      }),
  });
  return { deleted, storage, values };
}

describe("mobile connection catalog storage", () => {
  it.effect("falls back to valid legacy data when the current catalog is corrupt", () =>
    Effect.gen(function* () {
      const memory = makeStorage({
        [CONNECTION_CATALOG_KEY]: "{not-json",
        [LEGACY_CONNECTIONS_KEY]: JSON.stringify({
          connections: [
            {
              environmentId: "legacy-environment",
              environmentLabel: "Legacy",
              pairingUrl: "https://legacy.example.test/pair",
              displayUrl: "https://legacy.example.test",
              httpBaseUrl: "https://legacy.example.test",
              wsBaseUrl: "wss://legacy.example.test",
              bearerToken: "legacy-token",
              authenticationMethod: "bearer",
            },
          ],
        }),
      });
      const catalog = yield* make({ usesConnect: false }).pipe(
        Effect.provideService(MobileSecureStorage.MobileSecureStorage, memory.storage),
      );

      expect((yield* catalog.read).targets).toHaveLength(1);
      expect(memory.deleted).toEqual([CONNECTION_CATALOG_KEY, LEGACY_CONNECTIONS_KEY]);

      yield* catalog.update((document) => document);
      expect(memory.values.has(CONNECTION_CATALOG_KEY)).toBe(true);
      expect(memory.values.has(LEGACY_CONNECTIONS_KEY)).toBe(false);
    }),
  );

  it.effect.each([
    { usesConnect: false, left: false },
    { usesConnect: true, left: true },
  ])("removes its entry with the last server ($usesConnect)", ({ usesConnect, left }) =>
    Effect.gen(function* () {
      const memory = makeStorage({});
      const catalog = yield* make({ usesConnect }).pipe(
        Effect.provideService(MobileSecureStorage.MobileSecureStorage, memory.storage),
      );
      const add = (id: string) => {
        const server = {
          environmentId: EnvironmentId.make(id),
          connectionId: `bearer:${id}`,
          label: id,
        };
        return catalog.update((document) =>
          registerConnectionInCatalog(
            document,
            new BearerConnectionRegistration({
              target: new BearerConnectionTarget(server),
              profile: new BearerConnectionProfile({
                ...server,
                httpBaseUrl: "https://one.example.test/",
                wsBaseUrl: "wss://one.example.test/",
              }),
              credential: new BearerConnectionCredential({ token: "made-up" }),
            }),
          ),
        );
      };
      const remove = (id: string) =>
        catalog.update((document) => removeConnectionFromCatalog(document, EnvironmentId.make(id)));

      yield* add("one");
      yield* add("two");
      yield* remove("one");
      expect(memory.values.get(CONNECTION_CATALOG_KEY)).toContain("bearer:two");
      yield* remove("two");
      expect(memory.values.has(CONNECTION_CATALOG_KEY)).toBe(left);
      expect(memory.values.get(CONNECTION_CATALOG_KEY) ?? "").not.toContain("made-up");
      expect((yield* catalog.read).targets).toHaveLength(0);
    }),
  );
});
