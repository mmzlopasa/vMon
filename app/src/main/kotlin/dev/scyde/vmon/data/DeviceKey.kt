package dev.scyde.vmon.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/** The key that proves this phone to the gateway. */
interface DeviceKey {
    /** Makes a new key, replaces the old one and returns the public half. */
    fun create(): String

    fun sign(text: String): String

    fun delete()
}

/** Keeps the private key in the phone's secure hardware. It cannot be copied out. */
class KeystoreDeviceKey : DeviceKey {
    private val store = KeyStore.getInstance(PROVIDER).apply { load(null) }

    override fun create(): String {
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER)
        generator.initialize(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build(),
        )
        return Base64.getEncoder().encodeToString(generator.generateKeyPair().public.encoded)
    }

    override fun sign(text: String): String {
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initSign(store.getKey(ALIAS, null) as PrivateKey)
        signature.update(text.toByteArray())
        return Base64.getEncoder().encodeToString(signature.sign())
    }

    override fun delete() = store.deleteEntry(ALIAS)

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val ALIAS = "vmon-device"
    }
}
