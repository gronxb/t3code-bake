/** @jsxImportSource react */
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import "../../../native/file-system/FileSystem.web";
import { FileSystem } from "../../../native/file-system/FileSystem.native";
import Pdf from "./pdf.web";

it("displays cached PDF bytes at the requested page and releases each URL exactly once", async () => {
  const uri = "file:///cache/test-document.pdf";
  await FileSystem.writeAsString(uri, "%PDF-1.7");
  const created: Blob[] = [];
  const released: string[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL(blob: Blob) {
        return "blob:preview-" + created.push(blob);
      }
      static override revokeObjectURL(url: string) {
        released.push(url);
      }
    },
  );
  const container = document.createElement("div");
  const root = createRoot(container);
  const onError = vi.fn();
  try {
    await act(async () => {
      root.render(
        <StrictMode>
          <Pdf source={{ uri }} initialPage={3} onError={onError} />
        </StrictMode>,
      );
    });
    const viewer = container.querySelector("object");
    expect(viewer?.getAttribute("data")).toBe("blob:preview-" + created.length + "#page=4");
    expect(created.at(-1)?.type).toBe("application/pdf");
    expect(created.at(-1)?.size).toBe(8);
    expect(onError).not.toHaveBeenCalled();
    expect(released).toHaveLength(created.length - 1);
    await act(async () => {
      root.render(<Pdf source={{ uri: "file:///cache/missing.pdf" }} onError={onError} />);
    });
    expect(onError).toHaveBeenCalledOnce();
    expect(container.querySelector("object[data]")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(released).toEqual(created.map((_, index) => "blob:preview-" + (index + 1)));
});
