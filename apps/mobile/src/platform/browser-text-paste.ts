import { isBrowserDocument } from "./browser-image-paste";
import { createContext } from "react";
import { pastedTextDisposition } from "@t3tools/client-runtime/text-paste";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts/chatAttachment";
import type { ComposerTextPaste } from "../native/T3ComposerEditor.types";

export const BrowserImagePasteContext = createContext<
  ((files: readonly Blob[]) => void) | undefined
>(undefined);

export function listenForTextPaste(
  field: HTMLInputElement | HTMLTextAreaElement,
  handlers: {
    readonly current: {
      readonly allowBrowserFilePaste: boolean;
      readonly onBrowserTextPaste: ((paste: ComposerTextPaste) => void) | undefined;
      readonly onBrowserImagePaste: ((files: readonly Blob[]) => void) | undefined;
    };
  },
  count: { current: number },
) {
  const element: HTMLElement = field;
  const handle = (event: ClipboardEvent) => {
    const { onBrowserTextPaste: deliver, onBrowserImagePaste: images } = handlers.current;
    const data = event.clipboardData;
    if (!event.cancelable || event.defaultPrevented || !data || field.disabled || field.readOnly)
      return;
    let files: File[] | undefined;
    if (data.files.length) {
      if (!images) return;
      files = Array.from(data.files);
    } else if (data.items) {
      for (const item of data.items) {
        if (item.kind !== "file") continue;
        if (!images) return;
        const file = item.getAsFile();
        if (!file) return;
        (files ??= []).push(file);
      }
    }
    if (files && images) {
      if (
        !files.every(
          (file) =>
            /^(image\/(png|jpeg|gif|webp))$/i.test(file.type) ||
            (handlers.current.allowBrowserFilePaste && isBrowserDocument(file)),
        )
      )
        return;
      event.preventDefault();
      images(files);
      return;
    }
    if (!deliver) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    if (start === null || end === null) return;
    const text = data.getData("text/plain");
    if (!text) return;
    const value = field.value;
    const wouldExceedInputLimit =
      value.length - (end - start) + text.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
    if (pastedTextDisposition({ text, wouldExceedInputLimit, canAttach: true }) !== "attachment")
      return;
    event.preventDefault();
    deliver({ text, value, selection: { start, end }, eventCount: ++count.current });
  };
  element.addEventListener("paste", handle);
  return () => element.removeEventListener("paste", handle);
}
