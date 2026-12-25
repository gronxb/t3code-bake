import { Crypto } from "../../native/crypto/Crypto.native";
import { NotInThisVersionError } from "./absent/errors";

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

/**
 * Engine gap (#1170): `crypto.subtle` does not exist and the Crypto module hashes only UTF-8 text.
 * So this takes the bytes of a text, as all of the app's callers give, and refuses others.
 */
export async function digest(
  algorithm: CryptoDigestAlgorithm,
  data: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    throw new NotInThisVersionError("Hashing binary data");
  }
  const hex = await Crypto.digestString(algorithm, text);
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)).buffer;
}
