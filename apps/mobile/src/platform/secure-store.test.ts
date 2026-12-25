import { expect, it, vi } from "vite-plus/test";

const running: Array<{ key: string; end: (error?: Error) => void }> = [];

vi.mock("../../native/secure-storage/SecureStorage.native", () => ({
  SecureStorage: {
    setItem: (key: string) =>
      new Promise<void>((resolve, reject) => {
        running.push({ key, end: (error) => (error ? reject(error) : resolve()) });
      }),
  },
}));

import { setItemAsync } from "./secure-store";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("starts a write after the one before it, also when that one failed", async () => {
  const first = setItemAsync("a", "1");
  const second = setItemAsync("b", "2");
  await settle();
  expect(running.map((write) => write.key)).toEqual(["a"]);

  running[0]!.end(new Error("full"));
  await expect(first).rejects.toThrow("full");
  await settle();
  expect(running.map((write) => write.key)).toEqual(["a", "b"]);

  running[1]!.end();
  await second;
});
