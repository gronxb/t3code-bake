import { filePreviewDelimiter } from "@t3tools/shared/delimitedPreview";
import {
  filePreviewKind,
  isWorkspaceBrowserPreviewPath,
  isWorkspaceImagePreviewPath,
} from "@t3tools/shared/filePreview";
import {
  isAudioPreviewFile,
  isMarkdownPreviewFile,
  isSvgImagePreviewFile,
  isVideoPreviewFile,
} from "./filePath";

export type FileViewMode = "preview" | "source";

export function workspaceFileMode(
  relativePath: string | null,
  targetLine: number | null,
  modeOverride: { readonly path: string; readonly mode: FileViewMode } | null,
  hasWebView: boolean,
) {
  const isVideoFile = relativePath !== null && isVideoPreviewFile(relativePath);
  const isAudioFile = relativePath !== null && !isVideoFile && isAudioPreviewFile(relativePath);
  const kind = relativePath === null ? null : filePreviewKind({ name: relativePath });
  const isEpubFile = kind === "epub";
  const isBrowserFile =
    relativePath !== null && !isVideoFile && isWorkspaceBrowserPreviewPath(relativePath);
  const isImageFile =
    relativePath !== null && !isVideoFile && isWorkspaceImagePreviewPath(relativePath);
  const isSvg = relativePath !== null && isSvgImagePreviewFile(relativePath);
  const webDocument = kind === "html" || isSvg;
  const delimited = relativePath !== null && filePreviewDelimiter({ name: relativePath }) !== null;
  const markdown = relativePath !== null && isMarkdownPreviewFile(relativePath);
  const canToggleMode = webDocument ? hasWebView : markdown || delimited || isBrowserFile;
  const defaultSource = markdown || (targetLine !== null && (webDocument || delimited));
  const previewOnly = isVideoFile || isAudioFile || isEpubFile || (isImageFile && !isSvg);
  let resolvedActiveMode: FileViewMode = previewOnly ? "preview" : "source";
  if (canToggleMode) {
    resolvedActiveMode =
      modeOverride?.path === relativePath
        ? modeOverride.mode
        : defaultSource
          ? "source"
          : "preview";
  }
  return {
    isVideoFile,
    isAudioFile,
    isEpubFile,
    isBrowserFile,
    isImageFile,
    resolvedActiveMode,
    canToggleMode,
  };
}
