import type { NativeView } from "@bake-native/core";

export interface VideoControlEvent {
  action: string;
  positionSec?: number;
}

/**
 * Android TextureView video surface with native playback controls and fullscreen handoff.
 * @size css
 */
export interface VideoSurface extends NativeView {
  playerId?: number;
  contentFit?: string;
  nativeControls?: boolean;
  fullscreenEnabled?: boolean;
  onControlAction(event: VideoControlEvent): void;
}
