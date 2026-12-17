package com.cooldesk.technician.data

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Keeps small secrets (the sign-in token) encrypted with a key that never leaves the phone's secure chip. */
class SecureStore(context: Context) {
    private val prefs = context.getSharedPreferences("secure", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    fun put(name: String, value: String?) {
        if (value == null) {
            prefs.edit().remove(name).apply()
            return
        }
        val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        prefs.edit().putString(name, Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
    }

    fun get(name: String): String? {
        val stored = prefs.getString(name, null) ?: return null
        return runCatching {
            val bytes = Base64.decode(stored, Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV_SIZE))
            String(cipher.doFinal(bytes, IV_SIZE, bytes.size - IV_SIZE), Charsets.UTF_8)
        }.getOrNull() // A restored backup or reset lock screen can lose the key: treat as signed out.
    }

    private companion object {
        const val ALIAS = "cooldesk_secure"
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val IV_SIZE = 12
    }
}

/** Who is signed in on this phone, plus the few flags the app needs before it can ask the server anything. */
class SessionStore(private val context: Context) {
    private val secure = SecureStore(context)
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)

    private val _signedIn = MutableStateFlow(secure.get(KEY_TOKEN) != null)
    val signedIn: StateFlow<Boolean> = _signedIn.asStateFlow()

    private val _onShift = MutableStateFlow(prefs.getBoolean(KEY_ON_SHIFT, false))
    val onShift: StateFlow<Boolean> = _onShift.asStateFlow()

    private val _notice = MutableStateFlow(prefs.getString(KEY_NOTICE, null))
    val notice: StateFlow<String?> = _notice.asStateFlow()

    val token: String? get() = secure.get(KEY_TOKEN)
    val userName: String get() = prefs.getString(KEY_NAME, "") ?: ""
    val userEmail: String get() = prefs.getString(KEY_EMAIL, "") ?: ""

    /** The phone's own id, sent at sign-in and with the push token so the server knows which phone is which. */
    val deviceId: String
        get() {
            val androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
            if (!androidId.isNullOrBlank() && androidId.length >= 8) return androidId
            return prefs.getString(KEY_FALLBACK_ID, null) ?: UUID.randomUUID().toString().also {
                prefs.edit().putString(KEY_FALLBACK_ID, it).apply()
            }
        }

    val deviceLabel: String get() = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(120)

    var fcmToken: String?
        get() = prefs.getString(KEY_FCM, null)
        set(value) = prefs.edit().putString(KEY_FCM, value).apply()

    /** The push token the server already knows about. Differs from [fcmToken] until registration succeeds. */
    var registeredFcmToken: String?
        get() = prefs.getString(KEY_FCM_REGISTERED, null)
        set(value) = prefs.edit().putString(KEY_FCM_REGISTERED, value).apply()

    /** True once the technician has been through the permission screen, so it is not shown again every launch. */
    var setupDone: Boolean
        get() = prefs.getBoolean(KEY_SETUP_DONE, false)
        set(value) = prefs.edit().putBoolean(KEY_SETUP_DONE, value).apply()

    var lastSyncAt: Long
        get() = prefs.getLong(KEY_LAST_SYNC, 0L)
        set(value) = prefs.edit().putLong(KEY_LAST_SYNC, value).apply()

    var lastLocationSentAt: Long
        get() = prefs.getLong(KEY_LAST_LOCATION_SENT, 0L)
        set(value) = prefs.edit().putLong(KEY_LAST_LOCATION_SENT, value).apply()

    fun rememberLocation(latitude: Double, longitude: Double, accuracy: Double?, at: Long) {
        prefs.edit()
            .putLong(KEY_LAT, java.lang.Double.doubleToRawLongBits(latitude))
            .putLong(KEY_LNG, java.lang.Double.doubleToRawLongBits(longitude))
            .putLong(KEY_ACC, java.lang.Double.doubleToRawLongBits(accuracy ?: -1.0))
            .putLong(KEY_LOC_AT, at)
            .apply()
    }

    /** The newest position we know of, if it is recent enough to mean anything. */
    fun recentLocation(maxAgeMs: Long, now: Long = System.currentTimeMillis()): KnownLocation? {
        if (!prefs.contains(KEY_LAT) || !prefs.contains(KEY_LNG)) return null
        val at = prefs.getLong(KEY_LOC_AT, 0L)
        if (now - at > maxAgeMs) return null
        val accuracy = java.lang.Double.longBitsToDouble(prefs.getLong(KEY_ACC, 0)).takeIf { it >= 0 }
        return KnownLocation(
            java.lang.Double.longBitsToDouble(prefs.getLong(KEY_LAT, 0)),
            java.lang.Double.longBitsToDouble(prefs.getLong(KEY_LNG, 0)),
            accuracy,
            at,
        )
    }

    fun signIn(token: String, id: String, name: String?, email: String?) {
        secure.put(KEY_TOKEN, token)
        prefs.edit().putString(KEY_ID, id).putString(KEY_NAME, name ?: "").putString(KEY_EMAIL, email ?: "")
            .remove(KEY_NOTICE).apply()
        _notice.value = null
        _signedIn.value = true
    }

    fun setOnShift(value: Boolean) {
        prefs.edit().putBoolean(KEY_ON_SHIFT, value).apply()
        _onShift.value = value
    }

    fun setNotice(message: String?) {
        prefs.edit().putString(KEY_NOTICE, message).apply()
        _notice.value = message
    }

    /** Forgets everything about the signed-in technician. The phone's own id stays. */
    fun clear(notice: String? = null) {
        secure.put(KEY_TOKEN, null)
        val fallback = prefs.getString(KEY_FALLBACK_ID, null)
        prefs.edit().clear().apply()
        if (fallback != null) prefs.edit().putString(KEY_FALLBACK_ID, fallback).apply()
        _onShift.value = false
        _signedIn.value = false
        setNotice(notice)
    }

    private companion object {
        const val KEY_TOKEN = "token"
        const val KEY_ID = "user_id"
        const val KEY_NAME = "user_name"
        const val KEY_EMAIL = "user_email"
        const val KEY_ON_SHIFT = "on_shift"
        const val KEY_NOTICE = "notice"
        const val KEY_FCM = "fcm_token"
        const val KEY_FCM_REGISTERED = "fcm_registered"
        const val KEY_FALLBACK_ID = "fallback_device_id"
        const val KEY_SETUP_DONE = "setup_done"
        const val KEY_LAST_SYNC = "last_sync"
        const val KEY_LAST_LOCATION_SENT = "last_location_sent"
        const val KEY_LAT = "lat"
        const val KEY_LNG = "lng"
        const val KEY_ACC = "acc"
        const val KEY_LOC_AT = "loc_at"
    }
}

data class KnownLocation(
    val latitude: Double,
    val longitude: Double,
    val accuracy: Double?,
    val at: Long,
)
