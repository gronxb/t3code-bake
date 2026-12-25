import { Crypto } from "../../native/crypto/Crypto.native";

export const CryptoDigestAlgorithm = {
  MD5: "MD5",
  SHA1: "SHA-1",
  SHA256: "SHA-256",
  SHA384: "SHA-384",
  SHA512: "SHA-512",
} as const;
export type CryptoDigestAlgorithm =
  (typeof CryptoDigestAlgorithm)[keyof typeof CryptoDigestAlgorithm];

export const randomUUID = (): string => globalThis.crypto.randomUUID();

export const getRandomBytes = (size: number): Uint8Array =>
  globalThis.crypto.getRandomValues(new Uint8Array(size));

export const digestStringAsync = (algorithm: CryptoDigestAlgorithm, data: string) =>
  Crypto.digestString(algorithm, data);

// Engine gap: `crypto.subtle` does not exist and the Crypto module hashes only UTF-8 text, so the
// hash of bytes (features/cloud/dpop.ts) has no counterpart. `digest` stays missing here.
