import type { NativeView } from "@bake-native/core";

export interface PasswordChallenge {
  incorrect: boolean;
}
export interface PdfLink {
  url: string;
}

/**
 * Android reader for a prepared local attachment.
 * @size css
 */
export interface PdfReader extends NativeView {
  uri?: string;
  password?: string;
  initialPage?: number;
  annotations?: boolean;
  doubleTapZoom?: boolean;
  onPasswordRequired(event: PasswordChallenge): void;
  onLinkPress(event: PdfLink): void;
  onError(): void;
}
