package com.cooldesk.technician.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Fingerprint sign-in: the technician's password, kept on the phone and encrypted with a key that the phone's
 * secure chip only unlocks after a fingerprint check. Kept apart from [SessionStore] on purpose, so it survives
 * Sign out and a session ending, which are exactly the times it is needed.
 */
class FingerprintLogin(private val context: Context) {
    private val prefs = context.getSharedPreferences("fingerprint_login", Context.MODE_PRIVATE)

    private val _enabled = MutableStateFlow(prefs.contains(KEY_SECRET))
    val enabled: StateFlow<Boolean> = _enabled.asStateFlow()

    val email: String? get() = prefs.getString(KEY_EMAIL, null)

    /** The phone has a fingerprint set up that can unlock keys. */
    fun canUse(): Boolean =
        BiometricManager.from(context).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

    /** A cipher for [save], unlocked by the fingerprint check. Null when the phone cannot make one. */
    fun cipherToSave(): Cipher? {
        repeat(2) {
            try {
                return Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, key()) }
            } catch (_: KeyPermanentlyInvalidatedException) {
                deleteKey() // Fingerprints changed since the key was made: make a fresh one.
            } catch (_: Exception) {
                return null
            }
        }
        return null
    }

    fun save(cipher: Cipher, email: String, password: String) {
        val sealed = cipher.doFinal(password.toByteArray(Charsets.UTF_8))
        prefs.edit()
            .putString(KEY_EMAIL, email)
            .putString(KEY_IV, encode(cipher.iv))
            .putString(KEY_SECRET, encode(sealed))
            .apply()
        _enabled.value = true
    }

    /**
     * A cipher for [password], unlocked by the fingerprint check. Null when the fingerprints on the phone changed
     * since this was turned on: the phone then refuses the key for good, so this turns itself off.
     */
    fun cipherToRead(): Cipher? {
        val iv = prefs.getString(KEY_IV, null) ?: return null
        val key = existingKey()
        return try {
            checkNotNull(key)
            Cipher.getInstance(TRANSFORM).apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, decode(iv))) }
        } catch (_: Exception) {
            turnOff()
            null
        }
    }

    fun password(cipher: Cipher): String? = runCatching {
        String(cipher.doFinal(decode(checkNotNull(prefs.getString(KEY_SECRET, null)))), Charsets.UTF_8)
    }.getOrNull()

    fun turnOff() {
        prefs.edit().clear().apply()
        deleteKey()
        _enabled.value = false
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun existingKey(): SecretKey? = runCatching { keyStore().getKey(ALIAS, null) as? SecretKey }.getOrNull()

    private fun key(): SecretKey {
        existingKey()?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                // Every use needs a fresh fingerprint, and adding a new fingerprint to the phone voids the key.
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true)
                .build(),
        )
        return generator.generateKey()
    }

    private fun deleteKey() {
        runCatching { keyStore().deleteEntry(ALIAS) }
    }

    private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun decode(text: String) = Base64.decode(text, Base64.NO_WRAP)

    private companion object {
        const val ALIAS = "cooldesk_fingerprint_login"
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val KEY_EMAIL = "email"
        const val KEY_IV = "iv"
        const val KEY_SECRET = "secret"
    }
}
