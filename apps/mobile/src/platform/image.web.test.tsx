import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { Image, type ImageProps } from "./image";

const shown = () => [...document.querySelectorAll("img")].map((image) => image.src);

it("keeps the placeholder under a picture until that one is loaded", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onLoad = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const show = (props: ImageProps) =>
    act(async () => root.render(<Image {...props} onLoad={onLoad} />));
  const sent = "https://pictures.test/sent.png";
  const stored = "https://pictures.test/stored.png";

  await show({ source: { uri: sent }, placeholder: { uri: sent } });
  expect(shown()).toEqual([sent]);
  const first = document.querySelector("img")!;
  await act(async () => first.dispatchEvent(new Event("load")));
  expect(onLoad).toHaveBeenCalledTimes(1);

  await show({ source: { uri: stored }, placeholder: { uri: sent } });
  expect(shown()).toEqual([sent, stored]);
  expect(document.querySelector("img")).toBe(first);
  // The picture below tells nobody that it is there.
  await act(async () => first.dispatchEvent(new Event("load")));
  expect(onLoad).toHaveBeenCalledTimes(1);

  await act(async () => document.querySelectorAll("img")[1]!.dispatchEvent(new Event("load")));
  expect(onLoad).toHaveBeenCalledTimes(2);
  expect(shown()).toEqual([stored]);

  await show({ source: null, placeholder: { uri: sent } });
  expect(shown()).toEqual([sent]);

  // Reusing a row for the same address still creates a new image to load.
  await show({ source: stored, placeholder: sent });
  expect(shown()).toEqual([sent, stored]);
  const pending = document.querySelectorAll("img")[1]!;
  const next = "https://pictures.test/next.png";
  await show({ source: next, placeholder: sent });
  await act(async () => pending.dispatchEvent(new Event("load")));
  expect(shown()).toEqual([sent, next]);
  expect(onLoad).toHaveBeenCalledTimes(2);
  await act(async () => document.querySelectorAll("img")[1]!.dispatchEvent(new Event("load")));
  expect(shown()).toEqual([next]);
  expect(onLoad).toHaveBeenCalledTimes(3);
  await act(async () => root.unmount());
});

it("draws one picture without a placeholder", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  document.querySelectorAll("img").forEach((image) => image.remove());
  await act(async () => root.render(<Image source="https://pictures.test/a.png" />));
  expect(shown()).toEqual(["https://pictures.test/a.png"]);
});
