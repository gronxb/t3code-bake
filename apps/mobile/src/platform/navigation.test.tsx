import {
  createNavigationContainerRef,
  createNavigatorFactory,
  StackRouter,
  useNavigationBuilder,
  useTheme,
} from "@react-navigation/core";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import { createStaticNavigation, DarkTheme, NavigationContainer, pathOfLink } from "./navigation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("gives its theme to every page", async () => {
  let seen: unknown;
  function Page() {
    const theme = useTheme();
    useLayoutEffect(() => {
      seen = theme;
    }, [theme]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <NavigationContainer theme={DarkTheme}>
        <Page />
      </NavigationContainer>,
    ),
  );
  expect(seen).toBe(DarkTheme);
  await act(async () => root.unmount());
});

const Page = () => null;
/** A stack that draws nothing. */
const createStack = createNavigatorFactory((props: Parameters<typeof useNavigationBuilder>[1]) => {
  const { NavigationContent } = useNavigationBuilder(StackRouter, props);
  return <NavigationContent>{null}</NavigationContent>;
});
const Navigation = createStaticNavigation(
  createStack({
    initialRouteName: "Home",
    screens: {
      Home: { screen: Page, linking: "" },
      Thread: { screen: Page, linking: "threads/:id" },
    },
  }) as unknown as Parameters<typeof createStaticNavigation>[0],
);
async function openApp(first: string | null) {
  let tell: (url: string) => void = () => {};
  const navigation = createNavigationContainerRef();
  const linking = {
    prefixes: ["app://"],
    config: { initialRouteName: "Home" },
    filter: (url: string) => !url.includes("ignored"),
    getInitialURL: async () => first,
    subscribe(listener: (url: string) => void) {
      tell = listener;
      return () => void (tell = () => {});
    },
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Navigation ref={navigation} linking={linking} />));
  return {
    link: (url: string) => act(async () => tell(url)),
    pages: () => {
      const state = navigation.getRootState();
      if (!state) throw new Error("Expected navigation root state");
      return state.routes.map(({ name, params }) => [name, params]);
    },
    close: () => act(async () => root.unmount()),
  };
}

it("opens the page of the link that started the app, over the first page", async () => {
  const app = await openApp("app://threads/one");
  expect(app.pages()).toEqual([
    ["Home", undefined],
    ["Thread", { id: "one" }],
  ]);
  await app.close();
});

it("opens the page of a link that arrives while the app runs", async () => {
  const app = await openApp(null);
  expect(app.pages()).toEqual([["Home", undefined]]);
  for (const other of ["else://threads/one", "app://threads/ignored", "app://nowhere/at/all"]) {
    await app.link(other);
    expect(app.pages()).toEqual([["Home", undefined]]);
  }
  await app.link("app://threads/two");
  expect(app.pages().at(-1)).toEqual(["Thread", expect.objectContaining({ id: "two" })]);
  await app.close();
});

it.each(["resolved", "rejected"])(
  "delivers links received during a %s launch in order",
  async (outcome) => {
    const first = Promise.withResolvers<string | null>();
    const navigation = createNavigationContainerRef();
    const root = createRoot(document.createElement("div"));
    const listeners = new Set<(url: string) => void>();
    const opened: string[] = [];
    const linking = {
      prefixes: ["threaddesk://"],
      getInitialURL: () => first.promise,
      subscribe(listener: (url: string) => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      getActionFromState(state: { routes: readonly { params?: object }[] }) {
        opened.push(String((state.routes.at(-1)?.params as { id?: string })?.id));
        if (opened.length === 1) send("during-dispatch");
        return undefined;
      },
    };
    const send = (id: string) => {
      for (const listener of listeners) listener("threaddesk://threads/" + id);
    };
    try {
      await act(async () => root.render(<Navigation ref={navigation} linking={linking} />));
      send("one");
      send("two");
      expect(opened).toEqual([]);
      await act(async () => {
        if (outcome === "resolved") first.resolve("threaddesk://threads/launch");
        else first.reject(new Error("launch unavailable"));
      });
      expect(opened).toEqual(["one", "two", "during-dispatch"]);
      expect(navigation.getCurrentRoute()?.params).toMatchObject({ id: "during-dispatch" });
      await act(async () => send("three"));
      expect(opened).toEqual(["one", "two", "during-dispatch", "three"]);
      expect(listeners.size).toBe(1);
    } finally {
      await act(async () => root.unmount());
    }
    expect(listeners.size).toBe(0);
  },
);

it("uses a complete hosted prefix and keeps the query of a thread link", () => {
  const prefixes = ["https://app.t3.codes", "threaddesk://"];
  expect(pathOfLink("https://app.t3.codes.example/threads/one", prefixes)).toBeNull();
  expect(pathOfLink("https://app.t3.codes/threads/one?prompt=x", prefixes)).toBe(
    "/threads/one?prompt=x",
  );
  expect(pathOfLink("threaddesk://threads/two", prefixes)).toBe("/threads/two");
});
