import { expect, it } from "vite-plus/test";
import { needsWorkspaceFileContents } from "./filePath";
import { workspaceFileMode } from "./workspace-file-mode";

it.each(["index.html", "nested/index.HTM", "icons/logo.SVG"])(
  "reads %s as text without an inline browser",
  (path) => {
    for (const override of [null, { path, mode: "preview" as const }]) {
      const mode = workspaceFileMode(path, null, override, false);
      expect(mode.resolvedActiveMode).toBe("source");
      expect(mode.canToggleMode).toBe(false);
      expect(
        needsWorkspaceFileContents({
          relativePath: path,
          metadataKind: "file",
          activeMode: mode.resolvedActiveMode,
        }),
      ).toBe(true);
    }
  },
);

it.each(["index.html", "page.htm", "icon.svg", "rows.csv"])(
  "opens line links in %s as source and allows an explicit preview",
  (path) => {
    expect(workspaceFileMode(path, null, null, true).resolvedActiveMode).toBe("preview");
    expect(workspaceFileMode(path, 42, null, true)).toMatchObject({
      resolvedActiveMode: "source",
      canToggleMode: true,
    });
    expect(workspaceFileMode(path, 42, { path, mode: "preview" }, true).resolvedActiveMode).toBe(
      "preview",
    );
  },
);

it.each(["image.png", "book.pdf", "music.mp3", "clip.mp4", "book.epub"])(
  "keeps %s in its own viewer",
  (path) => {
    const mode = workspaceFileMode(path, 20, null, false);
    expect(mode.resolvedActiveMode).toBe("preview");
    expect(
      needsWorkspaceFileContents({
        relativePath: path,
        metadataKind: "file",
        activeMode: mode.resolvedActiveMode,
      }),
    ).toBe(false);
  },
);

it("keeps Markdown in source by default and scopes overrides to the chosen file", () => {
  const override = { path: "notes.md", mode: "preview" as const };
  expect(workspaceFileMode("other.md", null, override, false).resolvedActiveMode).toBe("source");
  expect(workspaceFileMode("notes.md", null, override, false).resolvedActiveMode).toBe("preview");
});
