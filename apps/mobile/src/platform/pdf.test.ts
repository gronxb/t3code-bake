import { expect, it, vi } from "vite-plus/test";
import { pdfInitialPage } from "../lib/pdfNavigation";
import { pdfReader } from "./pdf-reader";
it("passes the local PDF, initial page and rendering options to the native reader", () => {
  expect(pdfReader.name).toBe("PdfReader");
  const props = {
    source: { uri: "file:///cache/a%23b.pdf" },
    initialPage: 3,
    password: "example",
    enableDoubleTapZoom: true,
    enableAnnotationRendering: true,
  };
  expect(pdfReader.serializePayload?.(props)).toEqual({
    uri: props.source.uri,
    initialPage: 3,
    password: "example",
    doubleTapZoom: true,
    annotations: true,
  });
});

it("keeps a rejected password, a link tap and a rendering failure distinct", () => {
  const props = {
    source: { uri: "file:///one.pdf" },
    onPasswordRequired: vi.fn(),
    onLinkPress: vi.fn(),
    onError: vi.fn(),
  };
  const send = (type: string, detail: Record<string, unknown>) =>
    pdfReader.onEvent?.({ type, detail, nativeEvent: null }, props);
  send("passwordRequired", { incorrect: true });
  expect(props.onPasswordRequired).toHaveBeenCalledWith({ incorrect: true });
  expect(props.onError).not.toHaveBeenCalled();
  send("linkPress", { url: "../guide" });
  expect(props.onLinkPress).toHaveBeenCalledWith({ url: "../guide" });
  send("error", {});
  expect(props.onError).toHaveBeenCalledOnce();
});

it.each([
  ["#page=8", 7],
  ["#page=1", 0],
  ["#page=0", 0],
  ["#page=-8", 0],
  ["#page=3.5", 0],
] as const)("passes the zero-based page for %s to the local reader", (fragment, page) => {
  const uri = "file:///cache/a%23b.pdf";
  const payload = pdfReader.serializePayload?.({
    source: { uri },
    initialPage: pdfInitialPage("https://example.org/manual.pdf?q=1" + fragment) - 1,
  });
  expect(payload).toMatchObject({ uri, initialPage: page });
});

it("distinguishes the initial password prompt from a rejected attempt", () => {
  const onPasswordRequired = vi.fn();
  const props = { source: { uri: "file:///cache/book.pdf" }, onPasswordRequired };
  for (const incorrect of [false, true]) {
    pdfReader.onEvent?.(
      { type: "passwordRequired", detail: { incorrect }, nativeEvent: null },
      props,
    );
  }
  expect(onPasswordRequired.mock.calls).toEqual([[{ incorrect: false }], [{ incorrect: true }]]);
});
