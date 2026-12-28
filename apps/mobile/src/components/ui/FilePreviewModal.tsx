import * as Dialog from "./Dialog";
import { NativeModuleRegistry } from "@bake-native/core";
import type { DocumentPreview } from "../../../native/document-preview/DocumentPreview.native";
import { useMessages, msg, useGT } from "gt-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import type {
  ResolvedFilePreviewDocument,
  FilePreviewModalProps,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";
import { ImageGalleryPreview } from "./ImageGalleryPreview";
import { FilePreviewSession } from "./FilePreviewSession";

export type {
  FilePreviewItem,
  FilePreviewSource,
  ResolvedFilePreviewSource,
} from "./FilePreviewModal.types";

function FilePreview(props: FilePreviewViewerProps) {
  if (props.source.kind === "image") {
    return (
      <ImageGalleryPreview
        source={props.source}
        onRequestClose={props.onRequestClose}
        onAttachFile={props.onAttachFile}
      />
    );
  }
  return <NativeFilePreview {...props} source={props.source} />;
}

function NativeFilePreview(
  props: FilePreviewViewerProps & { source: ResolvedFilePreviewDocument },
) {
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const gt = useGT();
  const identifier = useId();
  const [presented] = useState(props.source);
  const onRequestClose = useEffectEvent(props.onRequestClose);
  const onPresent = useEffectEvent((isFinished: () => boolean) => props.onPresent?.(isFinished));
  const onOpenError = useEffectEvent((error: unknown) => {
    if (props.onOpenError) props.onOpenError(error);
    else
      Dialog.alert(gt`Could not open preview`, gt`The file could not be loaded. Please try again.`);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- presents the native file preview and dismisses it on cleanup
  useEffect(() => {
    let canceled = false;
    const { uri, name, webLink } = presented;
    const viewer = NativeModuleRegistry.get<DocumentPreview>("DocumentPreview");
    if (!viewer) {
      onOpenError(new Error("Document preview is unavailable on this platform."));
      onRequestClose();
      return;
    }
    const presentation = viewer.presentFile({
      uri,
      title: name ?? readMessages()(msg({ context: "noun, preview window title" })`Preview`),
      identifier,
      webLink: webLink ?? false,
    });
    onPresent(() => viewer.isFilePreviewFinished(identifier));
    void presentation
      .catch((error: unknown) => {
        if (!canceled) onOpenError(error);
      })
      .finally(() => {
        if (!canceled) onRequestClose();
      });
    return () => {
      canceled = true;
      void viewer.dismissFile(identifier).catch(() => undefined);
    };
  }, [presented, identifier]);

  return null;
}

export function FilePreviewModal(props: FilePreviewModalProps) {
  return <FilePreviewSession {...props} progressiveGallery Viewer={FilePreview} />;
}
