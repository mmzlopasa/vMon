package dev.scyde.vmon.push

import java.security.GeneralSecurityException
import java.time.Instant
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Mirror of `Message` in gateway/src/notifier.ts. Both sides test against contract/examples. */
@Serializable
data class PushMessage(
    val key: String,
    val level: String,
    val title: String,
    val body: String = "",
    val since: String,
    val silent: Boolean = false,
) {
    val sinceMillis: Long? get() = runCatching { Instant.parse(since).toEpochMilli() }.getOrNull()

    companion object {
        private const val NONCE = 12
        private const val TAG_BITS = 128
        private val json = Json { ignoreUnknownKeys = true }

        /** Null for anything that the paired gateway did not write. */
        fun decrypt(data: String, key: String): PushMessage? = try {
            val bytes = Base64.getDecoder().decode(data)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(Base64.getDecoder().decode(key), "AES"),
                GCMParameterSpec(TAG_BITS, bytes, 0, NONCE),
            )
            cipher.updateAAD("vmon-push-v1".toByteArray())
            json.decodeFromString<PushMessage>(cipher.doFinal(bytes, NONCE, bytes.size - NONCE).decodeToString())
        } catch (_: GeneralSecurityException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }
}
