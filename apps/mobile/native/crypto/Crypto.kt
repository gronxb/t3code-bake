// Crypto on Android: java.security.MessageDigest, javax.crypto.Mac, and java.security.SecureRandom.
// Spec: Crypto.native.ts next to this file. Copied into the app by `bake add crypto`
// (registry/modules/crypto); the app owns it.
package bakenative.app.crypto

import com.bakenative.generated.CryptoSpec
import com.bakenative.generated.DigestAlgorithm
import com.bakenative.generated.DigestEncoding
import com.bakenative.generated.HmacOptions
import com.bakenative.modules.BakeNativeModuleError
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** `native.Crypto`: hashing, HMAC, and CSPRNG random bytes. */
class CryptoModule : CryptoSpec() {
    private val rng = SecureRandom()

    override suspend fun digestString(
        algorithm: DigestAlgorithm,
        data: String,
        encoding: DigestEncoding?,
    ): String {
        val digestName = when (algorithm) {
            DigestAlgorithm.SHA_256 -> "SHA-256"
            DigestAlgorithm.SHA_384 -> "SHA-384"
            DigestAlgorithm.SHA_512 -> "SHA-512"
            DigestAlgorithm.SHA_1 -> "SHA-1"
            DigestAlgorithm.MD5 -> "MD5"
        }
        return try {
            val md = MessageDigest.getInstance(digestName)
            encode(md.digest(data.toByteArray(Charsets.UTF_8)), encoding ?: DigestEncoding.HEX)
        } catch (e: GeneralSecurityException) {
            throw BakeNativeModuleError("E_FAILED", "Crypto.digestString failed: ${e.message ?: e}")
        }
    }

    override suspend fun hmac(options: HmacOptions): String {
        if (options.key.isEmpty()) {
            throw BakeNativeModuleError("E_ARGUMENT", "Crypto.hmac: key must not be empty")
        }
        val macName = when (options.algorithm) {
            DigestAlgorithm.SHA_256 -> "HmacSHA256"
            DigestAlgorithm.SHA_384 -> "HmacSHA384"
            DigestAlgorithm.SHA_512 -> "HmacSHA512"
            DigestAlgorithm.SHA_1 -> "HmacSHA1"
            DigestAlgorithm.MD5 -> "HmacMD5"
        }
        return try {
            val mac = Mac.getInstance(macName)
            mac.init(SecretKeySpec(options.key.toByteArray(Charsets.UTF_8), macName))
            encode(mac.doFinal(options.data.toByteArray(Charsets.UTF_8)), options.encoding ?: DigestEncoding.HEX)
        } catch (e: GeneralSecurityException) {
            throw BakeNativeModuleError("E_FAILED", "Crypto.hmac failed: ${e.message ?: e}")
        }
    }

    override suspend fun randomBytes(byteCount: Long, encoding: DigestEncoding?): String {
        if (byteCount < 1L || byteCount > MAX_RANDOM_BYTES) {
            throw BakeNativeModuleError(
                "E_ARGUMENT",
                "Crypto.randomBytes: byteCount must be between 1 and $MAX_RANDOM_BYTES",
            )
        }
        val bytes = ByteArray(byteCount.toInt())
        rng.nextBytes(bytes)
        return encode(bytes, encoding ?: DigestEncoding.HEX)
    }

    private fun encode(bytes: ByteArray, encoding: DigestEncoding): String = when (encoding) {
        DigestEncoding.HEX -> buildString(bytes.size * 2) {
            for (b in bytes) {
                val v = b.toInt() and 0xff
                append(HEX_CHARS[v ushr 4])
                append(HEX_CHARS[v and 0x0f])
            }
        }
        DigestEncoding.BASE64 -> Base64.getEncoder().encodeToString(bytes)
    }

    companion object {
        private const val HEX_CHARS = "0123456789abcdef"
        private const val MAX_RANDOM_BYTES = 1_048_576L
    }
}
