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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.BuildConfig
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.PermissionStatus
import com.cooldesk.technician.ui.UpdateUi
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.Banner
import com.cooldesk.technician.ui.components.ConfirmDialog
import com.cooldesk.technician.ui.components.OutlineButton
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.components.Tone
import com.cooldesk.technician.ui.components.TopBar
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.relativeAgo
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.LogOut
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.Settings
import com.composables.icons.lucide.User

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
    var confirmSignOut by remember { mutableStateOf(false) }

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

    if (confirmSignOut) {
        ConfirmDialog(
            title = "Sign out?",
            text = if (unsent > 0) {
                "$unsent thing${if (unsent == 1) " has" else "s have"} not reached the office yet. If you sign out now, ${if (unsent == 1) "it" else "they"} will be lost."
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
