import type { LauncherShortcuts } from "../../../native/launcher-shortcuts/LauncherShortcuts.native";
import { NO_SUBSCRIPTION } from "./errors";

export interface Action {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly icon?: string | null;
  readonly params?: Record<string, unknown> | null;
}

export function launcherActions(
  native: Pick<LauncherShortcuts, "publish" | "onAction"> | null | undefined,
) {
  function addListener(listener: (action: Action) => void) {
    if (!native) return NO_SUBSCRIPTION;
    const remove = native.onAction((href) =>
      listener({
        id: href === "/new" ? "new-task" : "thread:" + href,
        title: "",
        params: { href },
      }),
    );
    return { remove };
  }

  async function setItems(items: Action[] = []): Promise<void> {
    if (!native) throw new Error("Launcher shortcuts are unavailable");
    await native.publish(
      items.map(({ id, title, params }) => {
        const href = params?.href;
        if (typeof href !== "string") throw new Error("Missing shortcut destination");
        return { id, title, href };
      }),
    );
  }
  return { addListener, setItems };
}
