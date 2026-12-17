package com.cooldesk.technician.ui.screens

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.cooldesk.technician.ui.PermissionStatus
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.OutlineButton
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.theme.Palette
import com.composables.icons.lucide.Bell
import com.composables.icons.lucide.BatteryCharging
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.Navigation

/** First-run screen: three taps that keep tracking and job alerts working on a phone that likes to close apps. */
@Composable
fun SetupScreen(status: PermissionStatus, onContinue: () -> Unit) {
    val context = LocalContext.current
    var askedLocation by rememberSaveable { mutableStateOf(false) }
    var askedAlways by rememberSaveable { mutableStateOf(false) }
    var askedNotifications by rememberSaveable { mutableStateOf(false) }

    val locationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}
    val alwaysLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Palette.Paper)
            .statusBarsPadding()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp),
    ) {
        Spacer(Modifier.height(32.dp))
        Text("Set up your phone", style = MaterialTheme.typography.displaySmall)
        Spacer(Modifier.height(8.dp))
        Text(
            "Tap each button and choose Allow. This keeps work tracking and new job alerts running.",
            style = MaterialTheme.typography.bodyLarge,
            color = Palette.TextSoft,
        )
        Spacer(Modifier.height(24.dp))

        PermissionRow(
            icon = Lucide.MapPin,
            title = "Location",
            detail = "Lets the office see where you are while you work.",
            granted = status.location,
            enabled = true,
        ) {
            if (askedLocation) {
                openAppSettings(context)
            } else {
                askedLocation = true
                locationLauncher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }
        }
        Spacer(Modifier.height(12.dp))
        PermissionRow(
            icon = Lucide.Navigation,
            title = "Location all the time",
            detail = "Choose \"Allow all the time\" so tracking works when the screen is off.",
            granted = status.always,
            enabled = status.location,
        ) {
            if (askedAlways) {
                openAppSettings(context)
            } else {
                askedAlways = true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) alwaysLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }
        }
        Spacer(Modifier.height(12.dp))
        PermissionRow(
            icon = Lucide.Bell,
            title = "Notifications",
            detail = "So you hear about new jobs straight away.",
            granted = status.notifications,
            enabled = true,
        ) {
            if (askedNotifications) {
                openAppSettings(context)
            } else {
                askedNotifications = true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        Spacer(Modifier.height(12.dp))
        PermissionRow(
            icon = Lucide.BatteryCharging,
            title = "Keep CoolDesk running",
            detail = "Stops the phone from closing CoolDesk to save battery.",
            granted = status.battery,
            enabled = true,
        ) {
            context.startActivity(
                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}")),
            )
        }

        Spacer(Modifier.height(28.dp))
        PrimaryButton("Continue", onClick = onContinue, enabled = status.location)
        if (!status.location) {
            Spacer(Modifier.height(10.dp))
            Text(
                "Location is needed to continue.",
                style = MaterialTheme.typography.bodyMedium,
                color = Palette.TextMuted,
            )
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun PermissionRow(
    icon: ImageVector,
    title: String,
    detail: String,
    granted: Boolean,
    enabled: Boolean,
    onAllow: () -> Unit,
) {
    AppCard {
        Row(verticalAlignment = Alignment.Top) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(44.dp)
                    .background(if (granted) Palette.Ink else Palette.Fill, CircleShape),
            ) {
                Icon(
                    if (granted) Lucide.Check else icon,
                    contentDescription = null,
                    tint = if (granted) Color.White else Palette.Text,
                    modifier = Modifier.size(22.dp),
                )
            }
            Spacer(Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(2.dp))
                Text(detail, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
            }
        }
        if (!granted) {
            Spacer(Modifier.height(14.dp))
            OutlineButton("Allow", onClick = onAllow, enabled = enabled, modifier = Modifier.fillMaxWidth())
        }
    }
}

fun openAppSettings(context: Context) {
    context.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
}
