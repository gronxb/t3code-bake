// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { expect, it, vi } from "vite-plus/test";

import { CryptoDigestAlgorithm, digest } from "./crypto";

vi.mock("../../native/crypto/Crypto.native", () => ({
  Crypto: {
    digestString: async (algorithm: string, text: string) =>
      NodeCrypto.createHash(algorithm).update(text, "utf8").digest("hex"),
  },
}));

const encode = (text: string) => new TextEncoder().encode(text);

it.each(Object.values(CryptoDigestAlgorithm))(
  "hashes the bytes of a text with %s",
  async (name) => {
    for (const text of ["", "eyJhbGciOiJFUzI1NiJ9.e30", '{"é":"😀\\u0000"}', "\uFEFFmark"]) {
      const bytes = encode(text);
      expect(Buffer.from(await digest(name, bytes)).toString("hex")).toBe(
        NodeCrypto.createHash(name).update(bytes).digest("hex"),
      );
    }
  },
);

it("refuses bytes that are no text instead of hashing others", async () => {
  await expect(digest("SHA-256", new Uint8Array([0x68, 0xff]))).rejects.toThrow(
    "Hashing binary data is not in this version.",
  );
});
