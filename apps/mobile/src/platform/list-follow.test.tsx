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

vi.mock("../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../features/settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: vi.fn(),
}));

vi.mock("@bake-native/react", async (original) => {
  const { useImperativeHandle, useLayoutEffect } = await import("react");
  return {
    ...(await original<object>()),
    // Without a size, which jsdom does not have.
    View: ({
      children,
      onLayout,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    }: {
      children?: ReactNode;
      onLayout?: (event: object) => void;
      onPointerDown?: React.PointerEventHandler;
      onPointerMove?: React.PointerEventHandler;
      onPointerUp?: React.PointerEventHandler;
      onPointerCancel?: React.PointerEventHandler;
    }) => {
      if (onLayout) host.onLayout = onLayout;
      return (
        <div {...{ onPointerDown, onPointerMove, onPointerUp, onPointerCancel }}>{children}</div>
      );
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
let place: HTMLElement;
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
  place = document.createElement("div");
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

function point(type: string, clientY: number, clientX = 0, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
  Object.assign(event, { pointerId, pointerType: "touch" });
  act(() => void place.firstElementChild!.dispatchEvent(event));
}

it.each(["pointerup", "pointercancel", "switch"])(
  "reports a vertical drag once and releases it on %s",
  async (finish) => {
    const calls: string[] = [];
    const render = (key: string) =>
      act(async () =>
        root.render(
          <LegendList
            dataKey={key}
            data={["a"]}
            renderItem={() => null}
            onScrollBeginDrag={({ nativeEvent }) =>
              calls.push("begin " + nativeEvent.contentOffset.y)
            }
            onScroll={({ nativeEvent }) => calls.push("scroll " + nativeEvent.contentOffset.y)}
            onScrollEndDrag={({ nativeEvent }) => calls.push("end " + nativeEvent.contentOffset.y)}
          />,
        ),
      );
    await render("first");
    await at(10);
    point("pointerdown", 40);
    point("pointermove", 60);
    await at(-5);
    await render("first");
    point("pointerup", 60, 0, 2);
    await at(-9);
    if (finish === "switch") await render("second");
    else point(finish, 64);
    await at(0);
    expect(calls).toEqual([
      "scroll 10",
      "begin 10",
      "scroll -5",
      "scroll -9",
      "end -9",
      "scroll 0",
    ]);
  },
);

it("recognizes a reversal at the top before the finger crosses its starting point", async () => {
  const begin = vi.fn();
  const end = vi.fn();
  await act(async () =>
    root.render(
      <LegendList
        data={["a", "b"]}
        renderItem={() => null}
        onScrollBeginDrag={begin}
        onScrollEndDrag={end}
      />,
    ),
  );
  await at(0);
  point("pointerdown", 40);
  point("pointermove", 80);
  await at(0);
  point("pointermove", 60);
  await at(20);
  point("pointerup", 60);
  expect(begin).toHaveBeenCalledTimes(1);
  expect(begin.mock.calls[0]![0].nativeEvent.contentOffset.y).toBe(0);
  expect(end).toHaveBeenCalledTimes(1);
  expect(end.mock.calls[0]![0].nativeEvent.contentOffset.y).toBe(20);
});

it("ignores scrolls without a live vertical drag", async () => {
  const begin = vi.fn();
  const end = vi.fn();
  await act(async () =>
    root.render(
      <LegendList
        data={[]}
        renderItem={() => null}
        onScrollBeginDrag={begin}
        onScrollEndDrag={end}
      />,
    ),
  );
  await at(100);
  point("pointerdown", 0);
  await at(80);
  point("pointermove", 1, 70);
  await at(60);
  point("pointermove", 2, 0);
  await at(50);
  point("pointerup", 1);
  point("pointerdown", 20);
  point("pointermove", 40);
  await at(50);
  point("pointercancel", 40);
  await at(0);
  expect(begin).not.toHaveBeenCalled();
  expect(end).not.toHaveBeenCalled();
});

it("closes swipe actions and gates swipes only during a reader's scroll and its settle period", async () => {
  const { useSwipeableScrollGate } = await import("../features/home/thread-swipe-actions");
  const { isListScrolling } = await import("../lib/list-scroll-activity");
  const close = vi.fn();
  function Sidebar() {
    const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
      onScrollBeginDrag: close,
    });
    return (
      <>
        <LegendList ref={list} data={["thread"]} renderItem={() => null} {...scrollGateHandlers} />
        <output>{String(swipeEnabled)}</output>
      </>
    );
  }
  await act(async () => root.render(<Sidebar />));
  await at(0);
  point("pointerdown", 100);
  point("pointermove", 80);
  await act(async () => list.current!.scrollToOffset({ offset: 20 }));
  await at(20);
  expect(close).not.toHaveBeenCalled();
  point("pointerup", 80);
  point("pointerdown", 90);
  point("pointermove", 70);
  await at(40);
  expect(close).toHaveBeenCalledTimes(1);
  expect(isListScrolling()).toBe(true);
  expect(place.querySelector("output")?.textContent).toBe("false");
  vi.useFakeTimers();
  try {
    point("pointerup", 70);
    act(() => vi.advanceTimersByTime(160));
    expect(isListScrolling()).toBe(false);
    expect(place.querySelector("output")?.textContent).toBe("true");
  } finally {
    vi.useRealTimers();
  }
});
