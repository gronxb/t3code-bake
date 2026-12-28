import { expect, it } from "vite-plus/test";
import type { SpeechOptions } from "../../platform/absent/speech-native-adapter";
import { systemUtterance } from "./systemUtterance";

function reading(suspend = false) {
  const requests: { text: string; options?: SpeechOptions }[] = [];
  const events: (number | string)[] = [];
  const player = systemUtterance(
    {
      speak(text, options) {
        requests.push({ text, options });
      },
      async pause() {
        events.push("paused");
      },
      async resume() {
        events.push("resumed");
      },
      async stop() {
        requests.at(-1)?.options?.onStopped?.();
      },
    },
    "one two three",
    {},
    suspend,
    (offset) => events.push(offset),
    () => events.push("done"),
    (error) => events.push(error.message),
  );
  player.play();
  return { player, requests, events };
}

it("reports external cancellation instead of leaving the controller playing", () => {
  const { requests, events } = reading();
  requests[0]?.options?.onStopped?.();
  expect(events).toEqual(["System speech was interrupted."]);
});

it("ignores canceled speech after a pause and tracks absolute offsets across restarts", () => {
  const { player, requests, events } = reading();
  const first = requests[0]?.options;
  first?.onBoundary?.({ charIndex: 4 });
  player.pause();
  player.play();
  first?.onStopped?.();
  first?.onDone?.();
  first?.onError?.(new Error("late error"));
  first?.onBoundary?.({ charIndex: 0 });
  requests[1]?.options?.onBoundary?.({ charIndex: 4 });
  player.pause();
  player.play();
  player.stop();
  expect(requests.map((item) => item.text)).toEqual(["one two three", "two three", "three"]);
  expect(events).toEqual([4, 8, "done"]);
});

it("retains the same speech on a host that can suspend playback", () => {
  const { player, requests, events } = reading(true);
  player.pause();
  player.play();
  requests[0]?.options?.onDone?.();
  expect(requests).toHaveLength(1);
  expect(events).toEqual(["paused", "resumed", "done"]);
});
