/** @jsxImportSource react */
import { registerWebModule } from "@bake-native/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { PdfOpenResult, PdfPages } from "../../../native/pdf-pages/PdfPages.native";
import Pdf from "./pdf-desktop-view";

const source = { uri: "file:///cache/sample.pdf" };
const opened = { documentId: 14, pages: 3, passwordRequired: false };

function viewer(open: PdfPages["open"] = async () => opened) {
  const host = {
    open: vi.fn(open),
    render: vi.fn(async (_handle: number, page: number, _size: number) => ({
      uri: "file:///cache/page-" + page + ".png",
      width: 320,
      height: 480,
    })),
    close: vi.fn(),
  } satisfies PdfPages;
  registerWebModule("PdfPages", host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  return { root, container, host };
}

afterEach(() => {
  registerWebModule("PdfPages", {});
  vi.unstubAllGlobals();
});

it("clamps the initial page and navigates without reopening the document", async () => {
  const { host, root, container } = viewer();
  try {
    await act(async () => root.render(<Pdf source={source} initialPage={99} />));
    expect(host.render).toHaveBeenCalledExactlyOnceWith(14, 2, 2048);
    expect(container.textContent).toContain("3 / 3");
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Previous page"]')!.click(),
    );
    expect(host.render).toHaveBeenLastCalledWith(14, 1, 2048);
    expect(container.textContent).toContain("2 / 3");
    expect(host.open).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
  expect(host.close).toHaveBeenCalledExactlyOnceWith(14);
});

it("closes an open that finishes after unmount without rendering", async () => {
  const late = Promise.withResolvers<PdfOpenResult>();
  const { host, root } = viewer(() => late.promise);
  await act(async () => root.render(<Pdf source={source} />));
  await act(async () => root.unmount());
  await act(async () => late.resolve(opened));
  expect(host.close).toHaveBeenCalledExactlyOnceWith(14);
  expect(host.render).not.toHaveBeenCalled();
});

it.each([undefined, "wrong"])("forwards the password challenge for %s", async (password) => {
  const { host, root } = viewer(async () => ({ passwordRequired: true, documentId: 0, pages: 0 }));
  const challenge = vi.fn();
  try {
    await act(async () =>
      root.render(<Pdf source={source} password={password} onPasswordRequired={challenge} />),
    );
    expect(challenge).toHaveBeenCalledExactlyOnceWith({ incorrect: password !== undefined });
    expect(host.render).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
  expect(host.close).not.toHaveBeenCalled();
});

it("ignores late page errors after switching documents and releases both handles", async () => {
  const { host, root, container } = viewer();
  const first = Promise.withResolvers<{ uri: string; width: number; height: number }>();
  const failed = vi.fn();
  host.render.mockReturnValueOnce(first.promise);
  try {
    await act(async () => root.render(<Pdf source={source} onError={failed} />));
    host.open.mockResolvedValueOnce({ ...opened, documentId: 15, pages: 7 });
    await act(async () =>
      root.render(<Pdf source={{ uri: "file:///cache/next.pdf" }} onError={failed} />),
    );
    expect(host.close).toHaveBeenCalledExactlyOnceWith(14);
    await act(async () => first.reject(new Error("old document closed")));
    expect(failed).not.toHaveBeenCalled();
    expect(container.textContent).toContain("1 / 7");
  } finally {
    await act(async () => root.unmount());
  }
  expect(host.close.mock.calls).toEqual([[14], [15]]);
});

it("reports a failed page once and closes its document", async () => {
  const { host, root } = viewer();
  const failed = vi.fn();
  host.render.mockRejectedValueOnce(new Error("unreadable page"));
  try {
    await act(async () => root.render(<Pdf source={source} onError={failed} />));
    expect(failed).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
  expect(host.close).toHaveBeenCalledExactlyOnceWith(14);
});

it("retires the displayed page while reopening the same file with another password", async () => {
  const { host, root, container } = viewer();
  const pending = Promise.withResolvers<PdfOpenResult>();
  const challenge = vi.fn();
  try {
    await act(async () => root.render(<Pdf source={source} password="first" />));
    expect(container.textContent).toContain("1 / 3");
    host.open.mockReturnValueOnce(pending.promise);
    await act(async () =>
      root.render(<Pdf source={source} password="next" onPasswordRequired={challenge} />),
    );
    expect(host.close).toHaveBeenCalledExactlyOnceWith(14);
    expect(container.textContent).not.toContain("1 / 3");
    expect(container.querySelector('[aria-label="Next page"]')).toBeNull();
    await act(async () => pending.resolve({ documentId: 0, pages: 0, passwordRequired: true }));
    expect(challenge).toHaveBeenCalledExactlyOnceWith({ incorrect: true });
    expect(container.textContent).not.toContain("1 / 3");
    expect(host.render).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
  expect(host.close).toHaveBeenCalledExactlyOnceWith(14);
});
