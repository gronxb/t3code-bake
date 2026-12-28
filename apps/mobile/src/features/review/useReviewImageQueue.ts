import { useRef, useState, type RefObject } from "react";

export function useReviewImageQueue(isMountedRef: RefObject<boolean>) {
  const [pickingImages, setPickingImages] = useState(false);
  // A paste can reach the field before a picker or an earlier paste finishes.
  // Count available slots after that work, and block same-turn submits before React renders.
  const pendingImages = useRef<Promise<void> | null>(null);
  function prepareImages(prepare: () => Promise<void>) {
    setPickingImages(true);
    const run = () => (isMountedRef.current ? prepare() : undefined);
    const previous = pendingImages.current;
    const next = (previous ?? Promise.resolve()).then(run, run);
    pendingImages.current = next;
    return next.finally(() => {
      if (pendingImages.current !== next) return;
      pendingImages.current = null;
      if (isMountedRef.current) setPickingImages(false);
    });
  }

  return { pickingImages, prepareImages, isPreparing: () => pendingImages.current !== null };
}
