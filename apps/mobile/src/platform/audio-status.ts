export interface AudioStatus {
  readonly playing: boolean;
  readonly isLoaded: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly didJustFinish: boolean;
  readonly playbackState: string;
  readonly isBuffering: boolean;
  readonly reasonForWaitingToPlay: string;
  readonly timeControlStatus: string;
  readonly error: string | null;
}

export type AudioSource = string | { readonly uri: string } | null | undefined;
export type PlaybackListener = (status: AudioStatus) => void;
