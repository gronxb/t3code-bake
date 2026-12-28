import { files } from "../platform/files";
import { downloadAttachmentForPreview, FileResponseMismatchError } from "./attachmentDownload";
import { getMessages, msg } from "gt-react";

export { isPdfPreviewUri, pdfInitialPage, pdfLinkUrl } from "./pdfNavigation";

export async function preparePdfPreview(uri: string, signal: AbortSignal) {
  if (signal.aborted) return null;
  const source = uri.split("#", 1)[0]!;
  const cached = /^(file|content):/.test(source)
    ? { uri: source, dispose: () => {} }
    : await downloadAttachmentForPreview({
        url: source,
        attachment: { name: "preview.pdf", mimeType: "application/pdf" },
        signal,
      });
  if (cached === null) return null;
  try {
    const { File, FileMode } = await files();
    const handle = new File(cached.uri).open(FileMode.ReadOnly);
    try {
      const header = await handle.readBytes(5);
      if (String.fromCharCode(...header) !== "%PDF-") {
        throw new FileResponseMismatchError({
          message: (await getMessages())(
            msg("The server did not return a PDF. Check the connection and try again."),
          ),
        });
      }
    } finally {
      handle.close();
    }
    if (signal.aborted) {
      cached.dispose();
      return null;
    }
    return cached;
  } catch (error) {
    cached.dispose();
    if (signal.aborted) return null;
    throw error;
  }
}
