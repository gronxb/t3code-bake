/** @jsxImportSource react */
import {
  BakeView,
  Button,
  Menu as SwiftMenu,
  Section,
  Text,
  Toggle,
} from "@bake-native/react/ui/swift-ui";
import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { menuTree } from "./menuTree";
import type { MenuProps } from "./Menu.types";

function Host(): never {
  throw new Error("Unexpected theme host mount");
}
function DrawnMenu(): never {
  throw new Error("Unexpected mount");
}

type Props = Record<string, unknown> & { readonly children?: ReactNode };
const parts = {
  host: Host,
  menu: SwiftMenu,
  button: Button,
  text: Text,
  toggle: Toggle,
  drawn: DrawnMenu,
  view: BakeView,
};
const Trigger = (_: Props) => <i>Sort</i>;

async function menu(props: Partial<MenuProps>) {
  const onPressAction = vi.fn();
  const tree = menuTree(
    {
      actions: [{ id: "a", title: "A" }],
      onPressAction,
      ...props,
      children: props.children ?? <Trigger accessibilityLabel="Sort by" />,
    },
    Host,
    DrawnMenu,
  );
  function all(kind: keyof typeof parts) {
    const found: Props[] = [];
    function visit(node: ReactNode) {
      if (!isValidElement<Props>(node)) return;
      if (node.type === parts[kind]) found.push(node.props);
      Children.forEach(node.props.children, visit);
    }
    visit(tree);
    return found;
  }
  return { all, picked: () => onPressAction.mock.calls.map(([event]) => event.nativeEvent.event) };
}

it("names the menu after its label, then its trigger, then its title", async () => {
  expect((await menu({ accessibilityLabel: "Own", title: "T" })).all("menu")[0]?.label).toBe("Own");
  expect((await menu({ title: "T" })).all("menu")[0]?.label).toBe("Sort by");
  expect((await menu({ title: "T", children: <Trigger /> })).all("menu")[0]?.label).toBe("T");
});

it("does not open from a disabled trigger", async () => {
  const off = await menu({ children: <Trigger accessibilityLabel="Sort" disabled /> });
  expect(off.all("menu")[0]?.modifiers).toEqual([{ $type: "disabled", value: true }]);
  expect((await menu({})).all("menu")[0]?.modifiers).toEqual([{ $type: "disabled", value: false }]);
});

it("is as wide as its trigger, or as its box with `fill`", async () => {
  const own = await menu({});
  expect(own.all("host")[0]?.matchContents).toBe(true);
  expect(own.all("view")[0]?.style).toMatchObject({ alignSelf: "flex-start" });
  const row = await menu({ fill: true, style: { flex: 1 } });
  expect(row.all("host")[0]).toMatchObject({
    matchContents: { horizontal: false, vertical: true },
    style: { alignSelf: "stretch", flex: 1 },
  });
  expect(row.all("view")[0]?.style).not.toHaveProperty("alignSelf");
});

it("passes the merged trigger styles to the system host in caller order", async () => {
  const row = await menu({
    fill: true,
    style: [{ flex: 1, padding: 2 }, [false, { padding: 8, alignSelf: "center" }]],
  });
  expect(row.all("host")[0]?.style).toEqual({ flex: 1, padding: 8, alignSelf: "center" });
});

it("shows marks, second lines, submenus and colors, and tells the picked line", async () => {
  const { all, picked } = await menu({
    actions: [
      { id: "on", title: "On", state: "on", image: "circle.fill", imageColor: "#f00" },
      { id: "off", title: "Off", state: "off", attributes: { disabled: true } },
      { id: "two", title: "Two", subtitle: "Second", image: "star" },
      { id: "gone", title: "Delete", attributes: { destructive: true } },
      { id: "more", title: "More", subactions: [{ id: "deep", title: "Deep" }] },
    ],
  });
  expect(all("toggle")).toMatchObject([
    { label: "On", isOn: true, systemImage: "circle.fill" },
    { label: "Off", isOn: false },
  ]);
  expect(all("toggle").map((props) => props.modifiers)).toEqual([
    [
      { $type: "disabled", value: false },
      { $type: "tint", color: "#f00" },
    ],
    [{ $type: "disabled", value: true }],
  ]);
  expect(all("text").map((props) => props.children)).toEqual(["Two", "Second"]);
  expect(all("button").map((props) => props.role)).toEqual([undefined, "destructive", undefined]);
  expect(all("menu").map((props) => props.label)).toEqual(["Sort by", "More"]);
  const toggle = all("toggle").at(0);
  if (!toggle) throw new Error("Expected a toggle in the system menu");
  (toggle.onIsOnChange as (on: boolean) => void)(false);
  for (const button of all("button")) (button.onPress as () => void)();
  expect(picked()).toEqual(["on", "two", "gone", "deep"]);
});

it("leaves a long press and lines that the system cannot show to the drawn menu", async () => {
  expect((await menu({ shouldOpenOnLongPress: true })).all("drawn")).toHaveLength(1);
  const mixed = await menu({ actions: [{ id: "a", title: "A", state: "mixed" }] });
  expect(mixed.all("drawn")).toHaveLength(1);
  expect(mixed.all("menu")).toHaveLength(0);
});

it("distinguishes repeated section names and preserves keys when another group appears", () => {
  function keys(names: string[]) {
    const tree = menuTree(
      {
        children: <Trigger />,
        actions: names.map((title) => ({
          title,
          displayInline: true,
          subactions: [{ title: "Open" }],
        })),
      },
      Host,
      DrawnMenu,
    );
    const keys: Array<string | null> = [];
    function visit(node: ReactNode) {
      if (!isValidElement<Props>(node)) return;
      if (node.type === Section) keys.push(node.key);
      Children.forEach(node.props.children, visit);
    }
    visit(tree);
    return keys;
  }
  const pair = keys(["Files", "Files"]);
  expect(pair).toHaveLength(2);
  expect(pair[0]).not.toBe(pair[1]);
  expect(keys(["People", "Files", "Files"]).slice(1)).toEqual(pair);
});
