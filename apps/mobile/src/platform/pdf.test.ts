import { expect, it, vi } from "vite-plus/test";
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
