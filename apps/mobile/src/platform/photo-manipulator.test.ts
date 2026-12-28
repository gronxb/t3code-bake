import { expect, it } from "vite-plus/test";
import type {
  PhotoEdit,
  PhotoEditor,
  PhotoSource,
} from "../../native/photo-editor/PhotoEditor.native";
import { createPhotoManipulator } from "./photo-manipulator";

function cameraRoll() {
  const renders: Array<{ source: PhotoSource; edits: PhotoEdit[] }> = [];
  const released: string[] = [];
  const editor: PhotoEditor = {
    async render(source, edits) {
      renders.push({ source, edits });
      return { handle: String(renders.length), width: 300, height: 200 };
    },
    async save() {},
    release(handle) {
      released.push(handle);
    },
  };
  const manipulator = createPhotoManipulator(
    () => editor,
    async (_, pixels) => ({
      uri: "file:///cache/" + pixels.handle,
      width: pixels.width,
      height: pixels.height,
    }),
  );
  return { manipulator, renders, released };
}

it("keeps the render snapshot independent of future edits and releases", async () => {
  const { manipulator, renders, released } = cameraRoll();
  const context = manipulator
    .manipulate("file:///camera.jpg", { maxWidth: 1024 })
    .crop({ originX: 0, originY: 12, width: 600, height: 400 })
    .rotate(90)
    .flip("vertical")
    .resize({ width: 300, height: null });
  const render = context.renderAsync();
  context.rotate(180);
  context.release();
  const photo = await render;
  expect(renders).toEqual([
    {
      source: { uri: "file:///camera.jpg", maxWidth: 1024 },
      edits: [
        { kind: "crop", originX: 0, originY: 12, width: 600, height: 400 },
        { kind: "rotate", degrees: 90 },
        { kind: "vertical" },
        { kind: "resize", width: 300 },
      ],
    },
  ]);
  await expect(context.renderAsync()).rejects.toThrow("released");
  const resized = await manipulator.manipulate(photo).resize({ height: 100 }).renderAsync();
  expect(renders[1]?.source).toEqual({ handle: "1" });
  photo.release();
  photo.release();
  expect(released).toEqual(["1"]);
  await expect(photo.saveAsync()).rejects.toThrow("released");
  await expect(manipulator.manipulate(photo).renderAsync()).rejects.toThrow("released");
  expect(await resized.saveAsync()).toMatchObject({ uri: "file:///cache/2" });
  resized.release();
  expect(released).toEqual(["1", "2"]);
});

it("rejects invalid edits before dispatching to the host", async () => {
  const { manipulator, renders } = cameraRoll();
  const context = manipulator.manipulate("file:///photo.png");
  expect(() => context.resize({})).toThrow();
  expect(() => context.resize({ width: 0 })).toThrow();
  expect(() => context.rotate(NaN)).toThrow();
  expect(() => context.flip("unknown")).toThrow();
  expect(() => context.crop({ originX: -1, originY: 0, width: 5, height: 5 })).toThrow();
  await expect(
    manipulator.manipulate("file:///photo.png", { maxWidth: Infinity }).renderAsync(),
  ).rejects.toThrow();
  expect(renders).toEqual([]);
});
