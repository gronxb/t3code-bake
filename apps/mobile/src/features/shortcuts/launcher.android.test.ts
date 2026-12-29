import { expect, it } from "vite-plus/test";
import { buildShortcutActions, shortcutHref } from "./appShortcuts";
import { launcherActions } from "../../platform/absent/shortcut-action";

it("publishes the new task and escaped recent paths, then removes its listener", async () => {
  let published: unknown;
  let receive: (href: string) => void = () => {
    throw new Error("No listener");
  };
  let removed = 0;
  const launcher = launcherActions({
    async publish(items) {
      published = items;
    },
    onAction(listener) {
      receive = listener;
      return () => {
        removed++;
      };
    },
  });
  const actions = buildShortcutActions(
    [{ environmentId: "e/a", threadId: "x#y", title: "A" }],
    (() => "New task") as Parameters<typeof buildShortcutActions>[1],
  );
  await launcher.setItems(actions);
  expect(published).toEqual([
    { id: "new-task", title: "New task", href: "/new" },
    { id: "thread:/threads/e%2Fa/x%23y", title: "A", href: "/threads/e%2Fa/x%23y" },
  ]);
  const seen: unknown[] = [];
  const subscription = launcher.addListener((action) => seen.push(shortcutHref(action)));
  receive("/threads/e%2Fa/x%23y");
  expect(seen).toEqual(["/threads/e%2Fa/x%23y"]);
  subscription.remove();
  expect(removed).toBe(1);
});
