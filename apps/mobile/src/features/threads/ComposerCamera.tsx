import { useIsFocused, useRoute } from "@react-navigation/core";
import { fitImageAttachmentSize } from "@t3tools/client-runtime/image-attachment-size";
import { Camera, CameraView, type CameraType } from "../../platform/absent/camera";
import type { ImageManipulatorContext, ImageRef } from "../../platform/absent/pickers";
import type { ImagePickerResult } from "../../platform/pickers";
import { useGT } from "gt-react";
import { use, useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { AppState, Dimensions, Linking, StyleSheet } from "@bake-native/react";
import { Platform } from "../../platform/host-platform";
import { Pressable, View } from "../../platform/views";
import { KeyboardController } from "../../platform/keyboard";

import { CameraPanel } from "../../components/ui/CameraPanel";
import * as Dialog from "../../components/ui/Dialog";
import { removeTemporaryCapture } from "../../lib/composerImages";
import { TouchTrack } from "../../lib/touchTrack";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";

const loadCameraPicker = () => import("../../platform/pickers");

type Capture = {
  readonly maxVideoBytes: number;
  resolve: (result: ImagePickerResult | null) => boolean;
  reject: (error: unknown) => void;
};

export function useComposerCamera() {
  const gt = useGT();
  const pending = useRef<Capture | null>(null);
  const [capture, setCapture] = useState<Capture | null>(null);

  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const active = useIsFocused() && tabActive;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a retained screen can lose focus while permission or capture is pending
  useEffect(() => {
    if (!active) return;
    return () => {
      pending.current?.resolve(null);
    };
  }, [active]);

  const captureMedia = (maxVideoBytes: number, systemMode?: "photo" | "video") => {
    if (!active || pending.current) return Promise.resolve(null);
    const { promise, resolve, reject } = Promise.withResolvers<ImagePickerResult | null>();
    const request: Capture = {
      maxVideoBytes,
      resolve(result) {
        if (pending.current !== request) return false;
        pending.current = null;
        setCapture(null);
        resolve(result);
        return true;
      },
      reject(error) {
        if (pending.current !== request) return;
        pending.current = null;
        setCapture(null);
        reject(error);
      },
    };
    pending.current = request;
    const open = async () => {
      if (systemMode) {
        const { captureFromCamera } = await loadCameraPicker();
        if (pending.current !== request) return;
        void KeyboardController.dismiss();
        const result = await captureFromCamera(systemMode);
        if (!request.resolve(result) && !result.canceled) {
          for (const asset of result.assets) await removeTemporaryCapture(asset.uri);
        }
        return;
      }
      let permission = await Camera.getCameraPermissionsAsync();
      if (pending.current !== request) return;
      if (!permission.granted && permission.canAskAgain) {
        permission = await Camera.requestCameraPermissionsAsync();
      }
      if (pending.current !== request) return;
      if (permission.granted) {
        void KeyboardController.dismiss();
        setCapture(request);
        return;
      }
      request.resolve(null);
      if (!permission.canAskAgain) {
        Dialog.alert(
          gt`Camera access needed`,
          gt`Camera access was denied for this app. Open Settings to enable it.`,
          [
            { text: gt`Cancel`, style: "cancel" },
            { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
          ],
        );
      }
    };
    void open().catch(request.reject);
    return promise;
  };

  return { camera: capture && <ComposerCamera request={capture} />, captureMedia };
}

async function capturePhoto(camera: CameraView, previewRatio: number) {
  if (Platform.OS !== "android") return camera.takePictureAsync({ quality: 0.9 });

  // Expo crops on iOS. Android's CameraX fills the preview but returns the whole sensor frame.
  const screen = Dimensions.get("screen");
  const landscapeScreen = screen.width > screen.height;
  const photo = await camera.takePictureAsync({ pictureRef: true });
  let edit: ImageManipulatorContext | undefined;
  let framed: ImageRef | undefined;
  try {
    const { ImageManipulator, SaveFormat } = await import("../../platform/absent/pickers");
    // CameraX rotates the photo with the phone even when the display is locked.
    const landscapePhoto = photo.width > photo.height;
    const ratio = landscapePhoto === landscapeScreen ? previewRatio : 1 / previewRatio;
    const width = Math.min(photo.width, Math.round(photo.height * ratio));
    const height = Math.min(photo.height, Math.round(photo.width / ratio));
    edit = ImageManipulator.manipulate(photo);
    edit.crop({
      originX: Math.floor((photo.width - width) / 2),
      originY: Math.floor((photo.height - height) / 2),
      width,
      height,
    });
    const size = fitImageAttachmentSize({ width, height });
    if (size) edit.resize(size);
    framed = await edit.renderAsync();
    return await framed.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
  } finally {
    framed?.release();
    edit?.release();
    photo.release();
  }
}

type Phase =
  | "starting"
  | "ready"
  | "capturing"
  | "permission"
  | "openingVideo"
  | "cancelOpening"
  | "startingRecorder"
  | "recording"
  | "stopping";
type CameraEvent =
  | "photoReady"
  | "tap"
  | "hold"
  | "granted"
  | "release"
  | "videoReady"
  | "progress";

function transition(phase: Phase, event: CameraEvent): Phase {
  switch (event) {
    case "photoReady":
      return phase === "starting" ? "ready" : phase;
    case "tap":
      return phase === "ready" ? "capturing" : phase;
    case "hold":
      return phase === "ready" ? "permission" : phase;
    case "granted":
      return phase === "permission" ? "openingVideo" : phase;
    case "videoReady":
      if (phase === "cancelOpening") return "starting";
      return phase === "openingVideo" ? "startingRecorder" : phase;
    case "progress":
      return phase === "startingRecorder" ? "recording" : phase;
    case "release":
      if (phase === "permission") return "ready";
      // Finish switching modes even if grant and release arrive in the same render.
      if (phase === "openingVideo") return "cancelOpening";
      if (phase === "startingRecorder") return "starting";
      return phase === "recording" ? "stopping" : phase;
  }
}

function ComposerCamera({ request }: { request: Capture }) {
  const overSheet = useRoute().name === "ThreadReviewComment";
  const gt = useGT();
  const camera = useRef<CameraView>(null);
  const requestingMicrophone = useRef(false);
  const touch = useRef<{ id: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const [touches] = useState(() => new TouchTrack());
  const previewRatio = useRef(0);
  const [facing, setFacing] = useState<CameraType>("back");
  const [phase, dispatch] = useReducer(transition, "starting");
  const recording = phase === "startingRecorder" || phase === "recording";
  const video =
    phase === "openingVideo" || phase === "cancelOpening" || recording || phase === "stopping";
  const canRecord = request.maxVideoBytes > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Expo can return a partial movie as soon as iOS becomes inactive.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (requestingMicrophone.current) return;
      if (state === "background" || (state === "inactive" && video)) request.resolve(null);
    });
    return () => {
      clearTimeout(touch.current?.timer);
      subscription.remove();
    };
  }, [request, video]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a microphone prompt can outlive the gesture that requested it.
  useEffect(() => {
    if (phase !== "permission") return;
    let current = true;
    const authorize = async () => {
      const permission = await Camera.getMicrophonePermissionsAsync();
      if (!current) return;
      if (permission.granted) return dispatch("granted");
      // Android's permission activity backgrounds the app and interrupts the original hold.
      let result = permission;
      if (permission.canAskAgain) {
        requestingMicrophone.current = true;
        result = await Camera.requestMicrophonePermissionsAsync().finally(() => {
          requestingMicrophone.current = false;
        });
      }
      if (current) dispatch("release");
      if (!result.granted && !result.canAskAgain && request.resolve(null)) {
        Dialog.alert(
          gt`Microphone access`,
          gt`Allow microphone access in Settings to record video with sound.`,
          [
            { text: gt`Cancel`, style: "cancel" },
            { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
          ],
        );
      }
    };
    void authorize().catch(request.reject);
    return () => {
      current = false;
    };
  }, [gt, phase, request]);

  const savingClip = useEffectEvent(() => phase === "stopping");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the native recording alive only while the shutter is held.
  useEffect(() => {
    const recorder = camera.current;
    if (!recording || !recorder) return;
    let discarded = false;
    const record = async () => {
      const clip = await recorder.recordAsync({
        progressUpdateInterval: 0.1,
        // The container still needs room for metadata after the recorder reaches the limit.
        maxFileSize: Math.max(1, Math.floor(request.maxVideoBytes * 0.95)),
      });
      if (discarded) {
        if (clip) await removeTemporaryCapture(clip.uri);
        return;
      }
      if (!clip) return request.resolve(null);
      const mov = clip.uri.toLowerCase().endsWith(".mov");
      const accepted = request.resolve({
        canceled: false,
        assets: [
          {
            uri: clip.uri,
            type: "video",
            width: 0,
            height: 0,
            mimeType: mov ? "video/quicktime" : "video/mp4",
            fileName: mov ? "video.mov" : "video.mp4",
          },
        ],
      });
      if (!accepted) await removeTemporaryCapture(clip.uri);
    };
    void record().catch((error) => {
      if (!discarded) request.reject(error);
    });
    return () => {
      discarded = !savingClip();
      recorder.stopRecording();
    };
  }, [recording, request]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- CameraX can stay pending without sending Expo a mount error.
  useEffect(() => {
    if (phase === "ready" || phase === "permission" || phase === "recording") return;
    const timeout = setTimeout(() => {
      request.reject(new Error(`Timed out during ${phase} on the ${facing} camera`));
    }, 15_000);
    return () => clearTimeout(timeout);
  }, [facing, phase, request]);

  const close = () => {
    request.resolve(null);
  };
  const shoot = async () => {
    if (
      phase !== "ready" ||
      !camera.current ||
      (Platform.OS === "android" && !previewRatio.current)
    )
      return;
    dispatch("tap");
    try {
      const { uri, width, height } = await capturePhoto(camera.current, previewRatio.current);
      const accepted = request.resolve({
        canceled: false,
        assets: [
          { uri, width, height, type: "image", mimeType: "image/jpeg", fileName: "photo.jpg" },
        ],
      });
      if (!accepted) await removeTemporaryCapture(uri);
    } catch (error) {
      request.reject(error);
    }
  };
  return (
    <CameraPanel
      overSheet={overSheet}
      onClose={close}
      preview={
        <CameraView
          ref={camera}
          // Android unbinds all cameras when a view is destroyed. iOS only signals ready on mount.
          key={Platform.OS === "ios" && video ? "video" : facing}
          mode={video ? "video" : "picture"}
          mute={false}
          videoQuality="720p"
          facing={facing}
          responsiveOrientationWhenOrientationLocked
          onLayout={({ nativeEvent: { layout } }) => {
            previewRatio.current = layout.height > 0 ? layout.width / layout.height : 0;
          }}
          style={StyleSheet.absoluteFill}
          onCameraReady={() => dispatch(video ? "videoReady" : "photoReady")}
          onRecordingProgress={({ duration }) => {
            // Camera readiness can precede the first frame by hundreds of milliseconds.
            if (phase === "startingRecorder" && duration > 0) dispatch("progress");
          }}
          onMountError={(error) => {
            if (facing === "back" && phase === "starting") {
              setFacing("front");
            } else {
              request.reject(error);
            }
          }}
        />
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          phase === "recording"
            ? gt`Recording video`
            : canRecord
              ? gt`Tap for a photo or hold to record video with sound`
              : gt`Take Photo`
        }
        accessibilityActions={
          canRecord && phase === "ready"
            ? [{ name: "startVideo", label: gt`Record video` }]
            : phase === "recording"
              ? [{ name: "stopVideo", label: gt`Stop recording video` }]
              : undefined
        }
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "startVideo" && canRecord) dispatch("hold");
          if (nativeEvent.actionName === "stopVideo" && recording) dispatch("release");
        }}
        disabled={
          phase === "starting" ||
          phase === "capturing" ||
          phase === "stopping" ||
          phase === "cancelOpening"
        }
        onPointerDown={({ pointerId: id }) => {
          touches.down(id);
          if (!canRecord || touches.count !== 1) return;
          if (phase === "recording") {
            touch.current = { id };
            return;
          }
          if (phase !== "ready") return;
          // Pressable cancels a long press after 10 points of movement, even inside the shutter.
          const timer = setTimeout(() => {
            touch.current = { id };
            dispatch("hold");
          }, 400);
          touch.current = { id, timer };
        }}
        onPointerMove={(event) => {
          const press = touch.current;
          if (press?.timer === undefined || event.pointerId !== press.id) return;
          const { left, top } = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - left;
          const y = event.clientY - top;
          if (x < 0 || y < 0 || x >= 80 || y >= 80) {
            clearTimeout(press.timer);
            touch.current = null;
          }
        }}
        onPointerUp={({ pointerId }) => {
          touches.up(pointerId, performance.now());
          const press = touch.current;
          if (press?.id !== pointerId) return;
          touch.current = null;
          if (press.timer !== undefined) {
            clearTimeout(press.timer);
            void shoot();
          } else {
            dispatch("release");
          }
        }}
        onPointerCancel={({ pointerId }) => {
          touches.up(pointerId, performance.now());
          const press = touch.current;
          touch.current = null;
          clearTimeout(press?.timer);
          if (press && press.timer === undefined && video) close();
          else dispatch("release");
        }}
        onPress={() => {
          // The finger's own events took the photo; only a screen reader presses without one.
          if (canRecord && touches.isTouch(performance.now())) return;
          if (recording) dispatch("release");
          else void shoot();
        }}
        className="size-[80px] items-center justify-center rounded-full border-4 border-white bg-black/25 active:opacity-70 disabled:opacity-50"
      >
        <View
          pointerEvents="none"
          className={
            phase === "recording"
              ? "size-[64px] rounded-full bg-red-500"
              : "size-[64px] rounded-full bg-white"
          }
        />
      </Pressable>
    </CameraPanel>
  );
}
