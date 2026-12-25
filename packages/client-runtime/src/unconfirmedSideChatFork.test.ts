import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { makeUnconfirmedSideChatForks } from "./unconfirmedSideChatFork.ts";

it("keeps a new fork across a restart when the old fork's removal lands late", async () => {
  const stored = new Map<string, string>();
  const removal = Promise.withResolvers<void>();
  const removals: Array<Promise<void>> = [];
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => {
      const removed = removal.promise.then(() => void stored.delete(key));
      removals.push(removed);
      return removed;
    },
  };
  const parent = {
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("parent"),
  };
  const started = { targetThreadId: ThreadId.make("old"), commandId: CommandId.make("old-fork") };
  const fork = { targetThreadId: ThreadId.make("new"), commandId: CommandId.make("new-fork") };

  const forks = makeUnconfirmedSideChatForks(() => storage);
  forks.write(parent, started);
  forks.readReusable(parent, () => ({ latestRun: {}, latestUserMessageAt: null }));
  forks.write(parent, fork);
  removal.resolve();
  await Promise.all(removals);

  const afterRestart = makeUnconfirmedSideChatForks(() => storage);
  expect(afterRestart.readReusable(parent, () => null)).toEqual(fork);
});

it("keeps cleared forks cleared across a restart when the first removal fails", async () => {
  const stored = new Map<string, string>();
  const firstRemoval = Promise.withResolvers<void>();
  const removed = Promise.withResolvers<void>();
  let removals = 0;
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: async (key: string) => {
      removals += 1;
      if (removals === 1) await firstRemoval.promise;
      stored.delete(key);
      removed.resolve();
    },
  };
  const parent = {
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("parent"),
  };
  const first = { targetThreadId: ThreadId.make("first"), commandId: CommandId.make("first-fork") };
  const second = {
    targetThreadId: ThreadId.make("second"),
    commandId: CommandId.make("second-fork"),
  };

  const forks = makeUnconfirmedSideChatForks(() => storage);
  forks.write(parent, first);
  forks.clear(parent, first.commandId);
  forks.write(parent, second);
  forks.clear(parent, second.commandId);
  firstRemoval.reject(new Error("delete failed"));
  await removed.promise;

  const afterRestart = makeUnconfirmedSideChatForks(() => storage);
  expect(afterRestart.readReusable(parent, () => null)).toBeNull();
});

const slowStorage = () => {
  const stored = new Map<string, string>();
  const log: Array<string> = [];
  const steps: Array<PromiseWithResolvers<void>> = [];
  const step = (name: string, run: () => void) => {
    log.push(name);
    const gate = Promise.withResolvers<void>();
    steps.push(gate);
    return gate.promise.then(run);
  };
  return {
    log,
    steps,
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => step("set", () => void stored.set(key, value)),
    removeItem: (key: string) => step("remove", () => void stored.delete(key)),
  };
};
const parent = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("parent"),
};
const fork = { targetThreadId: ThreadId.make("side"), commandId: CommandId.make("fork") };

it("tells when an asynchronous storage has the fork, and when it refused it", async () => {
  const storage = slowStorage();
  const forks = makeUnconfirmedSideChatForks(() => storage);
  let done = false;
  const first = forks.store(parent, fork).then(() => {
    done = true;
  });
  await Promise.resolve();
  expect(done).toBe(false);
  storage.steps[0]!.resolve();
  await first;
  expect(makeUnconfirmedSideChatForks(() => storage).readReusable(parent, () => null)).toEqual(
    fork,
  );

  const second = forks.store(parent, { ...fork, commandId: CommandId.make("again") });
  storage.steps[1]!.reject(new Error("storage is full"));
  await expect(second).rejects.toThrow("storage is full");

  const broken = makeUnconfirmedSideChatForks(() => {
    throw new Error("no storage");
  });
  await expect(broken.store(parent, fork)).rejects.toThrow("no storage");
});

it("removes a fork only after its slow write, so it cannot come back", async () => {
  const storage = slowStorage();
  const forks = makeUnconfirmedSideChatForks(() => storage);
  const written = forks.store(parent, fork);
  forks.clear(parent, fork.commandId);
  expect(storage.log).toEqual(["set"]);
  storage.steps[0]!.resolve();
  await expect.poll(() => storage.log).toEqual(["set", "remove"]);
  storage.steps[1]!.resolve();
  await written;
  expect(makeUnconfirmedSideChatForks(() => storage).readReusable(parent, () => null)).toBeNull();
});
