import { absent } from "./errors";

export interface Voice {
  readonly identifier: string;
  readonly name: string;
  readonly language: string;
  readonly quality: string;
}
export interface SpeechOptions {
  readonly onError?: (error: Error) => void;
  readonly [option: string]: any;
}
export function speak(_text: string, options?: SpeechOptions): void {
  options?.onError?.(new Error("Reading aloud is not in this version."));
}
export const resume: () => Promise<void> = absent("Reading aloud");
export const pause = async (): Promise<void> => {};
export const stop = async (): Promise<void> => {};
export const getAvailableVoicesAsync = async (): Promise<Array<Voice>> => [];
