import { getMessages } from "gt-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  directories: new Set<string>(),
  deleted: vi.fn(),
  download: vi.fn(),
  copy: vi.fn(),
  write: vi.fn(),
  share: vi.fn(),
  shareFromSource: vi.fn(),
  available: vi.fn(),
  open: vi.fn(),
  uuid: vi.fn(),
}));

vi.mock("../platform/file-system", async () => {
  const { fileUri } = await import("../platform/file-index");
  class Directory {
    readonly uri: string;

    constructor(...parts: Array<string | Directory>) {
      this.uri = parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
    }

    get name(): string {
      return this.uri.split("/").at(-1)!;
    }

    get exists(): boolean {
      return mocks.directories.has(this.uri);
    }

    create(): void {
      mocks.directories.add(this.uri);
    }

    list(): Directory[] {
      const prefix = `${this.uri}/`;
      return [...mocks.directories]
        .filter((uri) => uri.startsWith(prefix) && !uri.slice(prefix.length).includes("/"))
        .map((uri) => new Directory(uri));
    }

    delete(): void {
      mocks.deleted(this.uri);
      mocks.directories.delete(this.uri);
    }
  }

  class File {
    static downloadFileAsync = mocks.download;
    write = mocks.write;
    readonly uri: string;

    constructor(source: Directory | string, name?: string) {
      this.uri = typeof source === "string" ? source : fileUri(source.uri, name!);
    }

    async copy(destination: File): Promise<void> {
      await mocks.copy(this.uri, destination.uri);
    }
  }

  return {
    loadFileIndex: async () => {},
    Directory,
    File,
    Paths: { cache: "file:///cache" },
  };
});

vi.mock("@bake-native/core", () => ({
  NativeModuleRegistry: {
    get: (name: string) => (name === "DocumentViewer" ? { openFile: mocks.open } : null),
  },
}));

vi.mock("../platform/absent/sharing", () => ({
  isAvailableAsync: mocks.available,
  shareAsync: mocks.share,
}));

vi.mock("./uuid", () => ({ uuidv4: mocks.uuid }));
vi.mock("./shareFileFromSource", () => ({ shareFileFromSource: mocks.shareFromSource }));

import {
  downloadAndShareAttachment,
  openAttachmentInViewer,
  nativeViewerErrorMessage,
  downloadAttachmentForPreview,
  shareLocalAttachment,
  shareGeneratedAttachment,
} from "./attachmentDownload";
import { isForegroundHandoffActive } from "./foreground-handoff";

const NOW = 1_787_990_400_000;
const input = {
  url: "https://chosen-environment.example/api/assets/signed-token/report.pdf",
  attachment: { name: "report.pdf", mimeType: "application/pdf" },
};

beforeEach(() => {
  mocks.open.mockReset();
  mocks.open.mockResolvedValue(undefined);
  mocks.directories.clear();
  mocks.deleted.mockReset();
  mocks.download.mockReset();
  mocks.copy.mockReset();
  mocks.write.mockReset();
  mocks.share.mockReset();
  mocks.shareFromSource.mockReset();
  mocks.available.mockReset();
  mocks.uuid.mockReset();
  mocks.download.mockImplementation(async (_url: string, file: { uri: string }) => file);
  mocks.copy.mockResolvedValue(undefined);
  mocks.share.mockResolvedValue(undefined);
  mocks.shareFromSource.mockResolvedValue(undefined);
  mocks.available.mockResolvedValue(true);
  let sequence = 0;
  mocks.uuid.mockImplementation(
    () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
  );
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(isForegroundHandoffActive()).toBe(false);
});

it("waits for generated file bytes before handing them to the share sheet", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  mocks.write.mockReturnValue(pending);
  const operation = shareGeneratedAttachment({
    attachment: input.attachment,
    bytes: new Uint8Array([1, 2]),
    signal: new AbortController().signal,
  });
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledOnce());
  const early = mocks.share.mock.calls.length;
  finish();
  expect(await operation).toBe(true);
  expect(early).toBe(0);
  expect(mocks.share).toHaveBeenCalledOnce();
});

it("discards the generated file when sharing is canceled during the write", async () => {
  const controller = new AbortController();
  mocks.write.mockImplementation(async () => controller.abort());
  expect(
    await shareGeneratedAttachment({
      attachment: input.attachment,
      bytes: new Uint8Array([1]),
      signal: controller.signal,
    }),
  ).toBe(false);
  expect(mocks.share).not.toHaveBeenCalled();
  expect(mocks.deleted).toHaveBeenCalledOnce();
});

it("reports a failed generated file write and cleans up without sharing", async () => {
  mocks.write.mockRejectedValue(new Error("disk full"));
  await expect(
    shareGeneratedAttachment({
      attachment: input.attachment,
      bytes: new Uint8Array([1]),
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow("disk full");
  expect(mocks.share).not.toHaveBeenCalled();
  expect(mocks.deleted).toHaveBeenCalledOnce();
});

describe("downloadAndShareAttachment", () => {
  it("downloads the chosen environment's signed URL and shares the local file", async () => {
    const controller = new AbortController();
    await downloadAndShareAttachment({ ...input, signal: controller.signal });

    expect(mocks.download).toHaveBeenCalledWith(
      input.url,
      expect.objectContaining({ uri: expect.stringMatching(/\/report\.pdf$/) }),
      { signal: controller.signal },
    );
    expect(mocks.share).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
      {
        mimeType: "application/pdf",
        dialogTitle: "report.pdf",
      },
    );
    expect(mocks.deleted).not.toHaveBeenCalled();
  });

  it.each([
    ["../../résumé.pdf", "application/pdf", "résumé.pdf"],
    ["Generated clip", "video/mp4", "Generated clip.mp4"],
    ["clip: 12?*|.mp4", "video/mp4", "clip_ 12___.mp4"],
    ["dir/CON.jpg", "image/jpeg", "_CON.jpg"],
    ["nested/aux .MP4 ", "video/mp4", "_aux .MP4"],
    ["folder/clip... ", "video/mp4", "clip.mp4"],
  ])("uses a safe basename for %j (%s)", async (name, mimeType, expected) => {
    await downloadAndShareAttachment({
      ...input,
      attachment: { name, mimeType },
      signal: new AbortController().signal,
    });
    const file = mocks.download.mock.calls[0]![1] as { uri: string };
    expect(decodeURIComponent(file.uri.split("/").at(-1)!)).toBe(expected);
  });
});

describe("attachment preview files", () => {
  it("downloads for playback without requiring a share sheet and removes the file on close", async () => {
    mocks.available.mockResolvedValue(false);
    const file = await downloadAttachmentForPreview({
      ...input,
      signal: new AbortController().signal,
    });
    expect(file?.uri.endsWith("/report.pdf")).toBe(true);
    expect(mocks.available).not.toHaveBeenCalled();
    expect(mocks.deleted).not.toHaveBeenCalled();
    file?.dispose();
    file?.dispose();
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });

  it("copies a local original before sharing without downloading or deleting the source", async () => {
    const uri = "file:///documents/draft/report.pdf";
    await shareLocalAttachment({
      uri,
      attachment: input.attachment,
      signal: new AbortController().signal,
    });
    expect(mocks.copy).toHaveBeenCalledWith(
      uri,
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
    );
    expect(mocks.share).toHaveBeenCalledWith(mocks.copy.mock.calls[0]![1], expect.any(Object));
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.deleted).not.toHaveBeenCalled();
  });
});

it("keeps the attachment handoff active until Android returns from the viewer", async () => {
  const signal = new AbortController().signal;
  let finish!: () => void;
  mocks.open.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const opening = openAttachmentInViewer({
    uri: "file:///draft/report.pdf",
    attachment: { name: "report.pdf", mimeType: "application/pdf; charset=utf-8" },
    signal,
  });
  await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledOnce());
  const staged = mocks.copy.mock.calls[0]?.[1];
  expect(staged).toMatch(/^file:\/\/\/cache\/t3-attachment-downloads\/[^/]+\/report\.pdf$/);
  expect(mocks.open).toHaveBeenCalledWith(staged, "application/pdf");
  expect(isForegroundHandoffActive()).toBe(true);
  finish();
  await opening;
  expect(isForegroundHandoffActive()).toBe(false);
  expect(mocks.deleted).not.toHaveBeenCalled();
});

it("releases the handoff and removes the copy when no viewer opens", async () => {
  mocks.open.mockRejectedValueOnce(new Error("no viewer"));
  await expect(
    openAttachmentInViewer({
      uri: input.url,
      attachment: input.attachment,
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow("no viewer");
  expect(isForegroundHandoffActive()).toBe(false);
  expect(mocks.deleted).toHaveBeenCalledOnce();
});

it("preserves literal percent escapes in the file name handed to Android", async () => {
  const name = "report%20#한.pdf";
  await openAttachmentInViewer({
    uri: input.url,
    attachment: { ...input.attachment, name },
    signal: new AbortController().signal,
  });
  expect(mocks.open.mock.calls[0]?.[0].split("/").at(-1)).toBe(encodeURIComponent(name));
});

it("distinguishes a missing Android viewer from a failed download", async () => {
  const m = await getMessages();
  const absent = nativeViewerErrorMessage(
    new Error("no app available to handle document viewer"),
    m,
  );
  expect(absent).toBe(nativeViewerErrorMessage(new Error("ActivityNotFoundException"), m));
  expect(absent).not.toBe(nativeViewerErrorMessage(new Error("connection lost"), m));
});
