import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import type { MenuProps } from "./Menu.types";

type Props = Record<string, unknown> & { readonly children?: ReactNode };
const seen: { kind: string; props: Props }[] = [];

vi.mock("@bake-native/react/ui/swift-ui", () => {
  const part = (kind: string) => (props: Props) => {
    seen.push({ kind, props });
    return <div data-kind={kind}>{props.children}</div>;
  };
  return {
    BakeView: part("view"),
    Button: part("button"),
    Image: part("image"),
    Menu: Object.assign(part("menu"), { Label: part("label") }),
    Section: part("section"),
    Text: part("text"),
    Toggle: part("toggle"),
    disabled: (value: boolean) => ({ disabled: value }),
    tint: (color: string) => ({ tint: color }),
  };
});
vi.mock("./NativeThemeHost", () => ({
  NativeThemeHost: (props: Props) => {
    seen.push({ kind: "host", props });
    return <div>{props.children}</div>;
  },
}));
vi.mock("./Menu.android", () => ({
  Menu: (props: Props) => {
    seen.push({ kind: "drawn", props });
    return null;
  },
}));

const Trigger = (_: Props) => <i>Sort</i>;

async function menu(props: Partial<MenuProps>) {
  const { Menu } = await import("./Menu");
  seen.length = 0;
  const onPressAction = vi.fn();
  renderToStaticMarkup(
    <Menu actions={[{ id: "a", title: "A" }]} onPressAction={onPressAction} {...props}>
      {props.children ?? <Trigger accessibilityLabel="Sort by" />}
    </Menu>,
  );
  const all = (kind: string) => seen.filter((part) => part.kind === kind).map((p) => p.props);
  return { all, picked: () => onPressAction.mock.calls.map(([event]) => event.nativeEvent.event) };
}

it("names the menu after its label, then its trigger, then its title", async () => {
  expect((await menu({ accessibilityLabel: "Own", title: "T" })).all("menu")[0]?.label).toBe("Own");
  expect((await menu({ title: "T" })).all("menu")[0]?.label).toBe("Sort by");
  expect((await menu({ title: "T", children: <Trigger /> })).all("menu")[0]?.label).toBe("T");
});

it("does not open from a disabled trigger", async () => {
  const off = await menu({ children: <Trigger accessibilityLabel="Sort" disabled /> });
  expect(off.all("menu")[0]?.modifiers).toEqual([{ disabled: true }]);
  expect((await menu({})).all("menu")[0]?.modifiers).toEqual([{ disabled: false }]);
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
    [{ disabled: false }, { tint: "#f00" }],
    [{ disabled: true }],
  ]);
  expect(all("text").map((props) => props.children)).toEqual(["Two", "Second"]);
  expect(all("button").map((props) => props.role)).toEqual([undefined, "destructive", undefined]);
  expect(all("menu").map((props) => props.label)).toEqual(["Sort by", "More"]);
  (all("toggle")[0]?.onIsOnChange as (on: boolean) => void)(false);
  for (const button of all("button")) (button.onPress as () => void)();
  expect(picked()).toEqual(["on", "two", "gone", "deep"]);
});

it("leaves a long press and lines that the system cannot show to the drawn menu", async () => {
  expect((await menu({ shouldOpenOnLongPress: true })).all("drawn")).toHaveLength(1);
  const mixed = await menu({ actions: [{ id: "a", title: "A", state: "mixed" }] });
  expect(mixed.all("drawn")).toHaveLength(1);
  expect(mixed.all("menu")).toHaveLength(0);
});
