import { describe, expect, it } from "vite-plus/test";

import type { MenuAction } from "../../platform/menu";
import { systemMenuSections, systemMenuShows } from "./systemMenu";

const line = (id: string, more: Partial<MenuAction> = {}): MenuAction => ({
  id,
  title: id,
  ...more,
});

describe("systemMenuShows", () => {
  it.each<[string, MenuAction, boolean]>([
    ["a plain line", line("a", { image: "trash", attributes: { destructive: true } }), true],
    ["a mark", line("a", { state: "on" }), true],
    ["a second line of text", line("a", { subtitle: "b" }), true],
    ["a mark and a second line", line("a", { state: "off", subtitle: "b" }), false],
    ["a mixed mark", line("a", { state: "mixed" }), false],
    [
      "a line that keeps the menu open",
      line("a", { attributes: { keepsMenuPresented: true } }),
      false,
    ],
    ["a submenu", line("a", { subactions: [line("b")] }), true],
    ["a submenu with a second line", line("a", { subtitle: "c", subactions: [line("b")] }), false],
    [
      "a mixed mark in a submenu",
      line("a", { subactions: [line("b", { state: "mixed" })] }),
      false,
    ],
    ["a hidden mixed mark", line("a", { state: "mixed", attributes: { hidden: true } }), true],
  ])("%s", (_, action, shown) => {
    expect(systemMenuShows([line("first"), action])).toBe(shown);
  });
});

describe("systemMenuSections", () => {
  const ids = (actions: MenuAction[], title?: string) =>
    systemMenuSections(actions, title).map((section) => [
      section.title,
      section.actions.map((action) => action.id),
    ]);

  it("puts the menu's title over the first lines", () => {
    expect(ids([line("a"), line("b", { subactions: [line("deep")] })], "Sort")).toEqual([
      ["Sort", ["a", "b"]],
    ]);
  });

  it("makes a section with its own title of an inline submenu", () => {
    const inline = { title: "Group", displayInline: true, subactions: [line("b"), line("c")] };
    expect(ids([line("a"), inline, line("d")])).toEqual([
      [undefined, ["a"]],
      ["Group", ["b", "c"]],
      [undefined, ["d"]],
    ]);
  });

  it("leaves out hidden lines and sections without lines", () => {
    const hidden = line("b", { attributes: { hidden: true } });
    expect(
      ids([line("a"), hidden, { title: "", displayInline: true, subactions: [hidden] }]),
    ).toEqual([[undefined, ["a"]]]);
  });
});
