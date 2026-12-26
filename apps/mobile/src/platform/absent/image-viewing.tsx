import { Pressable, View, useWindowDimensions } from "@bake-native/react";
import type { ComponentType } from "react";

import { Image } from "../image";
import { Modal } from "../modal";

/** One picture over the whole window. Zooming with two fingers and swiping on are missing. */
export default function ImageViewing(props: {
  readonly images: ReadonlyArray<{
    readonly uri?: string;
    readonly headers?: Record<string, string>;
  }>;
  readonly imageIndex: number;
  readonly visible: boolean;
  readonly onRequestClose: () => void;
  readonly HeaderComponent?: ComponentType<{ imageIndex: number }>;
  readonly FooterComponent?: ComponentType<{ imageIndex: number }>;
  readonly presentationStyle?: "fullScreen" | "overFullScreen";
  readonly swipeToCloseEnabled?: boolean;
  readonly doubleTapToZoomEnabled?: boolean;
  readonly onImageIndexChange?: (index: number) => void;
}) {
  const window = useWindowDimensions();
  const { HeaderComponent: Header, FooterComponent: Footer, imageIndex } = props;
  return (
    <Modal
      transparent
      visible={props.visible}
      animationType="fade"
      onRequestClose={props.onRequestClose}
    >
      <View style={{ position: "absolute", inset: 0, backgroundColor: "#000000" }}>
        <Pressable accessible={false} style={{ flex: 1 }} onPress={props.onRequestClose}>
          <Image
            source={props.images[imageIndex] ?? null}
            contentFit="contain"
            style={{ width: window.width, height: window.height }}
          />
        </Pressable>
        <View style={{ position: "absolute", top: 0, left: 0, right: 0 }}>
          {Header ? <Header imageIndex={imageIndex} /> : null}
        </View>
        <View style={{ position: "absolute", bottom: 0, left: 0, right: 0 }}>
          {Footer ? <Footer imageIndex={imageIndex} /> : null}
        </View>
      </View>
    </Modal>
  );
}
