import { expect, it, vi } from "vite-plus/test";
import "../../../native/voice-capture/VoiceCapture.web";
import { hasEnvironmentVoiceCapture, transcriptionFormat } from "./voiceCaptureRoute";

it("recognizes the registered Bake recorder without a legacy PCM decoder", () => {
  expect(hasEnvironmentVoiceCapture()).toBe(true);
});

it("limits pass-through recordings to cloud destinations and keeps PCM for older servers", () => {
  for (const cloud of [true, false]) {
    expect(transcriptionFormat({ voiceM4a: "decode" }, cloud, false)).toBe("m4a");
    expect(transcriptionFormat({ voiceM4a: "passthrough" }, cloud, false)).toBe(
      cloud ? "m4a" : null,
    );
    expect(transcriptionFormat(undefined, cloud, false)).toBeNull();
    expect(transcriptionFormat({ voiceM4a: "unknown" }, cloud, false)).toBeNull();
    expect(transcriptionFormat(undefined, cloud, true)).toBe("pcm");
  }
  expect(transcriptionFormat({ voiceM4a: "passthrough" }, false, true)).toBe("pcm");
});

it("only offers browser recording with media devices and an AAC encoder", () => {
  try {
    vi.stubEnv("BAKE_TARGET", "web");
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: () => {
          throw new Error("unexpected microphone request");
        },
      },
    });
    let supported = "audio/webm";
    const recorder = Object.assign(
      () => {
        throw new Error("unexpected recorder construction");
      },
      {
        isTypeSupported: (mime: string) => mime === supported,
      },
    );
    vi.stubGlobal("MediaRecorder", recorder);
    expect(hasEnvironmentVoiceCapture()).toBe(false);
    supported = "audio/mp4;codecs=mp4a.40.2";
    expect(hasEnvironmentVoiceCapture()).toBe(true);
    vi.stubGlobal("navigator", {});
    expect(hasEnvironmentVoiceCapture()).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
