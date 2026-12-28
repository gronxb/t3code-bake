import type { MediaPickerOptions } from "../../native/activity-result/ActivityResult.native";

export interface LibraryOptions {
  readonly mediaTypes: ReadonlyArray<"images" | "videos">;
  readonly allowsMultipleSelection?: boolean;
  readonly selectionLimit?: number;
  readonly [option: string]: unknown;
}

export function mediaPickerOptions(options: LibraryOptions): MediaPickerOptions {
  const videos = options.mediaTypes.includes("videos");
  const images = options.mediaTypes.includes("images");
  return {
    kind: videos ? (images ? "all" : "videos") : "images",
    multiple: options.allowsMultipleSelection,
    selectionLimit: options.selectionLimit,
  };
}
