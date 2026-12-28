import { createRequire } from "node:module";
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MenuAction } from "../../platform/menu";

vi.mock("./AppSymbol", () => ({ SymbolView: () => <i data-icon /> }));
vi.mock("./AppSymbol.android", () => ({
  SymbolView: () => <i data-icon />,
  isAppSymbolName: () => true,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ appearance: { baseFontSize: 16 }, themeVariables: {} }),
}));
vi.mock("../../features/settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 14, lineHeight: 20 }),
}));
vi.mock("./useControlTheme", () => ({
  useControlTheme: () => ({ colors: {}, colorScheme: "light", systemColorsActive: true }),
}));
vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));

vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));

// The bundler gives a drawing; Node would run the file.
createRequire(import.meta.url).extensions[".xml"] = (module) => {
  module.exports = { viewBox: "0 0 24 24", paths: [] };
};

const actions: MenuAction[] = [
  { id: "copy", title: "Copy", image: "doc.on.doc" },
  {
    id: "more",
    title: "More",
    image: "ellipsis",
    subactions: [{ id: "deep", title: "Deep", image: "doc.on.doc" }],
  },
];

// A press view that readers skip (`accessible={false}`) is no button for the web, and has the role none.
const PRESS_VIEW = ":is(button, bakenative-button)";

function render(node: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly report: ResizeObserverCallback) {}
      observe(target: Element) {
        const contentRect = target.getBoundingClientRect();
        this.report([{ target, contentRect } as ResizeObserverEntry], this);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  // jsdom lays nothing out, so the menu always finds itself at the window's corner.
  Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  document.getAnimations = () => [];
  Element.prototype.checkVisibility = () => true;
  const root = document.body.appendChild(document.createElement("div"));
  act(() => createRoot(root).render(node));
  const named = (role: string, name: string) =>
    [...root.querySelectorAll<HTMLElement>(`[role="${role}"], ${role}`)].filter(
      (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
    );
  return {
    press: async (node: Element | null | undefined) => {
      if (!node) throw new Error(`nothing to press in ${root.innerHTML}`);
      await act(async () => {
        node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        // The host tells a layout in a later frame.
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
    },
    button: (name: string) => named("button", name)[0],
    item: (name: string) => named("menuitem", name)[0],
    menus: () => root.querySelectorAll('[role="menu"]').length,
    /** What covers the page and closes a menu: a press view without name and content. */
    covers: () =>
      [...root.querySelectorAll(`${PRESS_VIEW}:not([aria-label])`)].filter(
        (node) => node.childElementCount === 0 && node.textContent === "",
      ),
  };
}

describe.each(["ios", "material"])("the menu of the %s look", (look) => {
  const load = async (items = actions) => {
    vi.resetModules();
    if (look === "material") vi.doMock("./MenuPopup", () => import("./MenuPopup.android"));
    else vi.doUnmock("./MenuPopup");
    const { AndroidAnchoredMenu } = await import("./AndroidAnchoredMenu.android");
    const { OverlayPortalHost } = await import("./OverlayPortal");
    const picked: string[] = [];
    function Page() {
      const [current, setCurrent] = useState(items);
      return (
        <AndroidAnchoredMenu
          actions={current}
          accessibilityLabel="Options"
          onPressAction={({ nativeEvent: { event } }) => {
            picked.push(event);
            if (!items.some((item) => item.id === event && item.attributes?.keepsMenuPresented))
              return;
            setCurrent((previous) =>
              previous.map((item) =>
                item.id === event ? { ...item, state: item.state === "on" ? "off" : "on" } : item,
              ),
            );
          }}
        >
          <i />
        </AndroidAnchoredMenu>
      );
    }
    const page = render(
      <>
        <Page />
        <OverlayPortalHost />
      </>,
    );
    await page.press(page.button("Options"));
    // On a busy machine the menu can open after the pause in `press`.
    await act(() => vi.waitFor(() => expect(page.menus()).toBe(1)));
    return { ...page, picked };
  };

  it("leaves nothing on the page after a press beside it", async () => {
    const page = await load();
    await page.press(page.covers().find((node) => node.closest(".bake-modal")));
    expect([page.menus(), page.covers().length]).toEqual([0, 0]);
  });

  it("picks an action once and closes, also when the press lands on the icon", async () => {
    const page = await load();
    await page.press(page.item("Copy")?.querySelector("[data-icon]") ?? page.item("Copy"));
    expect([page.picked, page.menus(), page.covers().length]).toEqual([["copy"], 0, 0]);
  });

  it("lets a reader pick several repeat days before choosing a preset", async () => {
    const attributes = { keepsMenuPresented: true };
    const page = await load([
      { id: "mon", title: "Monday", attributes },
      { id: "wed", title: "Wednesday", attributes },
      { id: "all", title: "Every day" },
    ]);
    await page.press(page.item("Monday"));
    expect([page.picked, page.menus()]).toEqual([["mon"], 1]);
    expect(page.item("Monday")?.querySelector("[data-icon]")).toBeTruthy();
    await page.press(page.item("Wednesday"));
    expect([page.picked, page.menus()]).toEqual([["mon", "wed"], 1]);
    expect(page.item("Monday")?.querySelector("[data-icon]")).toBeTruthy();
    expect(page.item("Wednesday")?.querySelector("[data-icon]")).toBeTruthy();
    await page.press(page.item("Monday"));
    expect(page.item("Monday")?.querySelector("[data-icon]")).toBeNull();
    expect(page.item("Wednesday")?.querySelector("[data-icon]")).toBeTruthy();
    await page.press(page.item("Every day"));
    expect([page.picked, page.menus(), page.covers().length]).toEqual([
      ["mon", "wed", "mon", "all"],
      0,
      0,
    ]);
  });

  it("keeps a selected trigger disabled when the menu takes over its button", async () => {
    vi.resetModules();
    if (look === "material") vi.doMock("./MenuPopup", () => import("./MenuPopup.android"));
    else vi.doUnmock("./MenuPopup");
    const { AndroidAnchoredMenu } = await import("./AndroidAnchoredMenu.android");
    const { OverlayPortalHost } = await import("./OverlayPortal");
    const { Pressable } = await import("../../platform/views");
    const { extractTriggerAccessibility } = await import("./menuTrigger");
    const trigger = (
      <Pressable accessibilityLabel="Unavailable" accessibilityState={{ selected: true }} disabled>
        <i />
      </Pressable>
    );
    expect(extractTriggerAccessibility(trigger).accessibilityState).toEqual({
      selected: true,
      disabled: true,
    });
    const page = render(
      <>
        <AndroidAnchoredMenu actions={actions}>{trigger}</AndroidAnchoredMenu>
        <OverlayPortalHost />
      </>,
    );
    await page.press(page.button("Unavailable"));
    expect([page.menus(), page.covers().length]).toEqual([0, 0]);
  });

  it("goes one level down for a press on the icon of a submenu", async () => {
    const page = await load();
    await page.press(page.item("More")?.querySelector("[data-icon]") ?? page.item("More"));
    await page.press(page.item("Deep"));
    expect([page.picked, page.menus()]).toEqual([["deep"], 0]);
  });
});

it("is one stop for the keyboard, also around a button", async () => {
  vi.resetModules();
  const { AndroidAnchoredMenu } = await import("./AndroidAnchoredMenu.android");
  const { Pressable } = await import("../../platform/views");
  render(
    <AndroidAnchoredMenu actions={actions}>
      <Pressable accessibilityRole="button" accessibilityLabel="Around">
        <i data-around />
      </Pressable>
    </AndroidAnchoredMenu>,
  );
  const buttons = [...document.querySelectorAll<HTMLElement>(PRESS_VIEW)].filter((node) =>
    node.querySelector("[data-around]"),
  );
  expect(buttons.map((node) => node.tabIndex)).toEqual([0, -1]);
});

it("runs the action and the menu of a split button once per press", async () => {
  vi.resetModules();
  const { SplitButton } = await import("./SplitButton.android");
  const ran: string[] = [];
  function Page() {
    const [count, setCount] = useState(0);
    return (
      <SplitButton
        label={`Send ${count}`}
        accessibilityLabel="Send"
        icon="paperplane"
        menuTitle="Other ways"
        actions={actions}
        onPress={() => {
          ran.push("send");
          setCount((current) => current + 1);
        }}
        onPressAction={(id) => ran.push(id)}
      />
    );
  }
  const page = render(<Page />);
  await page.press(page.button("Send")?.querySelector("[data-icon]"));
  expect(ran).toEqual(["send"]);
  await page.press(page.button("Other ways"));
  expect(page.menus()).toBe(1);
  await page.press(page.item("Copy"));
  expect([ran, page.menus()]).toEqual([["send", "copy"], 0]);
  await page.press(page.button("Other ways"));
  await page.press(page.covers().find((node) => node.closest(".bake-modal")));
  expect(page.menus()).toBe(0);
});

it("opens a row's menu for the right button of a mouse, without the row's own press", async () => {
  vi.resetModules();
  const { Menu } = await import("./Menu.android");
  const { OverlayPortalHost } = await import("./OverlayPortal");
  const { Pressable } = await import("../../platform/views");
  const pressed: string[] = [];
  const page = render(
    <>
      <Menu actions={actions} shouldOpenOnLongPress>
        <Pressable accessibilityLabel="Row" onPress={() => pressed.push("row")}>
          <i data-row />
        </Pressable>
      </Menu>
      <OverlayPortalHost />
    </>,
  );
  const row = document.querySelector("[data-row]");
  const mouse = (type: string, button: number) =>
    act(async () => {
      row?.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button }));
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
  await mouse("pointerdown", 0);
  await mouse("pointerup", 0);
  expect(page.menus()).toBe(0);
  await mouse("pointerdown", 2);
  await mouse("pointerup", 2);
  expect([page.menus(), pressed]).toEqual([1, []]);
});
