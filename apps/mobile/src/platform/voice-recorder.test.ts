import { expect, it } from "vite-plus/test";
import type { VoiceCapture, VoiceProgress } from "../../native/voice-capture/VoiceCapture.native";
import { AudioRecorder, type RecordingStatus } from "./voice-recorder";

function fixture(now = () => 0) {
  const calls: string[] = [];
  let id = "";
  let send: (e: VoiceProgress) => void = () => {};
  const host: VoiceCapture = {
    permission: async () => ({ granted: false, canAskAgain: false }),
    prepare: async (key) => {
      id = key;
      calls.push("prepare");
      return [{ uid: "mic", name: "Built in", kind: "internal" }];
    },
    selectInput: async (key, input) => {
      expect(key).toBe(id);
      calls.push(input);
    },
    start: (key) => {
      expect(key).toBe(id);
      calls.push("start");
    },
    pause: (key) => {
      expect(key).toBe(id);
      calls.push("pause");
    },
    finish: async (key, uri) => {
      expect(key).toBe(id);
      calls.push(uri);
    },
    discard: (key) => {
      calls.push("discard:" + key);
    },
    onProgress: (listener) => {
      send = listener;
      return () => {
        calls.push("unsubscribe");
      };
    },
  };
  const uri = "file:///cache/test.m4a";
  const recorder = new AudioRecorder(
    {
      extension: ".m4a",
      sampleRate: 44100,
      numberOfChannels: 1,
      bitRate: 128000,
      isMeteringEnabled: true,
    },
    () => host,
    async () => ({
      uri,
      indexHostRecording: async () => {
        calls.push("index");
      },
    }),
    now,
  );
  const events: RecordingStatus[] = [];
  recorder.addListener("recordingStatusUpdate", (e) => events.push(e));
  return {
    recorder,
    host,
    calls,
    uri,
    events,
    get id() {
      return id;
    },
    emit: (e: Partial<VoiceProgress>) => send({ id, durationMillis: 250, ...e }),
  };
}
it("starts only on request, resumes the same input and exports once before notifying", async () => {
  const f = fixture(),
    r = f.recorder;
  await r.prepareToRecordAsync();
  expect(f.calls).toEqual(["prepare"]);
  expect(r.getAvailableInputs()).toEqual([{ uid: "mic", name: "Built in", type: "internal" }]);
  await r.setInput("mic");
  r.record();
  f.emit({ metering: -20 });
  r.pause();
  expect(r.getStatus()).toMatchObject({ isRecording: false, durationMillis: 250, metering: -20 });
  r.record();
  f.emit({ id: "other", error: "stale", durationMillis: 999 });
  expect(r.currentTime).toBe(0.25);
  const end = r.stop();
  expect(r.stop()).toBe(end);
  expect(f.calls.at(-1)).toBe(f.uri);
  expect(f.events).toEqual([]);
  await end;
  expect(f.calls).toEqual([
    "prepare",
    "mic",
    "start",
    "pause",
    "start",
    f.uri,
    "index",
    "unsubscribe",
    "discard:" + f.id,
  ]);
  expect(f.events).toEqual([
    { id: r.id, isFinished: true, hasError: false, error: null, url: f.uri },
  ]);
});
it("retires an interrupted capture and ignores its late progress", async () => {
  const f = fixture();
  await f.recorder.prepareToRecordAsync();
  f.recorder.record();
  f.emit({ error: "interrupted" });
  f.emit({ durationMillis: 500, error: "duplicate" });
  expect(f.events).toEqual([
    { id: f.recorder.id, isFinished: true, hasError: true, error: "interrupted", url: null },
  ]);
  expect(f.recorder.isRecording).toBe(false);
  expect(f.calls).not.toContain("index");
});
it("does not export or notify after failed startup", async () => {
  const f = fixture();
  f.host.prepare = async () => {
    throw new Error("permission denied");
  };
  await expect(f.recorder.prepareToRecordAsync()).rejects.toThrow("permission denied");
  expect(f.calls).toEqual(["unsubscribe", "discard:" + f.recorder.id + "-1"]);
  expect(f.events).toEqual([]);
});
it("cancels a pending preparation when released", async () => {
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<[]>();
  f.host.prepare = () => {
    started.resolve();
    return ready.promise;
  };
  const p = f.recorder.prepareToRecordAsync();
  await started.promise;
  f.recorder.release();
  ready.resolve([]);
  await expect(p).rejects.toThrow("canceled");
  expect(f.recorder.uri).toBeNull();
  expect(f.calls).not.toContain("start");
});
it("lets an export finish after release without calling the retired listener", async () => {
  const f = fixture();
  await f.recorder.prepareToRecordAsync();
  f.recorder.record();
  const p = f.recorder.stop();
  f.recorder.release();
  await p;
  expect(f.calls).toContain("index");
  expect(f.events).toEqual([]);
});
it("does not advertise a file when export fails", async () => {
  const f = fixture();
  await f.recorder.prepareToRecordAsync();
  f.recorder.record();
  f.host.finish = async () => {
    throw new Error("disk full");
  };
  await expect(f.recorder.stop()).rejects.toThrow("disk full");
  expect(f.recorder.uri).toBeNull();
  expect(f.calls).not.toContain("index");
  expect(f.events).toEqual([]);
});

it("clears the prepared path when the audio driver refuses to start", async () => {
  const f = fixture();
  await f.recorder.prepareToRecordAsync();
  f.host.start = () => {
    throw new Error("input unavailable");
  };
  expect(() => f.recorder.record()).toThrow("input unavailable");
  expect(f.recorder.getStatus()).toMatchObject({ canRecord: false, isRecording: false, url: null });
  expect(f.calls).toEqual(["prepare", "unsubscribe", "discard:" + f.id]);
});

it("never presents a discarded preparation as an exported recording", async () => {
  const f = fixture();
  await f.recorder.prepareToRecordAsync();
  f.recorder.release();
  expect(f.recorder.uri).toBeNull();
  expect(f.calls).not.toContain("index");
});

it("times short attachments before the first host sample, excluding preparation and pauses", async () => {
  let time = 0;
  const f = fixture(() => time);
  await f.recorder.prepareToRecordAsync();
  time = 500;
  f.recorder.record();
  time += 32;
  expect(f.recorder.getStatus().durationMillis).toBe(32);
  f.recorder.pause();
  time += 3000;
  expect(f.recorder.getStatus().durationMillis).toBe(32);
  f.recorder.record();
  time += 14;
  expect(f.recorder.getStatus().durationMillis).toBe(46);
  await f.recorder.stop();
  time += 150;
  expect(f.recorder.currentTime).toBe(0.046);
  await f.recorder.prepareToRecordAsync();
  expect(f.recorder.getStatus().durationMillis).toBe(0);
  f.recorder.record();
  time += 200;
  f.emit({ durationMillis: 112 });
  expect(f.recorder.getStatus().durationMillis).toBe(112);
  f.recorder.release();
});
