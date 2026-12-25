import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { useStartSideChat, type SideChatMessage } from "./useStartSideChat";

const mocks = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  setItem: vi.fn<(key: string, value: string) => Promise<void>>(),
  commands: {} as Record<string, ReturnType<typeof vi.fn>>,
  alert: vi.fn(),
  nextId: 0,
}));
vi.mock("../../platform/secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "device",
  getItem: (key: string) => mocks.stored.get(key) ?? null,
  setItemAsync: mocks.setItem,
  deleteItemAsync: async (key: string) => void mocks.stored.delete(key),
}));
vi.mock("gt-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("gt-react")>()),
  useGT: () => (text: string) => text,
  useMessages: () => (text: string) => text,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert, confirm: vi.fn() }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => `id-${++mocks.nextId}` }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: (atom: unknown) =>
      atom === "configs"
        ? new Map()
        : {
            archivedAt: null,
            runtimeMode: "full-access",
            title: "",
            latestRun: null,
            latestUserMessageAt: null,
          },
  },
}));
vi.mock("../../state/server", () => ({ environmentServerConfigsAtom: "configs" }));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { threadShellAtom: () => "shell" },
  threadEnvironment: {
    confirmSideChatTurn: "confirm",
    forkSideChat: "fork",
    delete: "delete",
    setRuntimeMode: "mode",
    startTurn: "turn",
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (name: string) => mocks.commands[name],
}));
vi.mock("../agent-awareness/remoteRegistration", () => ({
  armAgentAwarenessLiveActivityForLocalWork: vi.fn(),
}));
vi.mock("./threadForkNavigation", () => ({ waitForThreadShell: async () => true }));
vi.mock("./useOpenLinkedThread", () => ({ useOpenLinkedThread: () => vi.fn() }));

const source = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("parent"),
};
const message: SideChatMessage = {
  text: "Why?",
  attachments: [],
  draftAttachments: [],
  titleSeed: "Why?",
};
let root: Root;
let start: ReturnType<typeof useStartSideChat>;
function Host() {
  const startSideChat = useStartSideChat();
  return <button type="button" ref={() => void (start = startSideChat)} />;
}
const send = () =>
  start(source, message, {
    runtimeMode: "full-access",
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.stored.clear();
  mocks.alert.mockReset();
  mocks.setItem.mockReset().mockImplementation(async (key, value) => {
    mocks.stored.set(key, value);
  });
  for (const name of ["confirm", "fork", "delete", "mode", "turn"])
    mocks.commands[name] = vi.fn(async () => AsyncResult.success(null));
  root = createRoot(document.createElement("div"));
  act(() => root.render(<Host />));
});
afterEach(() => act(() => root.unmount()));

it("sends only after the fork and the message are stored", async () => {
  const gate = Promise.withResolvers<void>();
  mocks.setItem.mockImplementationOnce(() => gate.promise);
  const sent = send();
  await Promise.resolve();
  expect(mocks.commands.fork).not.toHaveBeenCalled();
  gate.resolve();
  await expect(sent).resolves.toBe(true);
  expect(mocks.commands.fork).toHaveBeenCalledOnce();
  expect(mocks.commands.turn).toHaveBeenCalledOnce();
});

it("sends nothing and tells the user when the device cannot store it", async () => {
  mocks.setItem.mockRejectedValueOnce(new Error("storage is full"));
  await expect(send()).resolves.toBe(false);
  expect(mocks.commands.fork).not.toHaveBeenCalled();
  expect(mocks.alert).toHaveBeenCalledOnce();

  mocks.setItem.mockImplementationOnce(async () => {});
  mocks.setItem.mockRejectedValueOnce(new Error("storage is full"));
  await expect(send()).resolves.toBe(false);
  expect(mocks.commands.turn).not.toHaveBeenCalled();
  expect(mocks.alert).toHaveBeenCalledTimes(2);
});

it("keeps the id of an unanswered fork when the device can store nothing more", async () => {
  const unanswered = AsyncResult.failure(Cause.die(new Error("the connection was lost")));
  mocks.commands.fork!.mockResolvedValue(unanswered);
  await send();
  mocks.setItem.mockRejectedValue(new Error("storage is full"));
  await send();
  await send();
  const ids = mocks.commands.fork!.mock.calls.map(([call]) => call.input.commandId);
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(1);
});
