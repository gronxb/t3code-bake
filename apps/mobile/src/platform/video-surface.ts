import type { DefineCustomViewSpec, ViewProps } from "@bake-native/react";

export type VideoControlAction = "play" | "pause" | "seek" | "fullscreenEnter" | "fullscreenExit";

export interface VideoControlEvent {
  readonly action: VideoControlAction;
  readonly positionSec?: number;
}

export interface VideoSurfaceProps extends ViewProps {
  readonly playerId: number;
  readonly contentFit?: "contain" | "cover" | "fill";
  readonly nativeControls?: boolean;
  readonly fullscreenEnabled?: boolean;
  readonly onControlAction?: (event: VideoControlEvent) => void;
}

const VALID_ACTIONS = new Set<VideoControlAction>([
  "play",
  "pause",
  "seek",
  "fullscreenEnter",
  "fullscreenExit",
]);

export const videoSurface: DefineCustomViewSpec<VideoSurfaceProps> = {
  name: "VideoSurface",
  serializePayload: (props) => ({
    playerId: props.playerId,
    contentFit: props.contentFit ?? "contain",
    nativeControls: props.nativeControls ?? true,
    fullscreenEnabled: props.fullscreenEnabled ?? true,
  }),
  onEvent({ type, detail }, props) {
    if (type !== "controlAction" || !detail || typeof detail.action !== "string") return;
    if (!VALID_ACTIONS.has(detail.action as VideoControlAction)) return;
    const positionSec =
      typeof detail.positionSec === "number" && Number.isFinite(detail.positionSec)
        ? detail.positionSec
        : undefined;
    props.onControlAction?.({
      action: detail.action as VideoControlAction,
      ...(positionSec === undefined ? {} : { positionSec }),
    });
  },
};
