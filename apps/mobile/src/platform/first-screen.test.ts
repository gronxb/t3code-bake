import { expect, it, vi } from "vite-plus/test";

const read = vi.hoisted(() => vi.fn());

vi.mock("@bake-native/react", async (original) => ({
  ...(await original<typeof import("@bake-native/react")>()),
  Platform: { OS: "ios" },
}));
vi.mock("../../native/app-info/AppInfo.native", () => ({
  AppInfo: {
    get osVersion() {
      read();
      return "26.4.1";
    },
  },
}));

// The build draws the first screen where there is no device, and stops when something reads it.
it("loads what the first screen imports without asking the device", async () => {
  await import("./views");
  const { Platform } = await import("./host-platform");
  expect(read).not.toHaveBeenCalled();
  expect(Platform.Version).toBe("26.4.1");
  expect(read).toHaveBeenCalledOnce();
});
