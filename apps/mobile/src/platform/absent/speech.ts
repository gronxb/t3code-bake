import { absent, NotInThisVersionError } from "./errors";

export interface Voice {
  readonly identifier: string;
  readonly name: string;
  readonly language: string;
  readonly quality: string;
}
export interface SpeechOptions {
  readonly onError?: (error: Error) => void;
  readonly voice?: string;
  readonly language?: string;
  readonly rate?: number;
  readonly useApplicationAudioSession?: boolean;
  readonly onBoundary?: (event: { readonly charIndex: number }) => void;
  readonly onDone?: () => void;
  readonly onStopped?: () => void;
}
export function speak(_text: string, options?: SpeechOptions): void {
  options?.onError?.(new NotInThisVersionError("Reading aloud"));
}
export const resume: () => Promise<void> = absent("Reading aloud");
export const pause = async (): Promise<void> => {};
export const stop = async (): Promise<void> => {};
export const getAvailableVoicesAsync = async (): Promise<Array<Voice>> => [];
