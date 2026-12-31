package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.BuildConfig
import com.cooldesk.technician.data.SignInResult
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.PermissionStatus
import com.cooldesk.technician.ui.UpdateUi
import com.cooldesk.technician.ui.askForFingerprint
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.Banner
import com.cooldesk.technician.ui.components.ConfirmDialog
import com.cooldesk.technician.ui.components.OutlineButton
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.components.Tone
import com.cooldesk.technician.ui.components.TopBar
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.formatTime
import com.cooldesk.technician.util.parseInstant
import com.cooldesk.technician.util.relativeAgo
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.FingerprintPattern
import com.composables.icons.lucide.LogOut
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.Settings
import com.composables.icons.lucide.User
import kotlinx.coroutines.launch

@Composable
fun MeScreen(
    vm: AppViewModel,
    perms: PermissionStatus,
    contentPadding: PaddingValues,
) {
    val context = LocalContext.current
    val pending by vm.pendingCount.collectAsStateWithLifecycle()
    val backlog by vm.backlog.collectAsStateWithLifecycle()
    val version by vm.version.collectAsStateWithLifecycle()
    val update by vm.update.collectAsStateWithLifecycle()
    val online by vm.online.collectAsStateWithLifecycle()
    val onShift by vm.onShift.collectAsStateWithLifecycle()
    val shift by vm.shift.collectAsStateWithLifecycle()
    var confirmSignOut by remember { mutableStateOf(false) }
    var confirmEnd by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { vm.checkForUpdate() }

    val session = vm.session
    val unsent = pending + backlog

    Column(modifier = Modifier.fillMaxSize()) {
        TopBar("Me", onBack = null)
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = contentPadding.calculateBottomPadding() + 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            AppCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier.size(56.dp).background(Palette.Ink, CircleShape),
                    ) {
                        Icon(Lucide.User, contentDescription = null, tint = Color.White, modifier = Modifier.size(28.dp))
                    }
                    Spacer(Modifier.width(14.dp))
                    Column {
                        Text(session.userName.ifBlank { "Technician" }, style = MaterialTheme.typography.titleLarge)
                        if (session.userEmail.isNotBlank()) {
                            Text(session.userEmail, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
                        }
                    }
                }
            }

            AppCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(if (onShift) "You are working" else "Not working", style = MaterialTheme.typography.titleMedium)
                        val hint = if (onShift) {
                            parseInstant(shift?.shift?.startedAt)?.let { "Since ${formatTime(it)}" } ?: "Location sharing is on."
                        } else {
                            "Start your work day from the Today page."
                        }
                        Text(hint, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
                    }
                    if (onShift) OutlineButton("End work", onClick = { confirmEnd = true })
                }
            }

            if (!perms.location || !perms.always || !perms.notifications || !perms.battery) {
                AppCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Lucide.Settings, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(22.dp))
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text("Phone settings need a fix", style = MaterialTheme.typography.titleMedium)
                            Text(
                                missingText(perms),
                                style = MaterialTheme.typography.bodyMedium,
                                color = Palette.TextSoft,
                            )
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    OutlineButton("Open settings", onClick = { openAppSettings(context) }, modifier = Modifier.fillMaxWidth())
                }
            }

            AppCard {
                Text("Sending to the office", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Lucide.MapPin, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        if (session.lastLocationSentAt > 0) "Location sent ${relativeAgo(session.lastLocationSentAt)}" else "No location sent yet",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Palette.TextSoft,
                    )
                }
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Lucide.RefreshCw, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        if (session.lastSyncAt > 0) "Updated ${relativeAgo(session.lastSyncAt)}" else "Not updated yet",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Palette.TextSoft,
                    )
                }
                if (unsent > 0) {
                    Spacer(Modifier.height(12.dp))
                    Banner(
                        if (online) "$unsent thing${if (unsent == 1) "" else "s"} still to send." else "$unsent thing${if (unsent == 1) "" else "s"} saved. They will send when you have internet.",
                        Tone.Info,
                        actionLabel = if (online) "Send now" else null,
                        onAction = if (online) vm::refresh else null,
                    )
                }
            }

            version?.let { v ->
                if (v.updateAvailable && v.latest != null) {
                    AppCard {
                        Text("New version ${v.latest.versionName}", style = MaterialTheme.typography.titleMedium)
                        if (!v.latest.notes.isNullOrBlank()) {
                            Spacer(Modifier.height(4.dp))
                            Text(v.latest.notes, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
                        }
                        Spacer(Modifier.height(14.dp))
                        UpdateButton(update) { vm.startUpdate(context) }
                    }
                }
            }

            FingerprintCard(vm)

            Text(
                "CoolDesk Technician ${BuildConfig.VERSION_NAME}",
                style = MaterialTheme.typography.bodySmall,
                color = Palette.TextMuted,
                modifier = Modifier.padding(top = 4.dp),
            )

            OutlineButton(
                "Sign out",
                onClick = { confirmSignOut = true },
                icon = Lucide.LogOut,
                danger = true,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }

    if (confirmEnd) {
        ConfirmDialog(
            title = "End your work day?",
            text = "Location sharing will stop.",
            confirmLabel = "End work",
            danger = true,
            onConfirm = {
                confirmEnd = false
                vm.endShift()
            },
            onDismiss = { confirmEnd = false },
        )
    }

    if (confirmSignOut) {
        ConfirmDialog(
            title = "Sign out?",
            text = if (unsent > 0) {
                "$unsent thing${if (unsent == 1) " has" else "s have"} not reached the office yet. If you sign out now, ${if (unsent == 1) "it" else "they"} will be lost."
            } else if (vm.fingerprint.enabled.value) {
                "You can sign in again with your fingerprint."
            } else {
                "You will need your email and password to sign in again."
            },
            confirmLabel = "Sign out",
            danger = true,
            onConfirm = {
                confirmSignOut = false
                vm.signOut()
            },
            onDismiss = { confirmSignOut = false },
        )
    }
}

/** Turns fingerprint sign-in on (after checking the password once) or off. */
@Composable
private fun FingerprintCard(vm: AppViewModel) {
    val context = LocalContext.current
    val on by vm.fingerprint.enabled.collectAsStateWithLifecycle()
    val available = remember { vm.fingerprint.canUse() }
    var askPassword by remember { mutableStateOf(false) }

    AppCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Lucide.FingerprintPattern, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(22.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text("Sign in with fingerprint", style = MaterialTheme.typography.titleMedium)
                Text(
                    when {
                        on -> "On. Your fingerprint signs you in, so you do not type your password."
                        available -> "Use your fingerprint instead of typing your email and password."
                        else -> "Add a fingerprint in your phone's settings first."
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = Palette.TextSoft,
                )
            }
            if (on || available) {
                Spacer(Modifier.width(10.dp))
                Switch(
                    checked = on,
                    onCheckedChange = { turnOn ->
                        if (turnOn) {
                            askPassword = true
                        } else {
                            vm.fingerprint.turnOff()
                            vm.say("Fingerprint sign-in is off.")
                        }
                    },
                    colors = SwitchDefaults.colors(
                        checkedTrackColor = Palette.Ink,
                        checkedThumbColor = Color.White,
                        uncheckedTrackColor = Palette.LineStrong,
                        uncheckedThumbColor = Palette.TextMuted,
                        uncheckedBorderColor = Palette.TextMuted,
                    ),
                )
            }
        }
    }

    if (askPassword) {
        PasswordDialog(
            check = vm::checkPassword,
            onDismiss = { askPassword = false },
            onChecked = { password ->
                askPassword = false
                val cipher = vm.fingerprint.cipherToSave()
                if (cipher == null) {
                    vm.say("Fingerprint is not available on this phone right now.")
                } else {
                    context.askForFingerprint("Turn on fingerprint sign-in", "Touch the fingerprint sensor", "Cancel", cipher) { unlocked, problem ->
                        if (unlocked != null) {
                            vm.saveFingerprintLogin(unlocked, password)
                            vm.say("Fingerprint sign-in is on.")
                        } else {
                            problem?.let(vm::say)
                        }
                    }
                }
            },
        )
    }
}

@Composable
private fun PasswordDialog(
    check: suspend (String) -> SignInResult,
    onDismiss: () -> Unit,
    onChecked: (password: String) -> Unit,
) {
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun submit() {
        if (busy) return
        if (password.isEmpty()) {
            error = "Type your password."
            return
        }
        busy = true
        error = null
        scope.launch {
            when (val result = check(password)) {
                SignInResult.Ok -> onChecked(password)
                SignInResult.WrongLogin -> error = "Wrong password. Please try again."
                SignInResult.Offline -> error = "No internet. Connect and try again."
                is SignInResult.Failed -> error = result.message
            }
            busy = false
        }
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = Palette.Card,
        title = { Text("Type your password", style = MaterialTheme.typography.titleLarge) },
        text = {
            Column {
                Text(
                    "Type it once. After that your fingerprint signs you in.",
                    style = MaterialTheme.typography.bodyLarge,
                    color = Palette.TextSoft,
                )
                Spacer(Modifier.height(14.dp))
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    singleLine = true,
                    placeholder = { Text("Enter your password", style = MaterialTheme.typography.bodyLarge, color = Palette.TextMuted) },
                    textStyle = MaterialTheme.typography.bodyLarge,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                    shape = RoundedCornerShape(16.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Palette.Ink,
                        unfocusedBorderColor = Palette.LineStrong,
                        focusedContainerColor = Color.White,
                        unfocusedContainerColor = Color.White,
                        cursorColor = Palette.Ink,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (error != null) {
                    Spacer(Modifier.height(10.dp))
                    Text(error.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = Palette.Red)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = ::submit, enabled = !busy) {
                Text(if (busy) "Checking…" else "Continue", style = MaterialTheme.typography.titleMedium, color = Palette.Ink)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) {
                Text("Cancel", style = MaterialTheme.typography.titleMedium, color = Palette.TextSoft)
            }
        },
    )
}

private fun missingText(perms: PermissionStatus): String =
    buildList {
        if (!perms.location) add("Location is off.")
        else if (!perms.always) add("Location is not allowed all the time.")
        if (!perms.notifications) add("Notifications are off.")
        if (!perms.battery) add("The phone may close CoolDesk to save battery.")
    }.joinToString(" ")

@Composable
fun UpdateButton(state: UpdateUi, onStart: () -> Unit) {
    when (state) {
        is UpdateUi.Downloading -> PrimaryButton("Downloading ${state.percent}%", onClick = {}, enabled = false, icon = Lucide.Download)
        UpdateUi.Failed -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Banner("The download did not finish. Check your internet and try again.", Tone.Danger)
            PrimaryButton("Try again", onClick = onStart, icon = Lucide.Download)
        }
        UpdateUi.NeedsPermission -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Banner("Allow CoolDesk to install apps in the screen that opened, then come back and tap Update.", Tone.Warning)
            PrimaryButton("Update", onClick = onStart, icon = Lucide.Download)
        }
        UpdateUi.Idle -> PrimaryButton("Update", onClick = onStart, icon = Lucide.Download)
    }
}
