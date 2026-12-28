import { registerWebModule } from "@bake-native/core";
import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  StackActions,
  useNavigation,
  usePreventRemove,
  type NavigationAction,
} from "@react-navigation/core";
import { act, useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const platform = vi.hoisted(() => ({ target: "android" }));
vi.mock("./host-platform", () => ({
  get target() {
    return platform.target;
  },
}));
vi.mock("./views", () => ({
  View: (props: { children: ReactNode; style: CSSProperties[] }) => (
    <div style={Object.assign({}, ...props.style.filter(Boolean))}>{props.children}</div>
  ),
}));
vi.mock("@bake-native/react/ui", () => ({
  Header: ({ hidden }: { hidden: boolean }) => <i data-system-bar={hidden ? "hidden" : "shown"} />,
}));
vi.mock("../native/PageFrame", () => ({
  PageFrame: ({ children, onClose }: { children: ReactNode; onClose: (() => void) | null }) => (
    <>
      {onClose ? <button data-close onClick={onClose} /> : null}
      {children}
    </>
  ),
}));

import { createNativeStackNavigator, NativeStackView } from "./native-stack";
import {
  recordHomeFocus,
  recordHomeTransitionEnd,
  recordHomeTransitionStart,
  recordThreadFocus,
  runWhenHomeCovered,
  useHomeRouteVisible,
} from "../features/home/home-route-visibility";
import type { NativeStackNavigationOptions } from "./native-stack-types";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "./safe-area";

const hostEvent = (name: string, payload: string) => {
  const listeners = (globalThis as any).__bakeHostListeners as Map<
    string,
    Set<(id: string) => void>
  >;
  for (const listener of [...(listeners.get(name) ?? [])]) listener(payload);
};
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));

/** A host that owns its pages: it removes one first and tells the app afterwards, unless it is held. */
const host = {
  pages: [] as Array<{ id: string; template: string }>,
  held: new Set<string>(),
  stack(
    _stack: string,
    action: string,
    { key, template, on }: { key: string; template: string; on?: boolean },
  ) {
    if (action === "push" || action === "replace") {
      // Like the real hosts: without a page of its own on top, replace is a plain push.
      if (action === "replace") host.remove();
      host.pages.push({ id: key, template });
      setTimeout(() => hostEvent("BakeNativeScreen.entered", key));
    } else if (action === "pop") {
      setTimeout(host.remove);
    } else if (action === "reset") {
      host.pages = [];
      host.held.clear();
    } else if (action === "preventDismiss") {
      if (on) host.held.add(key);
      else host.held.delete(key);
    }
    return true;
  },
  // The stack without an id, which has the whole window.
  push: (key: string, template: string) => host.stack("", "push", { key, template }),
  replace: (key: string, template: string) => host.stack("", "replace", { key, template }),
  pop: () => host.stack("", "pop", { key: "", template: "" }),
  reset: () => host.stack("", "reset", { key: "", template: "" }),
  preventDismiss: (key: string, on: boolean) =>
    host.stack("", "preventDismiss", { key, template: "", on }),
  remove() {
    const page = host.pages.pop();
    if (page) hostEvent("BakeNativeScreen.popped", page.id);
  },
  /** Back by the user: a held page stays, and the app hears of the try. */
  back() {
    const page = host.pages.at(-1);
    if (page && host.held.has(page.id)) hostEvent("BakeNativeScreen.prevented", page.id);
    else host.remove();
  },
  /** BackHandler hears Escape here and the back key on Android; the host acts if nobody took it. */
  async backKey() {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => void window.dispatchEvent(event));
    if (!event.defaultPrevented) act(host.back);
    await settle();
  },
  async swipe() {
    act(host.back);
    await settle();
  },
};

const left = vi.fn();
const refused = vi.fn<(action: NavigationAction) => void>();
const Stack = createNativeStackNavigator<Record<string, undefined>>();
let container: HTMLElement;
let root: Root;
const theme = {
  dark: true,
  colors: {
    primary: "#ffffff",
    background: "#0a0a0a",
    card: "#111111",
    text: "#ffffff",
    border: "#222222",
    notification: "#ff0000",
  },
  fonts: {} as never,
};
let navigation: ReturnType<typeof createNavigationContainerRef<Record<string, undefined>>>;

function Form() {
  const { dispatch } = useNavigation();
  const [text, setText] = useState("");
  usePreventRemove(text !== "", ({ data }) => {
    refused(data.action);
    discard = () => dispatch(data.action);
  });
  type = setText;
  return <output id="form">{text}</output>;
}
let type: (text: string) => void;
let discard: () => void;

/** A page of the iOS look, which writes its buttons into the options of its bar. */
function WithButtons() {
  const shown = useNavigation();
  useLayoutEffect(() => shown.setOptions({ title: "Buttons" }), [shown]);
  return <p id="buttons" />;
}

async function open(names: string[], options: NativeStackNavigationOptions = {}) {
  navigation = createNavigationContainerRef<Record<string, undefined>>();
  act(() =>
    root.render(
      <BaseNavigationContainer
        theme={theme}
        ref={navigation}
        initialState={{ routes: names.map((name) => ({ name })) }}
      >
        <Stack.Navigator screenListeners={{ transitionEnd: left }}>
          <Stack.Screen name="Home">{() => <p id="home" />}</Stack.Screen>
          <Stack.Screen name="Form" component={Form} options={options} />
          <Stack.Screen name="WithButtons" component={WithButtons} />
          <Stack.Screen name="Above">{() => <p id="above" />}</Stack.Screen>
        </Stack.Navigator>
      </BaseNavigationContainer>,
    ),
  );
  await settle();
}
const routes = () => navigation.getRootState().routes.map((route) => route.name);
const form = () => container.querySelector("#form");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  registerWebModule("BakeNativeScreen", host);
  platform.target = "android";
  host.pages = [];
  host.held.clear();
  refused.mockReset();
  left.mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("pauses Home and clears its search once when a thread covers it", async () => {
  const covered = vi.fn();
  let visible: boolean | undefined;
  function Home() {
    const showing = useHomeRouteVisible();
    useLayoutEffect(() => {
      visible = showing;
    }, [showing]);
    return <p>Threads</p>;
  }
  navigation = createNavigationContainerRef<Record<string, undefined>>();
  act(() =>
    root.render(
      <BaseNavigationContainer theme={theme} ref={navigation}>
        <Stack.Navigator>
          <Stack.Screen
            name="Home"
            component={Home}
            listeners={({ navigation }) => ({
              transitionStart: ({ data }) => recordHomeTransitionStart(data.closing),
              transitionEnd: ({ data }) =>
                recordHomeTransitionEnd(data.closing, navigation.isFocused()),
              focus: recordHomeFocus,
            })}
          />
          <Stack.Screen name="Thread" listeners={{ focus: recordThreadFocus }}>
            {() => <p>Thread</p>}
          </Stack.Screen>
        </Stack.Navigator>
      </BaseNavigationContainer>,
    ),
  );
  await settle();
  expect(visible).toBe(true);
  runWhenHomeCovered(covered);
  act(() => navigation.dispatch(StackActions.push("Thread")));
  await settle();
  expect(routes()).toEqual(["Home", "Thread"]);
  expect(visible).toBe(false);
  expect(covered).toHaveBeenCalledOnce();
  await host.backKey();
  expect(visible).toBe(true);
  expect(covered).toHaveBeenCalledOnce();
});

it("asks a page with unsaved input before the host's back, and lets it go after Discard", async () => {
  await open(["Home", "Form"]);
  act(() => type("typed"));
  const page = form();

  await host.backKey();
  expect(refused).toHaveBeenCalledTimes(1);
  expect(routes()).toEqual(["Home", "Form"]);
  expect(form()).toBe(page);
  expect(page?.textContent).toBe("typed");

  act(() => discard());
  await settle();
  expect(routes()).toEqual(["Home"]);
  expect(form()).toBeNull();
  expect(host.pages).toHaveLength(0);
});

it("lets a page that slides away keep its own navigation", async () => {
  await open(["Home", "WithButtons"]);
  act(() => navigation.goBack());
  expect(container.querySelector("#buttons")).not.toBeNull();
  await settle();
  expect(container.querySelector("#buttons")).toBeNull();
  expect(routes()).toEqual(["Home"]);
});

it("leaves the host's back alone on a page without input", async () => {
  await open(["Home", "Form"]);
  await host.backKey();
  expect(refused).not.toHaveBeenCalled();
  expect(routes()).toEqual(["Home"]);
});

it("keeps a sheet that is busy, without a question", async () => {
  await open(["Home", "Form"], { presentation: "formSheet", gestureEnabled: false });
  await host.backKey();
  expect(refused).not.toHaveBeenCalled();
  expect(routes()).toEqual(["Home", "Form"]);
  expect(form()).not.toBeNull();
});

it("lets the back key close a full-screen page that has no gesture", async () => {
  await open(["Home", "Form"], { presentation: "fullScreenModal", gestureEnabled: false });
  await host.backKey();
  expect(routes()).toEqual(["Home"]);
});

it("lets only the page on top decide", async () => {
  await open(["Home", "Form"]);
  act(() => type("typed"));
  act(() => navigation.dispatch(StackActions.push("Above")));
  await settle();
  expect(host.pages).toHaveLength(2);

  await host.backKey();
  expect(refused).not.toHaveBeenCalled();
  expect(routes()).toEqual(["Home", "Form"]);

  await host.backKey();
  expect(refused).toHaveBeenCalledTimes(1);
  expect(form()?.textContent).toBe("typed");
});

it("holds the page itself with the host, and frees it again", async () => {
  platform.target = "ios";
  await open(["Home", "Form"]);
  const held = () => host.held.has(host.pages[0]!.id);
  expect(host.pages[0]?.template).toBe("iosFromRight");
  expect(held()).toBe(false);
  act(() => type("typed"));
  expect(held()).toBe(true);
  act(() => type(""));
  expect(held()).toBe(false);
});

it("closes the iOS back swipe of a page that has no gesture, without a question", async () => {
  platform.target = "ios";
  await open(["Home", "Form"], { presentation: "fullScreenModal", gestureEnabled: false });
  await host.swipe();
  expect(refused).not.toHaveBeenCalled();
  expect(routes()).toEqual(["Home", "Form"]);
});

it("asks at every swipe, and the page keeps its input", async () => {
  await open(["Home", "Form"]);
  act(() => type("typed"));
  const page = form();
  for (const times of [1, 2]) {
    await host.swipe();
    expect(refused).toHaveBeenCalledTimes(times);
    expect(routes()).toEqual(["Home", "Form"]);
    expect(host.pages).toHaveLength(1);
    expect(form()).toBe(page);
    expect(page?.textContent).toBe("typed");
  }

  act(() => discard());
  await settle();
  expect(routes()).toEqual(["Home"]);
  act(() => navigation.dispatch(StackActions.push("Form")));
  await settle();
  expect(form()?.textContent).toBe("");
});

it("goes on with the page below at the back after Discard", async () => {
  await open(["Home", "Above", "Form"]);
  act(() => type("typed"));
  await host.backKey();
  act(() => discard());
  await settle();
  expect(routes()).toEqual(["Home", "Above"]);
  await host.backKey();
  expect(refused).toHaveBeenCalledTimes(1);
  expect(routes()).toEqual(["Home"]);
  expect(container.querySelector("#home")).not.toBeNull();
  expect(host.pages).toHaveLength(0);
});

it("tells a page that it has left only when it is gone", async () => {
  await open(["Home", "Form"]);
  act(() => type("typed"));
  await host.swipe();
  expect(left).not.toHaveBeenCalled();
  act(() => type(""));
  await host.swipe();
  expect(routes()).toEqual(["Home"]);
  expect(left).toHaveBeenCalledTimes(1);
});

// regression: #59101 a thread tapped while native Back popped a card opened alone, with no Back
it("opens a page chosen while the host pops one with Home still under it", async () => {
  await open(["Home", "Form"]);
  const popped = host.pages.at(-1)!;
  host.pages.pop();
  act(() => navigation.dispatch(StackActions.replace("Above")));
  await settle();
  act(() => hostEvent("BakeNativeScreen.popped", popped.id));
  await settle();
  expect(routes()).toEqual(["Home", "Above"]);
  expect(host.pages).toHaveLength(1);
  expect(container.querySelector("#above")).not.toBeNull();
  await host.swipe();
  expect(routes()).toEqual(["Home"]);
  expect(host.pages).toHaveLength(0);
  expect(container.querySelector("#home")).not.toBeNull();
});

it("gives the workspace's stack a place in the first page of the stack that covers all", async () => {
  const state = { key: "stack-1", index: 0, preloadedRoutes: [] };
  const stack = (name: string, content: ReactNode, envelope = false) => (
    <NativeStackView
      state={{ ...state, routes: [{ key: name, name }] } as any}
      navigation={{}}
      descriptors={{ [name]: { options: {}, render: () => content } as any }}
      describe={() => undefined as never}
      presentationEnvelope={envelope}
      workspace={!envelope}
    />
  );
  act(() =>
    root.render(
      <BaseNavigationContainer theme={theme}>
        <Stack.Navigator>
          <Stack.Screen name="Host">
            {() => <div id="nested">{stack("workspace", stack("home", "Home"), true)}</div>}
          </Stack.Screen>
        </Stack.Navigator>
      </BaseNavigationContainer>,
    ),
  );
  await settle();
  const nested = container.querySelector("#nested")!;
  const places = [...nested.querySelectorAll("[id^=bn-]")].map((place) => place.id);
  expect(nested.textContent).toBe("Home");
  expect(places).toEqual(["bn-screen-0", "bn-tab-stack-1", "bn-root-stack-1"]);
});

it("draws a stack inside a page without the host's pages, and goes back in it first", async () => {
  const Inner = createNativeStackNavigator<Record<string, undefined>>();
  let push: () => void;
  const First = () => {
    const { dispatch } = useNavigation();
    push = () => dispatch(StackActions.push("Second"));
    return <p id="first" />;
  };
  const Sheet = () => (
    <Inner.Navigator>
      <Inner.Screen name="First" component={First} />
      <Inner.Screen name="Second">{() => <p id="second" />}</Inner.Screen>
    </Inner.Navigator>
  );
  navigation = createNavigationContainerRef<Record<string, undefined>>();
  act(() =>
    root.render(
      <BaseNavigationContainer
        theme={theme}
        ref={navigation}
        initialState={{ routes: [{ name: "Home" }, { name: "Sheet" }] }}
      >
        <Stack.Navigator>
          <Stack.Screen name="Home">{() => <p id="home" />}</Stack.Screen>
          <Stack.Screen name="Sheet" component={Sheet} />
        </Stack.Navigator>
      </BaseNavigationContainer>,
    ),
  );
  await settle();
  expect(container.querySelectorAll("[id^=bn-tab-]")).toHaveLength(1);

  act(() => push());
  await settle();
  expect(container.querySelector("#second")).not.toBeNull();
  expect(host.pages).toHaveLength(1);

  await host.backKey();
  expect(container.querySelector("#second")).toBeNull();
  expect(container.querySelector("#first")).not.toBeNull();
  expect(routes()).toEqual(["Home", "Sheet"]);

  await host.backKey();
  expect(routes()).toEqual(["Home"]);
});

it("hides UIKit's own bar on every page, as the app draws its bars", async () => {
  await open(["Home", "Form"]);
  expect(container.querySelector("[data-system-bar]")).toBeNull();
  platform.target = "ios";
  await open(["Home", "Form"]);
  expect(container.querySelectorAll('[data-system-bar="hidden"]')).toHaveLength(2);
});

it("gives the first page of a sheet a close button, also from a stack inside it", async () => {
  const close = () => container.querySelector<HTMLElement>("[data-close]");
  await open(["Home", "Form"], { presentation: "formSheet" });
  expect(container.querySelectorAll("[data-close]")).toHaveLength(1);
  act(() => close()!.click());
  await settle();
  expect(routes()).toEqual(["Home"]);

  await open(["Home", "Form"], { presentation: "formSheet", gestureEnabled: false });
  expect(close()).toBeNull();
  await open(["Home", "Form"]);
  expect(close()).toBeNull();

  const Inner = createNativeStackNavigator<Record<string, undefined>>();
  let push: () => void;
  const First = () => {
    const { dispatch } = useNavigation();
    push = () => dispatch(StackActions.push("Second"));
    return <p id="first" />;
  };
  const Sheet = () => (
    <Inner.Navigator>
      <Inner.Screen name="First" component={First} />
      <Inner.Screen name="Second">{() => <p id="second" />}</Inner.Screen>
    </Inner.Navigator>
  );
  navigation = createNavigationContainerRef<Record<string, undefined>>();
  act(() =>
    root.render(
      <BaseNavigationContainer
        theme={theme}
        key="nested"
        ref={navigation}
        initialState={{ routes: [{ name: "Home" }, { name: "Sheet" }] }}
      >
        <Stack.Navigator>
          <Stack.Screen name="Home">{() => <p id="home" />}</Stack.Screen>
          <Stack.Screen name="Sheet" component={Sheet} options={{ presentation: "formSheet" }} />
        </Stack.Navigator>
      </BaseNavigationContainer>,
    ),
  );
  await settle();
  const inner = () => container.querySelector("#first, #second")!.parentElement!;
  expect(inner().querySelector("[data-close]")).not.toBeNull();
  act(() => push());
  await settle();
  expect(inner().querySelector("[data-close]")).toBeNull();
  await host.backKey();
  act(() => inner().querySelector<HTMLElement>("[data-close]")!.click());
  await settle();
  expect(routes()).toEqual(["Home"]);
});

it("keeps each page clear of the camera of a turned phone once, also in a stack inside it", async () => {
  const Inner = createNativeStackNavigator<Record<string, undefined>>();
  const seen: object[] = [];
  function First() {
    seen.push(useSafeAreaInsets());
    return <p id="first" />;
  }
  const Sheet = () => (
    <Inner.Navigator>
      <Inner.Screen name="First" component={First} />
    </Inner.Navigator>
  );
  act(() =>
    root.render(
      <SafeAreaInsetsContext value={{ top: 0, right: 40, bottom: 21, left: 62 }}>
        <BaseNavigationContainer
          theme={theme}
          initialState={{ routes: [{ name: "Home" }, { name: "Sheet" }] }}
        >
          <Stack.Navigator>
            <Stack.Screen name="Home">{() => <p id="home" />}</Stack.Screen>
            <Stack.Screen name="Sheet" component={Sheet} />
          </Stack.Navigator>
        </BaseNavigationContainer>
      </SafeAreaInsetsContext>,
    ),
  );
  await settle();
  const sides = (id: string) => {
    const sum = { left: 0, right: 0 };
    for (let at = container.querySelector<HTMLElement>(id); at; at = at.parentElement) {
      sum.left += Number.parseFloat(at.style.paddingLeft) || 0;
      sum.right += Number.parseFloat(at.style.paddingRight) || 0;
    }
    return sum;
  };
  expect(sides("#home")).toEqual({ left: 62, right: 40 });
  expect(sides("#first")).toEqual({ left: 62, right: 40 });
  expect(seen.at(-1)).toEqual({ top: 0, right: 0, bottom: 21, left: 0 });
});

it("gives a page the theme's color, unless it is to let the page below through", async () => {
  act(() =>
    root.render(
      <BaseNavigationContainer
        theme={theme}
        initialState={{ routes: [{ name: "Home" }, { name: "Sheet" }] }}
      >
        <Stack.Navigator>
          <Stack.Screen name="Home">{() => <p id="home" />}</Stack.Screen>
          <Stack.Screen name="Sheet" options={{ contentStyle: { backgroundColor: "transparent" } }}>
            {() => <p id="sheet" />}
          </Stack.Screen>
        </Stack.Navigator>
      </BaseNavigationContainer>,
    ),
  );
  await settle();
  const colors = (id: string) => {
    const found: string[] = [];
    for (let at = container.querySelector<HTMLElement>(id); at; at = at.parentElement)
      if (at.style.backgroundColor) found.push(at.style.backgroundColor);
    return found;
  };
  expect(colors("#home")).toEqual(["rgb(10, 10, 10)"]);
  expect(colors("#sheet")).toEqual(["transparent"]);
});
