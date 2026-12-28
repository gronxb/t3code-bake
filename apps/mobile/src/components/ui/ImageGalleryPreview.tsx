import { useGT } from "gt-react";
import { createContext, useContext } from "react";

import { nativeSvgPreviewUri } from "../../lib/svgDataUrl";
import ImageViewing from "../../platform/image-viewing";
import { useSafeAreaInsets } from "../../platform/safe-area";
import { View } from "../../platform/views";
import { useMediaActions } from "../../state/mediaActions";
import { MediaPreviewHeader } from "../MediaPreviewHeader";
import type { FilePreviewImages, FilePreviewViewerProps } from "./FilePreviewModal.types";

type ImagePreviewProps = Pick<FilePreviewViewerProps, "onAttachFile"> & {
  readonly source: FilePreviewImages;
  readonly onRequestClose: () => void;
};

const ImagePreviewContext = createContext<ImagePreviewProps | null>(null);

// Keyed by page so swiping away clears the busy state and aborts pending share preparation.
function ImagePreviewHeader(header: { readonly imageIndex: number }) {
  return <ImagePreviewPageHeader key={header.imageIndex} imageIndex={header.imageIndex} />;
}

function ImagePreviewPageHeader(header: { readonly imageIndex: number }) {
  const props = useContext(ImagePreviewContext)!;
  const source = props.source.images[header.imageIndex];
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const mediaActions = useMediaActions(source?.actionsSource, props.onRequestClose, {
    keepSavingAfterClose: true,
    onAttachFile: props.onAttachFile,
  });
  return (
    <View className="bg-black/70" style={{ paddingTop: insets.top }}>
      <MediaPreviewHeader
        title={source?.name ?? gt`Image`}
        media={mediaActions}
        closeAccessibilityLabel={gt`Close image`}
        onClose={props.onRequestClose}
      />
    </View>
  );
}

// Images still resolving show the viewer's loading page, and remount by key once their URL arrives.
function imageViewingProps(source: FilePreviewImages) {
  return {
    images: source.images.map(({ uri, failed }) =>
      uri ? { uri: nativeSvgPreviewUri(uri) } : failed ? { failed: true } : {},
    ),
    keyExtractor: (_: unknown, index: number) =>
      `${index}:${source.images[index]?.uri ?? "pending"}`,
    // Stays fixed: react-native-image-viewing remounts the Modal and replays its fade when it changes.
    imageIndex: source.selectedIndex,
  };
}

function ImagePreview(props: ImagePreviewProps) {
  return (
    <ImagePreviewContext value={props}>
      <ImageViewing
        {...imageViewingProps(props.source)}
        visible
        presentationStyle="fullScreen"
        onRequestClose={props.onRequestClose}
        swipeToCloseEnabled={false}
        doubleTapToZoomEnabled
        HeaderComponent={ImagePreviewHeader}
      />
    </ImagePreviewContext>
  );
}

export function ImageGalleryPreview(props: ImagePreviewProps) {
  const gallery = props.source;
  const selected = gallery.images[gallery.selectedIndex]!;
  if (selected.actionsSource)
    return (
      <ImagePreview
        source={gallery}
        onRequestClose={props.onRequestClose}
        onAttachFile={props.onAttachFile}
      />
    );
  return (
    <ImageViewing
      {...imageViewingProps(gallery)}
      visible
      onRequestClose={props.onRequestClose}
      swipeToCloseEnabled={false}
      doubleTapToZoomEnabled
    />
  );
}
