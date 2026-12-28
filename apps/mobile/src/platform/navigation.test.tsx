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

import { createStaticNavigation, DarkTheme, NavigationContainer } from "./navigation";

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
