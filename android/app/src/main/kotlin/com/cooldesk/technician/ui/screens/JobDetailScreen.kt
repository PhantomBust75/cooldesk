package com.cooldesk.technician.ui.screens

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.data.StepRules
import com.cooldesk.technician.data.api.JobDetail
import com.cooldesk.technician.data.api.PaymentInfo
import com.cooldesk.technician.data.api.StepRecord
import com.cooldesk.technician.data.api.TimelineEvent
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.Banner
import com.cooldesk.technician.ui.components.JobStatusChip
import com.cooldesk.technician.ui.components.JobTypeChip
import com.cooldesk.technician.ui.components.OutlineButton
import com.cooldesk.technician.ui.components.Pill
import com.cooldesk.technician.ui.components.SectionTitle
import com.cooldesk.technician.ui.components.StageChip
import com.cooldesk.technician.ui.components.StepRail
import com.cooldesk.technician.ui.components.Tone
import com.cooldesk.technician.ui.components.TopBar
import com.cooldesk.technician.ui.components.statusLabel
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.Photos
import com.cooldesk.technician.util.callPhone
import com.cooldesk.technician.util.formatDay
import com.cooldesk.technician.util.formatDistance
import com.cooldesk.technician.util.formatMinutes
import com.cooldesk.technician.util.formatMoney
import com.cooldesk.technician.util.formatTime
import com.cooldesk.technician.util.navigateTo
import com.cooldesk.technician.util.parseInstant
import com.composables.icons.lucide.Camera
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.ChevronUp
import com.composables.icons.lucide.Images
import com.composables.icons.lucide.Clock
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.Navigation
import com.composables.icons.lucide.Package
import com.composables.icons.lucide.Phone
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.Wrench
import java.io.File
import java.time.Instant
import kotlin.math.roundToLong

@Composable
fun JobDetailScreen(
    vm: AppViewModel,
    jobId: String,
    onBack: () -> Unit,
    onFinish: (atMs: Long) -> Unit,
    onCannot: (fromArrived: Boolean) -> Unit,
) {
    val context = LocalContext.current
    val detail by vm.job(jobId).collectAsStateWithLifecycle(null)
    val tap by vm.tap(jobId).collectAsStateWithLifecycle(null)
    val pendingPhotos by vm.pendingPhotos(jobId).collectAsStateWithLifecycle(0)
    val config by vm.config.collectAsStateWithLifecycle()
    val onShift by vm.onShift.collectAsStateWithLifecycle()
    val online by vm.online.collectAsStateWithLifecycle()

    // A full sync (one runs after every photo is sent) drops the saved copy of a job that is no longer
    // current, such as a finished job opened from History. Load it again instead of leaving a spinner
    // up, and keep showing the job meanwhile.
    LaunchedEffect(jobId, detail == null) { if (detail == null) vm.loadJob(jobId) }
    var lastShown by remember(jobId) { mutableStateOf<JobDetail?>(null) }
    LaunchedEffect(detail) { detail?.let { lastShown = it } }

    // The camera app writes into this file; remembered across a screen turn or the app being closed meanwhile.
    var cameraPath by rememberSaveable { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val path = cameraPath
        cameraPath = null
        if (taken && path != null) vm.addPhoto(jobId, File(path)) else if (path != null) File(path).delete()
    }

    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MAX_GALLERY_PHOTOS)) { uris ->
        if (uris.isNotEmpty()) vm.addGalleryPhotos(jobId, uris)
    }

    fun pickFromGallery() {
        gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }

    fun takePhoto() {
        val file = Photos.newCameraFile(context)
        cameraPath = file.absolutePath
        val uri: Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        camera.launch(uri)
    }

    Column(modifier = Modifier.fillMaxSize().background(Palette.Paper)) {
        TopBar("Job", onBack)
        val job = detail ?: lastShown
        if (job == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (online) {
                    CircularProgressIndicator(color = Palette.Ink)
                } else {
                    Banner("No internet. Connect to open this job.", Tone.Info, modifier = Modifier.padding(20.dp))
                }
            }
            return@Column
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Summary(job)
            if (job.nextSteps.isNotEmpty()) {
                AppCard { StepRail(StepRules.railPosition(job.nextSteps)) }
            }
            ContactCard(
                job = job,
                onCall = { phone -> if (!callPhone(context, phone)) vm.say("No phone app found.") },
                onNavigate = {
                    if (!navigateTo(context, job.latitude?.toDoubleOrNull(), job.longitude?.toDoubleOrNull(), job.address)) {
                        vm.say("No maps app found.")
                    }
                },
            )
            if (!job.officeNotes.isNullOrBlank()) {
                AppCard {
                    Text("Note from the office", style = MaterialTheme.typography.titleSmall, color = Palette.TextSoft)
                    Spacer(Modifier.height(6.dp))
                    Text(job.officeNotes, style = MaterialTheme.typography.bodyLarge)
                }
            }
            if (job.tasks.isNotEmpty()) {
                AppCard {
                    HeadingRow(Lucide.Wrench, "Work to do")
                    job.tasks.forEach { task ->
                        Spacer(Modifier.height(10.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(task.name, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                            task.standardMinutes?.let {
                                Text(formatMinutes(it), style = MaterialTheme.typography.bodyMedium, color = Palette.TextMuted)
                            }
                        }
                    }
                }
            }
            if (job.units.isNotEmpty()) {
                AppCard {
                    HeadingRow(Lucide.Package, if (job.units.size == 1) "AC unit" else "AC units")
                    job.units.forEach { unit ->
                        Spacer(Modifier.height(10.dp))
                        val line = listOfNotNull(
                            unit.label,
                            unit.model,
                            unit.unitType?.replace('_', ' '),
                            unit.tonnage?.let { "$it ton" },
                        ).joinToString(" · ")
                        Text(line.ifBlank { "AC unit" }, style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }

            PhotosCard(
                saved = job.photoCount,
                waiting = pendingPhotos,
                canAdd = job.status != "cancelled",
                onTake = ::takePhoto,
                onPick = ::pickFromGallery,
            )

            if (job.steps.isNotEmpty()) {
                SectionTitle("What you did")
                AppCard {
                    job.steps.forEachIndexed { index, step ->
                        if (index > 0) HorizontalDivider(color = Palette.Line, modifier = Modifier.padding(vertical = 10.dp))
                        StepLine(step)
                    }
                }
            }
            job.payment?.let { PaymentCard(it) }
            if (job.timeline.isNotEmpty()) {
                // Closed until tapped: the job's own details matter more on the job, and the history can run long.
                var timelineOpen by rememberSaveable { mutableStateOf(false) }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(
                            onClickLabel = if (timelineOpen) "Hide the timeline" else "Show the timeline",
                            role = Role.Button,
                        ) { timelineOpen = !timelineOpen },
                ) {
                    SectionTitle("Timeline", modifier = Modifier.weight(1f))
                    Text("${job.timeline.size}", style = MaterialTheme.typography.bodyMedium, color = Palette.TextMuted)
                    Spacer(Modifier.width(6.dp))
                    Icon(
                        if (timelineOpen) Lucide.ChevronUp else Lucide.ChevronDown,
                        contentDescription = null,
                        tint = Palette.TextMuted,
                        modifier = Modifier.size(24.dp),
                    )
                }
                AnimatedVisibility(visible = timelineOpen, enter = expandVertically(), exit = shrinkVertically()) {
                    AppCard {
                        job.timeline.forEachIndexed { index, event ->
                            if (index > 0) HorizontalDivider(color = Palette.Line, modifier = Modifier.padding(vertical = 10.dp))
                            TimelineLine(event)
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }

        if (job.nextSteps.isNotEmpty() || tap != null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Palette.Card)
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 12.dp),
            ) {
                JobActions(
                    nextSteps = job.nextSteps,
                    tap = tap,
                    undoWindowSeconds = config?.undoWindowSeconds ?: 120,
                    onShift = onShift,
                    onStep = { step -> vm.step(jobId, step) },
                    onFinish = { onFinish(System.currentTimeMillis()) },
                    onCannot = onCannot,
                    onUndo = { vm.undo(jobId) },
                    onStartShiftAndGo = {
                        vm.startShift()
                        vm.step(jobId, StepRules.ON_THE_WAY)
                    },
                )
            }
        }
    }
}

@Composable
private fun Summary(job: JobDetail) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            JobTypeChip(job.type)
            if (job.nextSteps.isNotEmpty()) {
                Spacer(Modifier.width(8.dp))
                StageChip(job.nextSteps, isQueued = false)
            } else if (job.status in FINISHED_STATUSES) {
                Spacer(Modifier.width(8.dp))
                JobStatusChip(job.status)
            }
        }
        Text(job.customerName, style = MaterialTheme.typography.displaySmall)
        val when_ = parseInstant(job.scheduledAt)?.let { "${formatDay(it, Instant.now())}, ${formatTime(it)}" }
        val meta = listOfNotNull(
            when_,
            job.expectedMinutes?.let { "About ${formatMinutes(it)}" },
            job.brandName,
            job.dealerName,
        ).joinToString(" · ")
        if (meta.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Lucide.Clock, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Text(meta, style = MaterialTheme.typography.bodyLarge, color = Palette.TextSoft)
            }
        }
    }
}

@Composable
private fun ContactCard(job: JobDetail, onCall: (String) -> Unit, onNavigate: () -> Unit) {
    AppCard {
        Row(verticalAlignment = Alignment.Top) {
            Icon(Lucide.MapPin, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(22.dp).padding(top = 2.dp))
            Spacer(Modifier.width(10.dp))
            Text(job.address.ifBlank { "No address" }, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        }
        if (!job.phone.isNullOrBlank()) {
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Lucide.Phone, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(22.dp))
                Spacer(Modifier.width(10.dp))
                Text(job.phone, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            }
        }
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            OutlineButton(
                "Call",
                onClick = { job.phone?.let(onCall) },
                icon = Lucide.Phone,
                enabled = !job.phone.isNullOrBlank(),
                modifier = Modifier.weight(1f),
            )
            OutlineButton("Map", onClick = onNavigate, icon = Lucide.Navigation, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
private fun HeadingRow(icon: ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.titleMedium)
    }
}

@Composable
private fun PhotosCard(saved: Int, waiting: Int, canAdd: Boolean, onTake: () -> Unit, onPick: () -> Unit) {
    AppCard {
        HeadingRow(Lucide.Camera, "Photos")
        Spacer(Modifier.height(6.dp))
        val total = saved + waiting
        Text(
            when {
                total == 0 -> "No photos yet."
                waiting > 0 -> "$total photo${if (total == 1) "" else "s"}. $waiting will be sent when you have internet."
                else -> "$total photo${if (total == 1) "" else "s"} sent to the office."
            },
            style = MaterialTheme.typography.bodyMedium,
            color = Palette.TextSoft,
        )
        if (canAdd) {
            Spacer(Modifier.height(14.dp))
            OutlineButton("Take a photo", onClick = onTake, icon = Lucide.Camera, modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(10.dp))
            OutlineButton("Choose from gallery", onClick = onPick, icon = Lucide.Images, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** Photos one gallery pick may add, so a slip of the finger cannot queue hundreds. */
private const val MAX_GALLERY_PHOTOS = 10

private val FINISHED_STATUSES = setOf("completed", "resolved", "resolved_on_revisit", "needs_revisit", "cancelled")

/** The same wording as the web job page's Timeline tab. */
private val EVENT_LABELS = mapOf(
    "status_transition" to "Status changed",
    "status_undo" to "Status rolled back",
    "owner_quick_complete" to "Completed by owner",
    "technician_assigned" to "Technician assigned",
    "assignment" to "Technician assigned",
    "scheduling_conflict_ack" to "Scheduling conflict acknowledged",
    "schedule_rescheduled" to "Rescheduled",
    "revisit_created" to "Revisit created",
    "revisit_scheduled" to "Revisit scheduled",
    "cancellation" to "Job cancelled",
    "cancellation_request" to "Cancellation requested",
    "cancellation_approved" to "Cancellation approved",
    "cancellation_rejected" to "Cancellation rejected",
    "reopened" to "Job reopened",
    "payment_recorded" to "Payment recorded",
    "rollback_payment_voided" to "Payment voided",
    "system_event" to "System event",
    "vcid_review_required" to "Needs VCID review",
)

private fun money(amount: Double) = formatMoney(amount.roundToLong())

@Composable
private fun PaymentCard(payment: PaymentInfo) {
    SectionTitle("Payment")
    AppCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(money(payment.amount), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
            when (payment.status) {
                "collected" -> Pill("Collected", Palette.Green, Palette.GreenBg, Palette.GreenLine)
                "pending" -> Pill("Pending", Palette.Amber, Palette.AmberBg, Palette.AmberLine)
                else -> Pill(statusLabel(payment.status), Palette.TextSoft, Palette.Fill, Palette.Line)
            }
        }
        if (payment.items.isNotEmpty() || payment.installationCharge != null) {
            Spacer(Modifier.height(12.dp))
            payment.installationCharge?.let { charge ->
                AmountLine(listOfNotNull("Installation", payment.installedBrandName).joinToString(" · "), money(charge))
            }
            payment.items.forEach { item ->
                val qty = if (item.quantity == item.quantity.roundToLong().toDouble()) item.quantity.roundToLong().toString() else item.quantity.toString()
                AmountLine("${item.name} × $qty", money(item.total))
            }
        }
        HorizontalDivider(color = Palette.Line, modifier = Modifier.padding(vertical = 12.dp))
        DetailLine("Payment method", payment.methodName ?: "—")
        DetailLine("Recorded by", payment.recordedByName ?: "—")
        DetailLine("Date & time", parseInstant(payment.recordedAt)?.let { "${formatDay(it, Instant.now())}, ${formatTime(it)}" } ?: "—")
    }
}

@Composable
private fun AmountLine(label: String, amount: String) {
    Row(Modifier.padding(vertical = 3.dp)) {
        Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Text(amount, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun DetailLine(label: String, value: String) {
    Row(Modifier.padding(vertical = 3.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun TimelineLine(event: TimelineEvent) {
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                EVENT_LABELS[event.eventType] ?: statusLabel(event.eventType),
                style = MaterialTheme.typography.titleSmall,
                modifier = Modifier.weight(1f),
            )
            parseInstant(event.occurredAt)?.let {
                Text("${formatDay(it, Instant.now())}, ${formatTime(it)}", style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
            }
        }
        if (event.toStatus != null) {
            Spacer(Modifier.height(4.dp))
            val change = listOfNotNull(event.fromStatus?.let(::statusLabel), statusLabel(event.toStatus)).joinToString(" → ")
            Text(change, style = MaterialTheme.typography.bodyMedium)
        }
        Spacer(Modifier.height(2.dp))
        Text(event.actorName ?: "System", style = MaterialTheme.typography.bodySmall, color = Palette.TextMuted)
        if (!event.reason.isNullOrBlank()) {
            Spacer(Modifier.height(4.dp))
            Text("“${event.reason}”", style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
        }
    }
}

@Composable
private fun StepLine(step: StepRecord) {
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stepLabel(step.step), style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
            parseInstant(step.recordedAt)?.let {
                Text(formatTime(it), style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
            }
        }
        if (step.farFromPin == true) {
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Lucide.TriangleAlert, contentDescription = null, tint = Palette.Amber, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                val away = step.distanceFromPinMeters?.let { " (${formatDistance(it)} away)" }.orEmpty()
                Text("You were far from the job address$away.", style = MaterialTheme.typography.bodySmall, color = Palette.Amber)
            }
        }
    }
}
