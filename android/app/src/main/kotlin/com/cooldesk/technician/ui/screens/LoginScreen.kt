package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.BuildConfig
import com.cooldesk.technician.data.FingerprintLogin
import com.cooldesk.technician.data.SignInResult
import com.cooldesk.technician.ui.askForFingerprint
import com.cooldesk.technician.ui.components.Banner
import com.cooldesk.technician.ui.components.OutlineButton
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.components.Tone
import com.cooldesk.technician.ui.theme.Palette
import com.composables.icons.lucide.Eye
import com.composables.icons.lucide.EyeOff
import com.composables.icons.lucide.FingerprintPattern
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.WifiOff
import com.composables.icons.lucide.Zap
import javax.crypto.Cipher
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(
    notice: String?,
    signIn: suspend (email: String, password: String) -> SignInResult,
    fingerprint: FingerprintLogin,
    signInWithFingerprint: suspend (Cipher) -> SignInResult,
) {
    val context = LocalContext.current
    val fingerprintOn by fingerprint.enabled.collectAsStateWithLifecycle()
    val canUseFingerprint = fingerprintOn && remember { fingerprint.canUse() }
    var email by rememberSaveable { mutableStateOf(fingerprint.email.orEmpty()) }
    var password by rememberSaveable { mutableStateOf("") }
    var showPassword by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var offline by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun submit() {
        if (busy) return
        if (email.isBlank() || password.isEmpty()) {
            error = "Type your email and password."
            return
        }
        busy = true
        error = null
        offline = false
        scope.launch {
            when (val result = signIn(email, password)) {
                SignInResult.Ok -> Unit // The app switches to the home screen by itself.
                SignInResult.WrongLogin -> error = "Wrong email or password. Please check and try again."
                SignInResult.Offline -> offline = true
                is SignInResult.Failed -> error = result.message
            }
            busy = false
        }
    }

    fun useFingerprint() {
        if (busy) return
        error = null
        offline = false
        val cipher = fingerprint.cipherToRead() ?: run {
            error = "The fingerprints on this phone changed, so fingerprint sign-in was turned off. Type your password."
            return
        }
        context.askForFingerprint("Sign in to CoolDesk", fingerprint.email, "Type password", cipher) { unlocked, problem ->
            if (unlocked == null) {
                error = problem
                return@askForFingerprint
            }
            busy = true
            scope.launch {
                when (val result = signInWithFingerprint(unlocked)) {
                    SignInResult.Ok -> Unit
                    SignInResult.WrongLogin ->
                        error = "Your password was changed. Type your new password, then turn fingerprint sign-in on again in Me."
                    SignInResult.Offline -> offline = true
                    is SignInResult.Failed -> error = result.message
                }
                busy = false
            }
        }
    }

    // Offer the fingerprint as soon as the screen opens, once.
    var offered by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(canUseFingerprint) {
        if (canUseFingerprint && !offered) {
            offered = true
            useFingerprint()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Palette.Paper)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp),
    ) {
        Spacer(Modifier.height(56.dp))
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(72.dp).background(Palette.Ink, RoundedCornerShape(20.dp)),
        ) {
            Icon(Lucide.Zap, contentDescription = null, tint = Color.White, modifier = Modifier.size(38.dp))
        }
        Spacer(Modifier.height(24.dp))
        Text("CoolDesk", style = MaterialTheme.typography.displaySmall)
        Text("Technician", style = MaterialTheme.typography.titleMedium, color = Palette.TextSoft)
        Spacer(Modifier.height(32.dp))

        if (notice != null) {
            Banner(notice, Tone.Warning)
            Spacer(Modifier.height(16.dp))
        }
        if (offline) {
            Banner("No internet. Connect to the internet and try again.", Tone.Danger, icon = Lucide.WifiOff)
            Spacer(Modifier.height(16.dp))
        }

        Text("Email", style = MaterialTheme.typography.titleSmall)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = email,
            onValueChange = { email = it },
            singleLine = true,
            placeholder = { Text("you@company.com", style = MaterialTheme.typography.bodyLarge, color = Palette.TextMuted) },
            textStyle = MaterialTheme.typography.bodyLarge,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
            shape = RoundedCornerShape(16.dp),
            colors = fieldColors(),
            modifier = Modifier.fillMaxWidth().height(64.dp),
        )
        Spacer(Modifier.height(20.dp))

        Text("Password", style = MaterialTheme.typography.titleSmall)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = password,
            onValueChange = { password = it },
            singleLine = true,
            placeholder = { Text("Enter your password", style = MaterialTheme.typography.bodyLarge, color = Palette.TextMuted) },
            textStyle = MaterialTheme.typography.bodyLarge,
            visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
            trailingIcon = {
                Icon(
                    imageVector = if (showPassword) Lucide.EyeOff else Lucide.Eye,
                    contentDescription = if (showPassword) "Hide password" else "Show password",
                    tint = Palette.TextSoft,
                    modifier = Modifier
                        .size(48.dp)
                        .clickable { showPassword = !showPassword }
                        .padding(12.dp),
                )
            },
            shape = RoundedCornerShape(16.dp),
            colors = fieldColors(),
            modifier = Modifier.fillMaxWidth().height(64.dp),
        )

        if (error != null) {
            Spacer(Modifier.height(12.dp))
            Text(error.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = Palette.Red)
        }

        Spacer(Modifier.height(28.dp))
        PrimaryButton("Sign in", onClick = ::submit, loading = busy)
        if (canUseFingerprint) {
            Spacer(Modifier.height(12.dp))
            OutlineButton(
                "Sign in with fingerprint",
                onClick = ::useFingerprint,
                icon = Lucide.FingerprintPattern,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        Spacer(Modifier.height(16.dp))
        Text(
            "Ask your office if you do not have a login.",
            style = MaterialTheme.typography.bodyMedium,
            color = Palette.TextMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(24.dp))
        Text(
            "Version ${BuildConfig.VERSION_NAME}",
            style = MaterialTheme.typography.bodySmall,
            color = Palette.TextMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = Palette.Ink,
    unfocusedBorderColor = Palette.LineStrong,
    focusedContainerColor = Color.White,
    unfocusedContainerColor = Color.White,
    cursorColor = Palette.Ink,
)
