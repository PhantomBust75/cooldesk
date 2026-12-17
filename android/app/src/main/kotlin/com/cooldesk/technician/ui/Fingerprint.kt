package com.cooldesk.technician.ui

import android.content.Context
import android.content.ContextWrapper
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import javax.crypto.Cipher

/**
 * Shows the phone's fingerprint sheet. [onResult] gets the unlocked cipher, or null with a message to show
 * (no message when the technician cancelled).
 */
fun Context.askForFingerprint(
    title: String,
    subtitle: String?,
    cancelLabel: String,
    cipher: Cipher,
    onResult: (unlocked: Cipher?, problem: String?) -> Unit,
) {
    val activity = fragmentActivity() ?: return onResult(null, "Fingerprint is not available here.")
    val prompt = BiometricPrompt(
        activity,
        ContextCompat.getMainExecutor(activity),
        object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                onResult(result.cryptoObject?.cipher, null)
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                val cancelled = errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
                    errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
                    errorCode == BiometricPrompt.ERROR_CANCELED
                onResult(null, if (cancelled) null else errString.toString())
            }
            // onAuthenticationFailed (a finger that did not match) keeps the sheet open, so it needs nothing here.
        },
    )
    val info = BiometricPrompt.PromptInfo.Builder()
        .setTitle(title)
        .apply { if (!subtitle.isNullOrBlank()) setSubtitle(subtitle) }
        .setNegativeButtonText(cancelLabel)
        .setAllowedAuthenticators(BIOMETRIC_STRONG)
        .build()
    runCatching { prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher)) }
        .onFailure { onResult(null, "Fingerprint is not available right now.") }
}

private tailrec fun Context.fragmentActivity(): FragmentActivity? = when (this) {
    is FragmentActivity -> this
    is ContextWrapper -> baseContext.fragmentActivity()
    else -> null
}
