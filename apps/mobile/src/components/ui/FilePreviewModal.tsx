import * as Dialog from "./Dialog";
import { requireNativeModule } from "../../platform/native-modules";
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

const NativeControls = requireNativeModule<{
  presentFile(
    uri: string,
    name: string,
    sourceIdentifier: string,
    identifier: string,
    webLink: boolean,
  ): Promise<void>;
  dismissFile(identifier: string): Promise<void>;
  isFilePreviewFinished(identifier: string): boolean;
}>("T3NativeControls");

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
    const { uri, name, sourceIdentifier, webLink } = presented;
    const presentation = NativeControls.presentFile(
      uri,
      name ?? readMessages()(msg({ context: "noun, preview window title" })`Preview`),
      sourceIdentifier ?? "",
      identifier,
      webLink ?? false,
    );
    onPresent(() => NativeControls.isFilePreviewFinished(identifier));
    void presentation
      .catch((error: unknown) => {
        if (!canceled) onOpenError(error);
      })
      .finally(() => {
        if (!canceled) onRequestClose();
      });
    return () => {
      canceled = true;
      void NativeControls.dismissFile(identifier).catch(() => undefined);
    };
  }, [presented, identifier]);

  return null;
}

export function FilePreviewModal(props: FilePreviewModalProps) {
  return <FilePreviewSession {...props} progressiveGallery Viewer={FilePreview} />;
}
