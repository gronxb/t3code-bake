// Crypto: cryptographic digests (SHA-256, SHA-384, SHA-512, SHA-1, MD5), HMAC signatures,
// and cryptographically secure random bytes.
//
//   import { Crypto } from '../native/crypto/Crypto.native';
//   const hash = await Crypto.digestString('SHA-256', 'hello');
//   const sig = await Crypto.hmac({ algorithm: 'SHA-256', key: 'secret', data: 'message', encoding: 'base64' });
//   const nonce = await Crypto.randomBytes(32, 'hex');
//
// The spec for Crypto.swift (iOS and macOS: CryptoKit + SecRandomCopyBytes), Crypto.kt
// (Android: MessageDigest + Mac + SecureRandom), crypto.rs (Windows: BCrypt CNG) and
// Crypto.web.ts.
import { NativeModuleRegistry, type Int, type NativeModule } from '@bake-native/core';

/** Hash / HMAC digest algorithm. */
export type DigestAlgorithm = 'SHA-256' | 'SHA-384' | 'SHA-512' | 'SHA-1' | 'MD5';

/** Output string encoding for binary digests and random bytes. */
export type DigestEncoding = 'hex' | 'base64';

/** Parameters for computing an HMAC signature. */
export interface HmacOptions {
  /** Hash algorithm used for the HMAC. */
  algorithm: DigestAlgorithm;
  /** Non-empty UTF-8 secret key (`E_ARGUMENT` if empty). */
  key: string;
  /** UTF-8 message payload to sign. */
  data: string;
  /** Output encoding (defaults to `'hex'`). */
  encoding?: DigestEncoding;
}

/**
 * Cryptographic hashing, HMAC signing, and CSPRNG random byte generation.
 * @throws E_ARGUMENT empty HMAC key, out-of-range byteCount (must satisfy `1 <= byteCount <= 1048576`), or invalid argument
 * @throws E_UNAVAILABLE WebCrypto APIs are unavailable (e.g. insecure browser context without `crypto.subtle`)
 * @throws E_FAILED cryptographic operation failed
 */
export interface Crypto extends NativeModule {
  /** Computes the digest of UTF-8 `data` encoded as hex (default) or base64. */
  digestString(algorithm: DigestAlgorithm, data: string, encoding?: DigestEncoding): Promise<string>;
  /** Computes an HMAC signature encoded as hex (default) or base64; requires a non-empty `key`. */
  hmac(options: HmacOptions): Promise<string>;
  /** Generates `byteCount` (`1 <= byteCount <= 1048576`) cryptographically secure random bytes encoded as hex (default) or base64. */
  randomBytes(byteCount: Int, encoding?: DigestEncoding): Promise<string>;
}

export const Crypto = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<Crypto>('Crypto');

declare module '@bake-native/core' {
  interface NativeModules {
    Crypto: Crypto;
  }
}
