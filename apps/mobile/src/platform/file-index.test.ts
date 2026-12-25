import { expect, it } from "vite-plus/test";

import {
  addDirectory,
  childrenOf,
  joinUri,
  moveInIndex,
  nameOfUri,
  removeFromIndex,
  type FileIndex,
} from "./file-index";

it("joins parts of an address and stays under its root", () => {
  expect(joinUri("file:///data/files/", "outbox", "a%20b.json")).toBe(
    "file:///data/files/outbox/a%20b.json",
  );
  expect(joinUri("file:///data", "..", "..", "x")).toBe("file:///x");
  // Android gives its folders with one slash.
  expect(joinUri("file:/data/files/", "drafts.json")).toBe("file:///data/files/drafts.json");
  expect(nameOfUri("file:///data/a%20b.json")).toBe("a b.json");
});

it("moves, lists and removes a directory with what it holds", () => {
  const index: FileIndex = new Map([["file:///d", "directory"]]);
  addDirectory(index, "file:///d/one/two");
  index.set("file:///d/one/two/f", 3);
  moveInIndex(index, "file:///d/one", "file:///d/three");
  expect(childrenOf(index, "file:///d")).toEqual([["file:///d/three", "directory"]]);
  expect(index.get("file:///d/three/two/f")).toBe(3);
  removeFromIndex(index, "file:///d/three");
  expect([...index.keys()]).toEqual(["file:///d"]);
});
