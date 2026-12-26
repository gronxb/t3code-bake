import { act, createRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

/** What the engine's list was given at each commit, in order. */
const commits: Array<{ rows: number; follows: boolean }> = [];
const host = { onScroll: (_event: object) => {}, scrollToEnd: vi.fn() };

vi.mock("@bake-native/react", async (original) => {
  const { useImperativeHandle, useLayoutEffect } = await import("react");
  return {
    ...(await original<object>()),
    // Without a size, which jsdom does not have.
    View: ({ children }: { children?: ReactNode }) => children,
    List: (props: any) => {
      useImperativeHandle(props.ref, () => ({ scrollToEnd: host.scrollToEnd }));
      useLayoutEffect(() => {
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
