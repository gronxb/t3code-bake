import type {
  NativeSpeechAdapter,
  SpeechOptions,
} from "../../platform/absent/speech-native-adapter";

// A pause can cancel the underlying utterance. Only an interruption of the
// current request should end playback, never a late event from an earlier one.
export function systemUtterance(
  speech: Pick<NativeSpeechAdapter, "speak" | "pause" | "resume" | "stop">,
  text: string,
  options: SpeechOptions,
  suspend: boolean,
  boundary: (offset: number) => void,
  done: () => void,
  fail: (error: Error) => void,
) {
  let started = false;
  let offset = 0;
  let generation = 0;
  return {
    play() {
      if (started && suspend) {
        void speech.resume().catch(fail);
        return;
      }
      started = true;
      const current = ++generation;
      const start = offset;
      speech.speak(text.slice(start), {
        ...options,
        onBoundary: (event: { charIndex: number }) => {
          if (current !== generation) return;
          offset = start + event.charIndex;
          boundary(offset);
        },
        onDone: () => {
          if (current === generation) done();
        },
        onStopped: () => {
          if (current === generation) fail(new Error("System speech was interrupted."));
        },
        onError: (error) => {
          if (current === generation) fail(error);
        },
      });
    },
    stop() {
      generation++;
      void speech.stop().catch(() => {});
      done();
    },
    pause() {
      if (suspend) void speech.pause().catch(fail);
      else {
        generation++;
        void speech.stop().catch(fail);
      }
    },
  };
}
