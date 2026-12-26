import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { workspaceNotices } from "./workspace-notices.ts";

describe("workspaceNotices", () => {
  const notices = workspaceNotices(NodePath.join(import.meta.dirname, ".."));

  it("names the packages the app uses, also those behind another one, once each", () => {
    const names = notices.map(({ name }) => name);
    expect(names).toContain("@t3tools/client-runtime");
    expect(names).toContain("@t3tools/provider-core");
    expect(new Set(names).size).toBe(names.length);
  });

  it("leaves out what the app does not use", () => {
    expect(notices.map(({ name }) => name)).not.toContain("@t3tools/ssh");
  });

  it("gives the version only where the package has one", () => {
    expect(notices.find(({ name }) => name === "@t3tools/contracts")).toHaveProperty("version");
    expect(notices.find(({ name }) => name === "@t3tools/shared")).not.toHaveProperty("version");
  });
});
