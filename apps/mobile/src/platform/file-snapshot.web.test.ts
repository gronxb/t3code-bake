import { expect, it, vi } from "vite-plus/test";
import "../../native/file-system/FileSystem.web";
import { FileSystem } from "../../native/file-system/FileSystem.native";
import { File } from "./file-system";
import { fileSnapshot } from "./file-snapshot.web";

it("reads isolated ranges of the opened version without encoding a whole attachment", async () => {
  const uri = "file:///cache/ranges.pdf";
  await FileSystem.writeAsString(uri, "old");
  const encode = vi.spyOn(globalThis, "btoa");
  try {
    const snapshot = await fileSnapshot(new File(uri), () =>
      FileSystem.writeAsString(uri, "%PDF-1.7"),
    );
    const header = snapshot.slice(0, 5);
    expect(new TextDecoder().decode(header)).toBe("%PDF-");
    header.fill(0);
    await FileSystem.writeAsString(uri, "replacement");
    expect(new TextDecoder().decode(snapshot.slice(0, 5))).toBe("%PDF-");
    expect(new TextDecoder().decode(snapshot.slice(5, 80))).toBe("1.7");
    expect(snapshot.slice(10, 90)).toHaveLength(0);
    expect(encode).not.toHaveBeenCalled();
  } finally {
    encode.mockRestore();
  }
});
