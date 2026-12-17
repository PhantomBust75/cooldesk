package com.cooldesk.technician.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.cooldesk.technician.util.LocationHelper

data class PermissionStatus(
    val location: Boolean,
    val always: Boolean,
    val notifications: Boolean,
    val battery: Boolean,
)

fun readPermissions(context: Context): PermissionStatus {
    val notifications = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    val power = context.getSystemService(PowerManager::class.java)
    return PermissionStatus(
        location = LocationHelper.hasForegroundPermission(context),
        always = LocationHelper.hasBackgroundPermission(context),
        notifications = notifications,
        battery = power.isIgnoringBatteryOptimizations(context.packageName),
    )
}

/** The current permission state, re-read every time the app comes back to the front (e.g. from Settings). */
@Composable
fun rememberPermissionStatus(): State<PermissionStatus> {
    val context = LocalContext.current
    val state = remember { mutableStateOf(readPermissions(context)) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { state.value = readPermissions(context) }
    return state
}
