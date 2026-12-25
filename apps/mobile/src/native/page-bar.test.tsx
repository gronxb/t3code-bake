import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

interface Mocked {
  readonly children?: ReactNode;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
  readonly onPress?: () => void;
}
interface MockedMenu extends Mocked {
  readonly actions: ReadonlyArray<{ readonly id: string }>;
  readonly onPressAction: (event: { readonly nativeEvent: { readonly event: string } }) => void;
}

vi.mock("gt-react", () => ({ useGT: () => (text: unknown) => String(text) }));
vi.mock("../platform/views", () => ({
  View: ({ children }: Mocked) => <div>{children}</div>,
  TextInput: () => null,
  Pressable: ({ children, disabled, accessibilityLabel, onPress }: Mocked) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("../platform/safe-area", async () => ({
  SafeAreaInsetsContext: (await import("react")).createContext(null),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../components/ui/AppText", () => ({ AppText: ({ children }: Mocked) => children }));
vi.mock("../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../components/ui/Menu", () => ({
  Menu: ({ children, actions, onPressAction }: MockedMenu) => (
    <div data-menu onDoubleClick={() => onPressAction({ nativeEvent: { event: actions[0]!.id } })}>
      {children}
    </div>
  ),
}));
vi.mock("../components/ui/useControlTheme", () => ({ useControlTheme: () => ({ colors: {} }) }));

import type { NativeStackHeaderItem } from "../platform/native-stack-types";
import {
  barGroups,
  barItemsWidth,
  barMenu,
  barSideWidths,
  pageBar,
  pageToolbar,
  type PageBarOptions,
  withClose,
} from "./page-bar";
import { PageWithBars } from "./PageBar";

const places = [
  "unstable_headerLeftItems",
  "unstable_headerRightItems",
  "unstable_headerToolbarItems",
] as const;

it.each(places)("updates the enabled state after permissions change in %s", (place) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const pressed = vi.fn();
  try {
    for (const disabled of [true, false, undefined, true]) {
      const items: NativeStackHeaderItem[] = [
        { type: "button", label: "Files", disabled, onPress: () => pressed("files") },
        {
          type: "menu",
          label: "Terminal",
          disabled,
          menu: {
            items: [{ type: "action", label: "Open terminal", onPress: () => pressed("terminal") }],
          },
        },
      ];
      const options: PageBarOptions = { title: "Thread", [place]: () => items };
      act(() =>
        root.render(
          <PageWithBars
            bar={pageBar(options, false)}
            toolbar={pageToolbar(options)}
            onBack={() => {}}
          >
            page
          </PageWithBars>,
        ),
      );
      const control = (label: string) =>
        container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
      expect(control("Files").disabled).toBe(disabled === true);
      expect(control("Terminal").disabled).toBe(disabled === true);
      pressed.mockReset();
      act(() => control("Files").click());
      const menu = container.querySelector("[data-menu]");
      act(() => void menu?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
      expect(pressed.mock.calls.flat()).toEqual(disabled ? [] : ["files", "terminal"]);
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("draws the first trailing item at the edge", () => {
  const button = (label: string) => ({ type: "button", label });
  const bar = pageBar(
    { unstable_headerRightItems: () => [button("Edge"), button("Next to the title")] },
    false,
  );
  expect(bar?.trailing.map((item) => item.key)).toEqual([
    "button:Next to the title",
    "button:Edge",
  ]);
});

it("runs the line that was chosen, also inside a submenu, and none that is disabled", () => {
  const run = vi.fn();
  const menu = barMenu([
    { type: "action", label: "Hidden", hidden: true, onPress: () => run("hidden") },
    { type: "action", label: "Off", disabled: true, onPress: () => run("off") },
    {
      type: "submenu",
      label: "More",
      items: [{ type: "action", label: "Deep", onPress: () => run("deep") }],
    },
  ]);
  expect(menu.actions.map((action) => action.title)).toEqual(["Off", "More"]);
  menu.onSelect(menu.actions[0]!.id!);
  expect(run).not.toHaveBeenCalled();
  menu.onSelect(menu.actions[1]!.subactions![0]!.id!);
  expect(run).toHaveBeenCalledExactlyOnceWith("deep");
});

it("has a way back only over another page, and no bar where the page has none", () => {
  expect(pageBar({ title: "Page" }, true)?.hasBack).toBe(true);
  expect(pageBar({ title: "Page" }, false)?.hasBack).toBe(false);
  expect(pageBar({ title: "Page", headerBackVisible: false }, true)?.hasBack).toBe(false);
  expect(pageBar({ title: "Page", headerShown: false }, true)).toBeNull();
});

it("closes a sheet from its bar, unless the bar starts with a button of its own", () => {
  const close = vi.fn();
  const [added, ...rest] = withClose(pageBar({ title: "Sheet" }, false)!, "Close", close).leading;
  expect(rest).toEqual([]);
  expect(added).toMatchObject({ kind: "button", label: "Close", icon: "xmark" });
  if (added?.kind === "button") added.onPress();
  expect(close).toHaveBeenCalledOnce();

  const pushed = pageBar({ title: "Page" }, true)!;
  expect(withClose(pushed, "Close", close)).toBe(pushed);
  const own = pageBar(
    {
      title: "Sheet",
      unstable_headerLeftItems: () => [{ type: "button", label: "Cancel", onPress: () => {} }],
    },
    false,
  )!;
  expect(withClose(own, "Close", close)).toBe(own);
});

it("keeps room for the buttons on both sides of a long title", () => {
  const button = (label: string): NativeStackHeaderItem => ({
    type: "button",
    label,
    onPress: () => {},
  });
  const bar = pageBar(
    {
      title: "A title that is longer than the bar",
      unstable_headerLeftItems: () => [button("Files")],
      unstable_headerRightItems: () => [button("More")],
    } as PageBarOptions,
    true,
  )!;
  expect(barSideWidths(bar)).toEqual({ leading: 88, trailing: 44 });
  expect(barItemsWidth(bar)).toBe(88 + 44 + 32);
});

it("puts neighbours on one glass only when both share it", () => {
  const item = (label: string, more: object = {}) => ({ type: "button", label, ...more });
  const bar = pageBar(
    {
      unstable_headerLeftItems: () => [
        item("Terminal"),
        item("Git", { sharesBackground: true }),
        item("Search", { sharesBackground: false }),
        item("Files"),
        { type: "spacing", spacing: 8 },
        item("More"),
        item("Save", { variant: "prominent" }),
      ],
    },
    false,
  )!;
  expect(
    barGroups(bar.leading).map((group) =>
      group.map((one) => ("label" in one ? one.label : "space")),
    ),
  ).toEqual([["Terminal", "Git"], ["Search"], ["Files"], ["space"], ["More"], ["Save"]]);
});
