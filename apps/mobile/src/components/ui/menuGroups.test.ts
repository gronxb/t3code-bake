import { expect, it } from "vite-plus/test";

import type { MenuAction } from "../../platform/menu";
import { menuGroups } from "./menuGroups";

const line = (id: string): MenuAction => ({ id, title: id });
const ids = (actions: MenuAction[]) =>
  menuGroups(actions).map((group) => group.map((action) => action.id));

it("keeps the lines of one level together, with a submenu as one line", () => {
  expect(ids([line("a"), { ...line("b"), subactions: [line("deep")] }])).toEqual([["a", "b"]]);
});

it("makes a group of an inline submenu, between the lines before and after it", () => {
  const inline = { title: "", displayInline: true, subactions: [line("b"), line("c")] };
  expect(ids([line("a"), inline, line("d")])).toEqual([["a"], ["b", "c"], ["d"]]);
});

it("leaves out hidden lines and groups without lines", () => {
  const hidden = { ...line("b"), attributes: { hidden: true } };
  expect(ids([line("a"), hidden, { title: "", displayInline: true, subactions: [] }])).toEqual([
    ["a"],
  ]);
});
