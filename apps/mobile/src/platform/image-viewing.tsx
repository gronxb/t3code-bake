// react-native-image-viewing for the two places that show pictures over the whole window.
import {
  ActivityIndicator,
  Image,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "@bake-native/react";
import { useGT } from "gt-react";
import { useLayoutEffect, useState, type ComponentType } from "react";

import { target } from "./host-platform";
import { Modal } from "./modal";
import { velocityOf, type PointerSample } from "./pan-recognizer";
import { fitScale, pageAfter, PictureZoom, type Size, type ZoomStep } from "./picture-zoom";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "./reanimated";
import { useSafeAreaInsets } from "./safe-area";

interface Source {
  readonly uri?: string;
  readonly failed?: boolean;
}

const DRAG_SLOP = 8;
// React Native's `Animated.timing`, and Android's animator for a list that goes to a page.
const EASE = Easing.inOut(Easing.bezier(0.42, 0, 1, 1));
const PAGE_MOTION = { duration: 250, easing: (time: number) => (1 - Math.cos(time * Math.PI)) / 2 };
const HEADER_AWAY = -300;

export default function ImageViewing(props: {
  readonly images: ReadonlyArray<Source>;
  readonly keyExtractor: (image: Source, index: number) => string;
  /** The picture to begin with. Another one opens the viewer anew. */
  readonly imageIndex: number;
  readonly visible: boolean;
  readonly onRequestClose: () => void;
  readonly HeaderComponent?: ComponentType<{ imageIndex: number }>;
  readonly presentationStyle?: "fullScreen" | "overFullScreen";
  /** The library's other settings, which no screen uses, are not written. */
  readonly swipeToCloseEnabled: false;
  readonly doubleTapToZoomEnabled: true;
}) {
  return <Viewer key={props.imageIndex} {...props} />;
}

function Viewer(props: Parameters<typeof ImageViewing>[0]) {
  const window = useWindowDimensions();
  const [index, setIndex] = useState(props.imageIndex);
  const headerY = useSharedValue(0);
  const headerStyle = useAnimatedStyle(() => ({ transform: [{ translateY: headerY.value }] }));
  const { HeaderComponent: Header } = props;
  return (
    <Modal
      transparent
      visible={props.visible}
      animationType="fade"
      onRequestClose={props.onRequestClose}
    >
      <View
        style={{ position: "absolute", inset: 0, backgroundColor: "#000000", overflow: "hidden" }}
      >
        <Pictures
          // Another size of the window puts the picture back to its fitted size.
          key={`${window.width}:${window.height}`}
          images={props.images}
          keyExtractor={props.keyExtractor}
          screen={window}
          index={index}
          onIndex={setIndex}
          onZoom={(zoomed) =>
            headerY.set(withTiming(zoomed ? HEADER_AWAY : 0, { duration: 200, easing: EASE }))
          }
        />
        <Animated.View style={[{ position: "absolute", top: 0, left: 0, right: 0 }, headerStyle]}>
          {Header ? <Header imageIndex={index} /> : <CloseHeader onClose={props.onRequestClose} />}
        </Animated.View>
      </View>
    </Modal>
  );
}

function CloseHeader(props: { readonly onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ alignItems: "flex-end", paddingTop: insets.top }}>
      <Pressable
        onPress={props.onClose}
        style={{
          marginRight: 8,
          marginTop: 8,
          width: 44,
          height: 44,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 22,
          backgroundColor: "#00000077",
        }}
      >
        <Text style={{ fontSize: 19, lineHeight: 22, textAlign: "center", color: "#FFFFFF" }}>
          ✕
        </Text>
      </Pressable>
    </View>
  );
}

interface Motion {
  readonly scale: SharedValue<number>;
  readonly x: SharedValue<number>;
  readonly y: SharedValue<number>;
}

function Pictures(props: {
  readonly images: ReadonlyArray<Source>;
  readonly keyExtractor: (image: Source, index: number) => string;
  readonly screen: Size;
  readonly index: number;
  readonly onIndex: (index: number) => void;
  readonly onZoom: (zoomed: boolean) => void;
}) {
  const { width, height } = props.screen;
  const [sizes, setSizes] = useState<Readonly<Record<string, Size>>>({});
  const keyOf = (index: number) => props.keyExtractor(props.images[index]!, index);
  const offset = useSharedValue(props.index * width);
  // Counted from the fitted size, so a picture and its neighbors rest at 1.
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const [fingers] = useState(() => new Fingers());
  const strip = useAnimatedStyle(() => ({ transform: [{ translateX: -offset.value }] }));

  const current = props.images[props.index] ? sizes[keyOf(props.index)] : undefined;
  const picture = current ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the picture in the middle takes the fingers; its size is known when it has loaded
  useLayoutEffect(() => {
    fingers.hold(picture && new PictureZoom(picture, { width, height }));
  }, [fingers, picture, width, height]);

  const show = (step: ZoomStep | null) => {
    const { zoom } = fingers;
    if (!step || !zoom) return;
    const move = (value: SharedValue<number>, to: number) =>
      value.set(step.duration ? withTiming(to, { duration: step.duration, easing: EASE }) : to);
    move(scale, step.scale / zoom.rest.scale);
    move(x, step.x);
    move(y, step.y);
    if (fingers.tellsZoom()) props.onZoom(zoom.zoomed);
  };
  const last = (props.images.length - 1) * width;
  const turnTo = (at: number) => {
    offset.set(Math.min(last, Math.max(0, at)));
    const index = Math.round(offset.value / width);
    if (index !== props.index) props.onIndex(index);
  };
  const lift = (id: number) => {
    if (!fingers.remove(id) || fingers.points.length > 0) return;
    if (fingers.turnsFrom !== null) {
      fingers.turn(null);
      const page = pageAfter(offset.value, -velocityOf(fingers.samples).x, {
        width,
        pages: props.images.length,
      });
      offset.set(withTiming(page * width, PAGE_MOTION));
      if (page !== props.index) props.onIndex(page);
      fingers.zoom?.up();
    } else show(fingers.zoom?.up() ?? null);
  };

  return (
    <View
      style={{
        position: "absolute",
        inset: 0,
        ...(target === "web" ? { touchAction: "none" } : {}),
      }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const time = performance.now();
        fingers.put(event.pointerId, { x: event.clientX, y: event.clientY, time });
        if (fingers.points.length === 1 && offset.value % width !== 0) {
          // Caught on its way to a page.
          offset.stop();
          fingers.turn(offset.value + event.clientX);
        } else if (fingers.turnsFrom === null)
          show(fingers.zoom?.down(fingers.points, time) ?? null);
      }}
      onPointerMove={(event) => {
        const sample = { x: event.clientX, y: event.clientY, time: performance.now() };
        if (!fingers.has(event.pointerId)) return;
        fingers.put(event.pointerId, sample);
        let from = fingers.turnsFrom;
        if (from === null) {
          const { x: byX, y: byY } = fingers.moved;
          const turns = fingers.alone && !fingers.zoomed && Math.abs(byX) > DRAG_SLOP;
          if (!turns || Math.abs(byX) <= Math.abs(byY) || last <= 0) {
            show(fingers.zoom?.move(fingers.points) ?? null);
            return;
          }
          from = offset.value + sample.x;
          fingers.turn(from);
        }
        turnTo(from - fingers.points[0]!.x);
      }}
      onPointerUp={(event) => lift(event.pointerId)}
      onPointerCancel={(event) => lift(event.pointerId)}
    >
      <Animated.View style={[{ position: "absolute", inset: 0 }, strip]}>
        {props.images.map((image, index) => {
          if (Math.abs(index - props.index) > 1) return null;
          const key = keyOf(index);
          return (
            <View
              key={key}
              style={{
                position: "absolute",
                top: 0,
                left: index * width,
                width,
                height,
                overflow: "hidden",
              }}
            >
              <Picture
                source={image}
                size={sizes[key]}
                screen={props.screen}
                motion={index === props.index ? { scale, x, y } : null}
                onSize={(size) =>
                  setSizes((known) => (known[key] ? known : { ...known, [key]: size }))
                }
              />
            </View>
          );
        })}
      </Animated.View>
    </View>
  );
}

function Picture(props: {
  readonly source: Source;
  readonly size: Size | undefined;
  readonly screen: Size;
  readonly motion: Motion | null;
  readonly onSize: (size: Size) => void;
}) {
  const { screen, motion } = props;
  const gt = useGT();
  const [failed, setFailed] = useState(false);
  // Until the file has told its size it lies over the screen, unseen.
  const size = props.size ?? screen;
  const fit = fitScale(size, screen);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: motion?.x.value ?? 0 },
      { translateY: motion?.y.value ?? 0 },
      { scale: fit * (motion?.scale.value ?? 1) },
    ],
  }));
  return (
    <>
      {props.source.uri ? (
        <Animated.View
          style={[
            {
              position: "absolute",
              left: (screen.width - size.width) / 2,
              top: (screen.height - size.height) / 2,
              width: size.width,
              height: size.height,
              opacity: props.size ? 1 : 0,
            },
            style,
          ]}
        >
          <Image
            source={{ uri: props.source.uri }}
            resizeMode="contain"
            style={{ width: "100%", height: "100%", pointerEvents: "none" }}
            onLoad={({ target }) =>
              // A drawing (SVG) may have no size of its own: it fills the screen.
              props.onSize(
                target.naturalWidth && target.naturalHeight
                  ? { width: target.naturalWidth, height: target.naturalHeight }
                  : screen,
              )
            }
            onError={() => setFailed(true)}
          />
        </Animated.View>
      ) : null}
      {props.size ? null : (
        <View
          style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center" }}
        >
          {props.source.failed || failed ? (
            <Text style={{ color: "#FFFFFF" }}>{gt`Could not load image`}</Text>
          ) : (
            <ActivityIndicator size="small" color="#FFFFFF" />
          )}
        </View>
      )}
    </>
  );
}

/** The fingers on the pictures, and what they do. It outlives a render, and no render reads it. */
class Fingers {
  zoom: PictureZoom | null = null;
  private toldZoom = false;
  /** Set while the pictures turn: the strip's offset plus the finger's place. */
  turnsFrom: number | null = null;
  /** True as long as no second finger came. */
  alone = true;
  samples: Array<PointerSample> = [];
  private from = { x: 0, y: 0 };
  private readonly places = new Map<number, PointerSample>();

  get points(): ReadonlyArray<PointerSample> {
    return [...this.places.values()];
  }
  get moved() {
    const last = this.samples.at(-1) ?? this.from;
    return { x: last.x - this.from.x, y: last.y - this.from.y };
  }
  get zoomed(): boolean {
    return this.zoom?.zoomed ?? false;
  }
  hold(zoom: PictureZoom | null): void {
    this.zoom = zoom;
  }
  turn(from: number | null): void {
    this.turnsFrom = from;
  }
  /** True when the picture is zoomed now and was not when it was last asked, or the other way. */
  tellsZoom(): boolean {
    const told = this.toldZoom;
    this.toldZoom = this.zoomed;
    return told !== this.toldZoom;
  }
  has(id: number): boolean {
    return this.places.has(id);
  }
  put(id: number, place: PointerSample): void {
    if (this.places.size === 0) {
      this.alone = true;
      this.from = place;
      this.samples = [];
    } else if (!this.places.has(id)) this.alone = false;
    this.places.set(id, place);
    if (this.places.keys().next().value === id) this.samples = [...this.samples.slice(-15), place];
  }
  remove(id: number): boolean {
    return this.places.delete(id);
  }
}
