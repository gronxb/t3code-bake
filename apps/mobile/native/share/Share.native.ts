// Share: the system share sheet, named after the web's `navigator.share`.
//
//   import { Share } from '../native/share/Share.native';
//   const { action } = await Share.share({ title: 'BakeNative', url: 'https://bake-native.com' });
//
// The spec for Share.ios.swift, Share.mac.swift, Share.kt, share.rs (Windows: the DataTransfer share
// sheet) and Share.web.ts. Give `text` or `url`
// (an absolute URL). A host that cannot tell whether the user finished sharing resolves 'shared'
// once the sheet is shown. Errors: E_ARGUMENT (nothing to share), E_UNAVAILABLE, E_FAILED.
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

/** What the share sheet shares: text, a URL, or both, with a title (a mail subject). */
export interface ShareContent {
  title?: string;
  text?: string;
  url?: string;
}

/** `copied`: the web had no share sheet, so the text and URL went to the clipboard. */
export type ShareAction = 'shared' | 'dismissed' | 'copied';

/** How the share sheet closed. */
export interface ShareOutcome {
  action: ShareAction;
}

/** The system share sheet. */
export interface Share extends NativeModule {
  /**
   * Shows the share sheet; resolves when it closes.
   * @throws E_ARGUMENT nothing to share (no text and no url)
   * @throws E_UNAVAILABLE no window to present it from
   */
  share(data: ShareContent): Promise<ShareOutcome>;
}

export const Share = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Share>('Share');

declare module '@bake-native/core' {
  interface NativeModules {
    Share: Share;
  }
}
