/** @jsxImportSource react */
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { TextInputWrapper } from "../../platform/absent/paste-input";
import { TextInput } from "../../platform/views";
import { useNativePaste } from "../../lib/useNativePaste";
import { useReviewImageQueue } from "./useReviewImageQueue";

it.each(["success", "failure"])(
  "waits for consecutive clipboard images after the first conversion ends in %s",
  async (outcome) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const page = document.body.appendChild(document.createElement("div"));
    const root = createRoot(page);
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    const existing: number[] = [];
    const images: string[] = [];
    const submitted: string[][] = [];
    const errors: unknown[] = [];
    function Review() {
      const mounted = useRef(true);
      const { pickingImages, prepareImages, isPreparing } = useReviewImageQueue(mounted);
      const onPaste = useNativePaste(([file]) => {
        void prepareImages(async () => {
          existing.push(images.length);
          const job = file instanceof File && file.name === "first.png" ? first : second;
          images.push(await job.promise);
        }).catch((error: unknown) => errors.push(error));
      });
      return (
        <>
          <TextInputWrapper onPaste={onPaste}>
            <TextInput multiline />
          </TextInputWrapper>
          <button
            disabled={pickingImages}
            onClick={() => {
              if (!isPreparing()) submitted.push([...images]);
            }}
          >
            Quote
          </button>
        </>
      );
    }
    try {
      act(() => root.render(<Review />));
      const quote = page.querySelector("button")!;
      const paste = (name: string) => {
        const event = new Event("paste", { bubbles: true, cancelable: true });
        const files = [new File(["image"], name, { type: "image/png" })];
        Object.defineProperty(event, "clipboardData", { value: { files } });
        page.querySelector("textarea")!.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      };
      await act(async () => {
        paste("first.png");
        quote.click();
        paste("second.png");
      });
      expect(submitted).toEqual([]);
      expect(quote.disabled).toBe(true);
      expect(existing).toEqual([0]);
      const accepted = outcome === "success" ? ["a"] : [];
      const failure = new Error("unreadable image");
      await act(async () => {
        if (outcome === "failure") first.reject(failure);
        else first.resolve("a");
      });
      expect(errors).toEqual(outcome === "failure" ? [failure] : []);
      expect(existing).toEqual([0, accepted.length]);
      expect(quote.disabled).toBe(true);
      await act(async () => second.resolve("b"));
      expect(quote.disabled).toBe(false);
      act(() => quote.click());
      expect(submitted).toEqual([[...accepted, "b"]]);
    } finally {
      act(() => root.unmount());
      page.remove();
      vi.unstubAllGlobals();
    }
  },
);
