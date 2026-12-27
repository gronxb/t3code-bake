// ActivityResult: typed presentation primitives for system media/document pickers, camera capture,
// in-app browsers and OAuth authentication sessions.
//
//   import { ActivityResult } from '../native/activity-result/ActivityResult.native';
//   const picked = await ActivityResult.pickMedia({ kind: 'images', multiple: true });
//   const doc = await ActivityResult.pickDocument({ mimeTypes: ['application/pdf'] });
//   await ActivityResult.openBrowser('https://bake-native.com');
//
// The spec for ActivityResult.ios.swift, ActivityResult.mac.swift, ActivityResult.kt (Android),
// activity_result.rs (Windows) and ActivityResult.web.ts.
import { NativeModuleRegistry, type Int, type NativeModule } from '@bake-native/core';

/** Media asset categories accepted by the system media picker. */
export type MediaKind = 'images' | 'videos' | 'all';

/** Capture mode for the system camera sheet. */
export type CaptureKind = 'photo' | 'video';

/** Preferred camera lens for capture. */
export type CameraPosition = 'front' | 'back';

/** Modal presentation style for an in-app browser sheet. */
export type BrowserPresentationStyle = 'fullScreen' | 'pageSheet' | 'formSheet';

/** Options for picking photos or videos from the system media library. */
export interface MediaPickerOptions {
  kind?: MediaKind;
  multiple?: boolean;
  /** Maximum number of assets to select (integer >= 1). */
  selectionLimit?: Int;
  /** Preferred compression quality in [0, 1] (validated across all platforms; applied where supported). */
  quality?: number;
}

/** Options for capturing a photo or video with the system camera. */
export interface CameraCaptureOptions {
  kind?: CaptureKind;
  camera?: CameraPosition;
  /** Preferred compression quality in [0, 1] (validated across all platforms; applied where supported). */
  quality?: number;
}

/** A media asset returned by pickMedia or captureMedia. */
export interface PickedAsset {
  uri: string;
  name?: string;
  mimeType?: string;
  width?: Int;
  height?: Int;
  size?: Int;
  duration?: number;
}

/** Result of pickMedia or captureMedia. */
export interface PickerResult {
  canceled: boolean;
  assets: PickedAsset[];
}

/** Options for picking one or more documents from the system file picker. */
export interface DocumentPickerOptions {
  mimeTypes?: string[];
  multiple?: boolean;
  copyToCache?: boolean;
}

/** A document returned by pickDocument. */
export interface PickedDocument {
  uri: string;
  name: string;
  mimeType?: string;
  size?: Int;
}

/** Result of pickDocument. */
export interface DocumentPickerResult {
  canceled: boolean;
  assets: PickedDocument[];
}

/** Presentation options for openBrowser. */
export interface BrowserOptions {
  toolbarColor?: string;
  controlsColor?: string;
  presentationStyle?: BrowserPresentationStyle;
}

/** Result of opening a URL in the system or in-app browser. */
export type BrowserResult = { type: 'dismissed' } | { type: 'opened' } | { type: 'cancel' };

/** Result of an OAuth/web authentication session. */
export type AuthSessionResult =
  | { type: 'success'; url: string }
  | { type: 'cancel' }
  | { type: 'dismissed' };

/**
 * System presentation primitives for pickers, camera capture, browsers and auth sessions.
 * @throws E_ARGUMENT invalid URL, disallowed redirectUrl scheme, or out-of-range options
 * @throws E_UNAVAILABLE the requested picker, camera, or auth session handler is not available on this host
 * @throws E_FAILED launching the presentation or copying the selected file failed
 */
export interface ActivityResult extends NativeModule {
  /** Opens the system media picker to select images and/or videos. */
  pickMedia(options?: MediaPickerOptions): Promise<PickerResult>;
  /**
   * Opens the system camera to capture a photo or video.
   * @permission camera
   */
  captureMedia(options?: CameraCaptureOptions): Promise<PickerResult>;
  /** Opens the system document picker to select one or more files. */
  pickDocument(options?: DocumentPickerOptions): Promise<DocumentPickerResult>;
  /** Opens an http(s) URL in an in-app or system browser. */
  openBrowser(url: string, options?: BrowserOptions): Promise<BrowserResult>;
  /** Opens an authentication session and resolves when redirected back to `redirectUrl` or dismissed. */
  openAuthSession(url: string, redirectUrl: string): Promise<AuthSessionResult>;
}

export const ActivityResult = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<ActivityResult>('ActivityResult');

declare module '@bake-native/core' {
  interface NativeModules {
    ActivityResult: ActivityResult;
  }
}
