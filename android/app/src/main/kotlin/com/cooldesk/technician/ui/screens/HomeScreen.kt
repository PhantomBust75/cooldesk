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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.data.StepRules
import com.cooldesk.technician.data.api.JobItem
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.PermissionStatus
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.Banner
import com.cooldesk.technician.ui.components.EmptyState
import com.cooldesk.technician.ui.components.JobTypeChip
import com.cooldesk.technician.ui.components.OutlineButton
import com.cooldesk.technician.ui.components.Pill
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.components.Tone
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.callPhone
import com.cooldesk.technician.util.formatDay
import com.cooldesk.technician.util.formatMinutes
import com.cooldesk.technician.util.formatTime
import com.cooldesk.technician.util.navigateTo
import com.cooldesk.technician.util.parseInstant
import com.composables.icons.lucide.Clock
import com.composables.icons.lucide.House
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.Navigation
import com.composables.icons.lucide.Phone
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.WifiOff
import com.composables.icons.lucide.Zap
import java.time.Instant
import kotlinx.coroutines.flow.flowOf

@Composable
fun HomeScreen(
    vm: AppViewModel,
    perms: PermissionStatus,
    contentPadding: PaddingValues,
    onOpenJob: (String) -> Unit,
    onFinish: (jobId: String, atMs: Long) -> Unit,
    onCannot: (jobId: String, fromArrived: Boolean) -> Unit,
    onFixPermissions: () -> Unit,
) {
    val context = LocalContext.current
    val jobs by vm.jobs.collectAsStateWithLifecycle()
    val onShift by vm.onShift.collectAsStateWithLifecycle()
    val shift by vm.shift.collectAsStateWithLifecycle()
    val config by vm.config.collectAsStateWithLifecycle()
    val pending by vm.pendingCount.collectAsStateWithLifecycle()
    val rejected by vm.rejected.collectAsStateWithLifecycle()
    val online by vm.online.collectAsStateWithLifecycle()
    val syncing by vm.syncing.collectAsStateWithLifecycle()
    val version by vm.version.collectAsStateWithLifecycle()

    val current = jobs?.current
    val detail by remember(current?.id) { current?.id?.let { vm.job(it) } ?: flowOf(null) }.collectAsStateWithLifecycle(null)
    val tap by remember(current?.id) { current?.id?.let { vm.tap(it) } ?: flowOf(null) }.collectAsStateWithLifecycle(null)

    PullToRefreshBox(
        isRefreshing = syncing,
        onRefresh = { vm.refresh() },
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            contentPadding = PaddingValues(
                start = 20.dp,
                end = 20.dp,
                top = contentPadding.calculateTopPadding() + 8.dp,
                bottom = contentPadding.calculateBottomPadding() + 24.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            item { Header(name = vm.session.userName, onShift = onShift, locationOn = perms.location) }

            if (onShift && !perms.location) {
                item {
                    Banner(
                        "Location is off, so the office cannot see you.",
                        Tone.Danger,
                        icon = Lucide.TriangleAlert,
                        actionLabel = "Fix",
                        onAction = onFixPermissions,
                    )
                }
            }
            if (rejected.isNotEmpty()) {
                item {
                    Banner(
                        rejected.joinToString(" ") { it.error.orEmpty() }.trim(),
                        Tone.Warning,
                        icon = Lucide.TriangleAlert,
                        actionLabel = "OK",
                        onAction = { vm.dismissRejected() },
                    )
                }
            }
            if (!online) {
                item {
                    Banner(
                        if (pending > 0) "No internet. $pending update${if (pending == 1) "" else "s"} saved and will be sent later." else "No internet. Showing your last saved jobs.",
                        Tone.Info,
                        icon = Lucide.WifiOff,
                    )
                }
            } else if (pending > 0) {
                item { Banner("Sending $pending update${if (pending == 1) "" else "s"}…", Tone.Info) }
            }
            if (version?.updateAvailable == true && version?.updateRequired != true) {
                item { Banner("A new version of CoolDesk is ready.", Tone.Good, actionLabel = "Update", onAction = vm::refresh) }
            }

            if (!onShift) {
                item {
                    ShiftCard(
                        endedAutomatically = shift?.lastShift?.endedAutomatically == true,
                        isDayOff = shift?.today?.isDayOff == true,
                        onStart = { vm.startShift() },
                    )
                }
            }

            when {
                jobs == null -> item {
                    Box(Modifier.fillMaxWidth().padding(top = 32.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = Palette.Ink)
                    }
                }
                current == null -> item {
                    EmptyState(
                        Lucide.House,
                        "No jobs right now",
                        "New jobs will show here. Pull down to check again.",
                    )
                }
                else -> item {
                    CurrentJobCard(
                        job = current,
                        phone = detail?.phone,
                        latitude = detail?.latitude?.toDoubleOrNull(),
                        longitude = detail?.longitude?.toDoubleOrNull(),
                        nextSteps = current.nextSteps,
                        tap = tap,
                        undoWindowSeconds = config?.undoWindowSeconds ?: 120,
                        onShift = onShift,
                        onOpen = { onOpenJob(current.id) },
                        onCall = { phone -> if (!callPhone(context, phone)) vm.say("No phone app found.") },
                        onNavigate = { lat, lng ->
                            if (!navigateTo(context, lat, lng, current.address)) vm.say("No maps app found.")
                        },
                        onStep = { step -> vm.step(current.id, step) },
                        onFinish = { onFinish(current.id, System.currentTimeMillis()) },
                        onCannot = { fromArrived -> onCannot(current.id, fromArrived) },
                        onUndo = { vm.undo(current.id) },
                        onStartShiftAndGo = {
                            vm.startShift()
                            vm.step(current.id, StepRules.ON_THE_WAY)
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun Header(name: String, onShift: Boolean, locationOn: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(44.dp).background(Palette.Ink, RoundedCornerShape(14.dp)),
        ) {
            Icon(Lucide.Zap, contentDescription = null, tint = Color.White, modifier = Modifier.size(24.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Hello", style = MaterialTheme.typography.bodySmall, color = Palette.TextMuted)
            Text(
                name.substringBefore(' ').ifBlank { "Technician" },
                style = MaterialTheme.typography.titleLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        TrackingPill(onShift, locationOn)
    }
}

@Composable
private fun TrackingPill(onShift: Boolean, locationOn: Boolean) {
    when {
        !onShift -> Pill("Not working", Palette.TextSoft, Palette.Fill, Palette.Line)
        !locationOn -> Pill("Location off", Palette.Red, Palette.RedBg, Palette.RedLine, icon = Lucide.TriangleAlert)
        else -> Pill("Tracking on", Palette.Green, Palette.GreenBg, Palette.GreenLine, icon = Lucide.MapPin)
    }
}

@Composable
private fun ShiftCard(
    endedAutomatically: Boolean,
    isDayOff: Boolean,
    onStart: () -> Unit,
) {
    AppCard {
        Text("Ready to start?", style = MaterialTheme.typography.titleMedium)
        val hint = when {
            endedAutomatically -> "Your last work day ended by itself."
            isDayOff -> "Today is marked as your day off."
            else -> "Start work so the office can see you."
        }
        Text(hint, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
        Spacer(Modifier.height(14.dp))
        PrimaryButton("Start work", onClick = onStart, icon = Lucide.Zap)
    }
}

@Composable
private fun CurrentJobCard(
    job: JobItem,
    phone: String?,
    latitude: Double?,
    longitude: Double?,
    nextSteps: List<String>,
    tap: com.cooldesk.technician.data.TapRecord?,
    undoWindowSeconds: Int,
    onShift: Boolean,
    onOpen: () -> Unit,
    onCall: (String) -> Unit,
    onNavigate: (Double?, Double?) -> Unit,
    onStep: (String) -> Unit,
    onFinish: () -> Unit,
    onCannot: (Boolean) -> Unit,
    onUndo: () -> Unit,
    onStartShiftAndGo: () -> Unit,
) {
    AppCard(onClick = onOpen) {
        JobTypeChip(job.type)
        Spacer(Modifier.height(12.dp))
        Text(job.customerName, style = MaterialTheme.typography.displaySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.Top) {
            Icon(Lucide.MapPin, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(20.dp).padding(top = 2.dp))
            Spacer(Modifier.width(8.dp))
            Text(job.address, style = MaterialTheme.typography.bodyLarge, color = Palette.TextSoft, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        val meta = listOfNotNull(
            parseInstant(job.scheduledAt)?.let {
                val day = formatDay(it, Instant.now())
                if (day == "Today") formatTime(it) else "$day, ${formatTime(it)}"
            },
            job.expectedMinutes?.let { "About ${formatMinutes(it)}" },
            job.brandName,
        ).joinToString(" · ")
        if (meta.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Lucide.Clock, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Text(meta, style = MaterialTheme.typography.bodyLarge, color = Palette.TextSoft)
            }
        }

        Spacer(Modifier.height(20.dp))

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            OutlineButton(
                "Call",
                onClick = { phone?.let(onCall) },
                icon = Lucide.Phone,
                enabled = !phone.isNullOrBlank(),
                modifier = Modifier.weight(1f),
            )
            OutlineButton(
                "Map",
                onClick = { onNavigate(latitude, longitude) },
                icon = Lucide.Navigation,
                modifier = Modifier.weight(1f),
            )
        }
        Spacer(Modifier.height(14.dp))
        JobActions(
            nextSteps = nextSteps,
            tap = tap,
            undoWindowSeconds = undoWindowSeconds,
            onShift = onShift,
            onStep = onStep,
            onFinish = onFinish,
            onCannot = onCannot,
            onUndo = onUndo,
            onStartShiftAndGo = onStartShiftAndGo,
        )
    }
}
