import { createTimelineLayout } from "@bake-native/core/host";
import type { ListProps } from "@bake-native/react";
import { act, createRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

/** What the engine's list was given at each commit, in order. */
const commits: Array<{ rows: number; follows: boolean }> = [];
const host = {
  scrollToOffset: (_options: { offset: number }) => {},
  onLayout: (_event: object) => {},
  sync: (_props: ListProps<unknown>) => {},
  onScroll: (_event: object) => {},
  scrollToEnd: vi.fn(),
};

vi.mock("@bake-native/react", async (original) => {
  const { useImperativeHandle, useLayoutEffect } = await import("react");
  return {
    ...(await original<object>()),
    // Without a size, which jsdom does not have.
    View: ({
      children,
      onLayout,
    }: {
      children?: ReactNode;
      onLayout?: (event: object) => void;
    }) => {
      if (onLayout) host.onLayout = onLayout;
      return children;
    },
    List: (props: any) => {
      useImperativeHandle(props.ref, () => ({
        scrollToEnd: host.scrollToEnd,
        scrollToOffset: host.scrollToOffset,
      }));
      useLayoutEffect(() => {
        host.sync(props);
        host.onScroll = props.onScroll;
        commits.push({
          rows: props.data.filter((row: { kind: string }) => row.kind === "item").length,
          follows: props.stickyToBottom,
        });
      });
      return null;
    },
  };
});

const { LegendList } = await import("./list");
type ListRef = import("./list").LegendListRef;

const list = createRef<ListRef>();
let root: Root;
let setRows: (rows: ReadonlyArray<string>) => void;
let setWanted: (wanted: boolean) => void;

function Feed() {
  const [rows, changeRows] = useState<ReadonlyArray<string>>(["a", "b", "c"]);
  const [wanted, changeWanted] = useState(true);
  setRows = changeRows;
  setWanted = changeWanted;
  return (
    <LegendList
      ref={list}
      data={rows}
      keyExtractor={(row: string) => row}
      renderItem={() => null}
      maintainScrollAtEnd={wanted}
    />
  );
}

const VIEW = 500;
const at = (scrollOffset: number, contentHeight = 1500) =>
  act(async () =>
    host.onScroll({
      scrollOffset,
      contentHeight,
      viewportHeight: VIEW,
      isAtEnd: contentHeight - VIEW - scrollOffset <= 24,
    }),
  );
const open = () =>
  act(async () => {
    list.current!.anchorVisibleContent({ key: "b" });
    setRows(["a", "b", "b1", "c"]);
  });
const last = () => commits.at(-1)!;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const place = document.createElement("div");
  root = createRoot(place);
  await act(async () => root.render(<Feed />));
  await at(1000);
  commits.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.sync = () => {};
  host.scrollToOffset = () => {};
  host.scrollToEnd.mockClear();
  vi.unstubAllGlobals();
});

describe("a list that goes along with its end", () => {
  it("starts with it", async () => {
    await act(async () => setRows(["a", "b", "c", "d"]));
    expect(commits.every((commit) => commit.follows)).toBe(true);
  });

  it.each([
    ["at its end", 1000],
    ["scrolled up", 300],
  ])("lets go in a commit of its own before the new row comes, %s", async (_where, offset) => {
    await at(offset);
    commits.length = 0;
    await open();
    expect(commits[0]).toEqual({ rows: 3, follows: false });
    expect(last()).toEqual({ rows: 4, follows: false });
    // Letting go scrolls nothing itself.
    expect(host.scrollToEnd).not.toHaveBeenCalled();
  });

  it("comes back when the row that was opened at the end is closed, without a scroll", async () => {
    await open();
    // The host may report the old place before the new row has come.
    await at(1000);
    expect(last().follows).toBe(false);
    await act(async () => list.current!.setItemSize("b1", { height: 28 }));
    expect(last().follows).toBe(false);
    await act(async () => setRows(["a", "b", "c"]));
    expect(last()).toEqual({ rows: 3, follows: true });
  });

  it("stays let go when a row is opened and closed away from the end", async () => {
    await at(300);
    await open();
    await act(async () => setRows(["a", "b", "c"]));
    expect(last()).toEqual({ rows: 3, follows: false });
  });

  it("comes back at the end itself, not near it", async () => {
    await open();
    await at(900, 1600);
    await at(1080, 1600);
    expect(last().follows).toBe(false);
    await at(1100, 1600);
    expect(last().follows).toBe(true);
  });

  it("comes back at once when the app goes to the end", async () => {
    await open();
    await act(async () => void list.current!.scrollToEnd({ animated: false }));
    expect(last().follows).toBe(true);
  });

  it("comes back on arrival when the way to the end is animated", async () => {
    await at(300);
    await open();
    await act(async () => void list.current!.scrollToEnd({ animated: true }));
    await at(600, 1600);
    expect(last().follows).toBe(false);
    // The answer grew by 20 on the way.
    await at(1100, 1620);
    expect(last().follows).toBe(true);
  });

  it("is no longer at its end when an answer grows below without a scroll", async () => {
    const state = list.current!.getState();
    const told: boolean[] = [];
    const stop = state.listen("isAtEnd", (value: boolean) => told.push(value));
    await open();
    await act(async () => list.current!.setItemSize("b1", { height: 300 }));
    expect(state.isAtEnd).toBe(false);
    expect(state.isFollowingEnd).toBe(false);
    expect(told).toEqual([false]);
    // The way back is a scroll, not a jump: the list goes along again on arrival.
    await act(async () => void list.current!.scrollToEnd({ animated: true }));
    expect(last().follows).toBe(false);
    await at(1300, 1800);
    expect(last().follows).toBe(true);
    expect(state.isAtEnd).toBe(true);
    stop();
  });

  it("stays at its end while it goes along with an answer", async () => {
    const state = list.current!.getState();
    await act(async () => list.current!.setItemSize("c", { height: 900 }));
    expect(state.isAtEnd).toBe(true);
    expect(state.distanceFromEnd).toBe(0);
  });

  it("only gives a position when it shall not hold", async () => {
    await act(async () => {
      expect(list.current!.anchorVisibleContent({ key: "b", hold: false })?.key).toBe("b");
    });
    expect(commits).toEqual([]);
  });

  it("does not throw a list to its end that the app moved elsewhere meanwhile", async () => {
    await act(async () => setWanted(false));
    await at(300);
    await act(async () => setWanted(true));
    expect(last().follows).toBe(false);
    await at(1000);
    expect(last().follows).toBe(true);
  });
});

it.each([
  { offset: 980, gradual: false },
  { offset: 300, gradual: false },
  { offset: 0, gradual: false },
  { offset: 0, gradual: true },
])(
  "keeps the reader at $offset through streaming, appends and prepended history (gradual: $gradual)",
  async ({ offset, gradual }) => {
    const layout = createTimelineLayout();
    host.scrollToOffset = ({ offset }) => layout.scrollToOffset(offset);
    host.sync = (props) =>
      layout.syncConfig({
        data: props.data,
        keyExtractor: props.keyExtractor,
        estimatedHeight: props.estimatedItemHeight,
        dynamic: true,
        stickyToBottom: props.stickyToBottom,
        alignToEnd: props.alignToEnd,
      });
    const rows = Array.from({ length: 13 }, (_, i) => String(i));
    const render = () =>
      act(async () =>
        root.render(
          <LegendList
            ref={list}
            dataKey="chat"
            data={[...rows]}
            keyExtractor={(row) => row}
            renderItem={() => null}
            ListHeaderComponent={<div />}
            ListFooterComponent={<div />}
            initialScrollAtEnd
            alignItemsAtEnd
            maintainVisibleContentPosition
            maintainScrollAtEnd
            maintainScrollAtEndThreshold={0}
          />,
        ),
      );
    await render();
    layout.setViewport(VIEW);
    const scroll = (y: number) => act(async () => host.onScroll(layout.onUserScroll(y)));
    await scroll(1000);
    if (gradual) await scroll(980);
    await scroll(offset);
    layout.measureRow(13, "item:12", 180);
    await act(async () => list.current!.setItemSize("12", { width: 320, height: 180 }));
    expect(list.current!.getState().isAtEnd).toBe(false);
    expect(layout.scrollY).toBe(offset);
    rows.push("incoming");
    await render();
    expect(layout.scrollY).toBe(offset);
    rows.unshift("earliest", "older");
    await render();
    expect(layout.scrollY).toBe(offset + 200);
    await scroll(layout.maxScroll());
    rows.push("latest");
    await render();
    expect(layout.scrollY).toBe(layout.maxScroll());
  },
);

it("only reports readiness for the active thread after a switch before the first frame", async () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(++id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  const ready: string[] = [];
  for (const thread of ["old", "new"]) {
    await act(async () =>
      root.render(
        <LegendList
          dataKey={thread}
          data={[thread]}
          renderItem={() => null}
          onReady={() => ready.push(thread)}
        />,
      ),
    );
    await act(async () => host.onLayout({ nativeEvent: { layout: { height: VIEW } } }));
  }
  for (const callback of frames.values()) callback(0);
  expect(ready).toEqual(["new"]);
});
