import { expect, it, vi } from "vite-plus/test";

import { AudioModule, createAudioPlayer, RecordingPresets } from "./audio";

it("tells the listener of a player that sound is missing, once and not after it left", async () => {
  const player = createAudioPlayer("https://example.test/speech.mp3");
  const listener = vi.fn();
  const gone = vi.fn();
  player.addListener("playbackStatusUpdate", listener);
  player.addListener("playbackStatusUpdate", gone).remove();
  player.play();
  await Promise.resolve();
  expect(listener).toHaveBeenCalledOnce();
  expect(listener.mock.lastCall![0]).toMatchObject({
    playing: false,
    error: "Sound is not in this version.",
  });
  expect(gone).not.toHaveBeenCalled();
});

it("refuses to record", async () => {
  const recorder = new AudioModule.AudioRecorder(RecordingPresets.HIGH_QUALITY);
  await expect(recorder.prepareToRecordAsync()).rejects.toThrow("Voice recording is not in");
  expect(() => recorder.record()).toThrow("Voice recording is not in this version.");
});
