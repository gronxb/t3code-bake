import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { PullRequestCompletionSuggestions } from "./PullRequestCompletionSuggestions";

vi.mock("./PullRequestPresentation", () => ({ PullRequestAvatar: () => null }));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { children: ReactNode }) => children,
}));

it("inserts the clicked mention before blur can remove its button", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  const selected = vi.fn();
  function Editor() {
    const [open, setOpen] = useState(true);
    const onBlur = () => setOpen(false);
    return (
      <>
        <textarea defaultValue="@a" onBlur={onBlur} />
        {open && (
          <PullRequestCompletionSuggestions
            completions={{
              kind: "mention",
              candidates: [
                {
                  kind: "mention",
                  token: "@ada",
                  actor: { login: "ada", name: null, avatarUrl: null },
                },
              ],
              isLoading: false,
              failed: false,
              selection: undefined,
              onSelectionChange: () => {},
              onBlur,
              select: (candidate) => selected(candidate.token),
            }}
          />
        )}
      </>
    );
  }
  try {
    act(() => root.render(<Editor />));
    const field = page.querySelector("textarea")!;
    const button = page.querySelector("button")!;
    act(() => field.focus());
    // jsdom leaves the default pointer action (moving focus before click) to the caller.
    act(() => {
      const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
      if (button.dispatchEvent(down)) button.focus();
    });
    act(() => button.click());
    expect(selected.mock.calls).toEqual([["@ada"]]);
    expect(document.activeElement).toBe(field);
    act(() => field.blur());
    expect(page.querySelector("button")).toBeNull();
  } finally {
    act(() => root.unmount());
    page.remove();
    vi.unstubAllGlobals();
  }
});
