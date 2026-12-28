import { View, type ViewProps } from "@bake-native/react";
import {
  createElement,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  WebVideoPlayer as VideoPlayer,
  type VideoPlayerEvents,
  type VideoPlayerStatus,
  type VideoSource,
  type VideoThumbnail,
} from "./video-web-player";

export type { VideoPlayerEvents, VideoPlayerStatus, VideoSource, VideoThumbnail };

export { VideoPlayer };

export const createVideoPlayer = (source: VideoSource): VideoPlayer => new VideoPlayer(source);

export function useVideoPlayer(
  source: VideoSource,
  setup?: (player: VideoPlayer) => void,
): VideoPlayer {
  const [player] = useState(() => {
    const created = new VideoPlayer(source);
    setup?.(created);
    return created;
  });

  // Survive React StrictMode's synchronous double-mount without releasing a live player,
  // while releasing on real unmount.
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ties the web video player's DOM/object-URL lifecycle to component mount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      player.pause();
      queueMicrotask(() => {
        if (!mountedRef.current) {
          player.release();
        }
      });
    };
  }, [player]);

  return player;
}

export interface VideoViewProps extends ViewProps {
  readonly player: VideoPlayer;
  readonly surfaceType?: "textureView" | "surfaceView";
  readonly nativeControls?: boolean;
  readonly contentFit?: "contain" | "cover" | "fill";
  readonly fullscreenOptions?: { readonly enable: boolean };
  readonly allowsPictureInPicture?: boolean;
  readonly onFullscreenEnter?: () => void;
  readonly onFullscreenExit?: () => void;
}

interface VendorFullscreenDocument extends Document {
  readonly webkitFullscreenElement?: Element | null;
}

function activeFullscreenElement(doc: Document): Element | null {
  return doc.fullscreenElement ?? (doc as VendorFullscreenDocument).webkitFullscreenElement ?? null;
}

export function VideoView({
  player,
  surfaceType: _surfaceType,
  nativeControls = true,
  contentFit = "contain",
  fullscreenOptions,
  allowsPictureInPicture = true,
  onFullscreenEnter,
  onFullscreenExit,
  style,
  ...viewProps
}: VideoViewProps) {
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const notifyFullscreenEnter = useEffectEvent(() => onFullscreenEnter?.());
  const notifyFullscreenExit = useEffectEvent(() => onFullscreenExit?.());

  const handleVideoRef = useCallback((node: HTMLVideoElement | null) => {
    setVideoElement(node);
  }, []);

  // Bind before child/parent effects call player.replaceAsync(...) so loads target the mounted node.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds the WebVideoPlayer controller to the mounted HTMLVideoElement
  useLayoutEffect(() => {
    if (!videoElement) return;
    player.attachVideoElement(videoElement);
    return () => {
      player.detachVideoElement(videoElement);
    };
  }, [player, videoElement]);

  // Apply non-standard / browser-specific video attributes directly on the DOM node.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies non-standard browser video attributes directly to the mounted DOM node
  useLayoutEffect(() => {
    if (!videoElement) return;
    videoElement.setAttribute("playsinline", "");
    videoElement.setAttribute("webkit-playsinline", "true");

    if (allowsPictureInPicture === false) {
      videoElement.setAttribute("disablepictureinpicture", "");
    } else {
      videoElement.removeAttribute("disablepictureinpicture");
    }
    if (fullscreenOptions?.enable === false) {
      videoElement.setAttribute("controlslist", "nofullscreen");
    } else {
      videoElement.removeAttribute("controlslist");
    }
  }, [videoElement, allowsPictureInPicture, fullscreenOptions?.enable]);

  // Track standard Fullscreen API + Safari's native <video> webkit fullscreen events.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to DOM fullscreen transitions for the mounted HTMLVideoElement
  useEffect(() => {
    if (!videoElement || typeof document === "undefined") return;
    const ownerDoc = videoElement.ownerDocument ?? document;
    let inFullscreen = false;

    const transition = (next: boolean) => {
      if (inFullscreen === next) return;
      inFullscreen = next;
      if (next) notifyFullscreenEnter();
      else notifyFullscreenExit();
    };

    const onDocumentFullscreenChange = () => {
      const current = activeFullscreenElement(ownerDoc);
      const isSelf =
        current !== null && (current === videoElement || current.contains(videoElement));
      transition(isSelf);
    };
    const onWebkitBegin = () => transition(true);
    const onWebkitEnd = () => transition(false);

    ownerDoc.addEventListener("fullscreenchange", onDocumentFullscreenChange);
    ownerDoc.addEventListener("webkitfullscreenchange", onDocumentFullscreenChange);
    videoElement.addEventListener("webkitbeginfullscreen", onWebkitBegin);
    videoElement.addEventListener("webkitendfullscreen", onWebkitEnd);

    return () => {
      ownerDoc.removeEventListener("fullscreenchange", onDocumentFullscreenChange);
      ownerDoc.removeEventListener("webkitfullscreenchange", onDocumentFullscreenChange);
      videoElement.removeEventListener("webkitbeginfullscreen", onWebkitBegin);
      videoElement.removeEventListener("webkitendfullscreen", onWebkitEnd);
      if (inFullscreen) {
        inFullscreen = false;
        notifyFullscreenExit();
      }
    };
  }, [videoElement]);

  return (
    <View {...viewProps} style={style}>
      {createElement("video", {
        ref: handleVideoRef,
        controls: nativeControls,
        disablePictureInPicture: !allowsPictureInPicture,
        playsInline: true,
        preload: "metadata",
        style: {
          width: "100%",
          height: "100%",
          display: "block",
          objectFit: contentFit,
        },
      })}
    </View>
  );
}
