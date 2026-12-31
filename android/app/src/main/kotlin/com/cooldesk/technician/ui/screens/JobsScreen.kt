package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.data.api.JobItem
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.EmptyState
import com.cooldesk.technician.ui.components.JobTypeChip
import com.cooldesk.technician.ui.components.TopBar
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.formatDay
import com.cooldesk.technician.util.formatTime
import com.cooldesk.technician.util.parseInstant
import com.cooldesk.technician.util.shortAddress
import com.composables.icons.lucide.Briefcase
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide
import java.time.Instant

/** The jobs assigned for today, with the job history behind its own tab. */
@Composable
fun JobsScreen(vm: AppViewModel, contentPadding: PaddingValues, onOpenJob: (String) -> Unit) {
    var showHistory by rememberSaveable { mutableStateOf(false) }

    Column(modifier = Modifier.fillMaxSize()) {
        TopBar("My jobs", onBack = null)
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp),
        ) {
            SegmentChip("Today", selected = !showHistory, onClick = { showHistory = false })
            SegmentChip("History", selected = showHistory, onClick = { showHistory = true })
        }
        Spacer(Modifier.height(8.dp))
        if (showHistory) {
            HistoryContent(vm, contentPadding, onOpenJob)
        } else {
            TodayJobs(vm, contentPadding, onOpenJob)
        }
    }
}

@Composable
private fun TodayJobs(vm: AppViewModel, contentPadding: PaddingValues, onOpenJob: (String) -> Unit) {
    val jobs by vm.jobs.collectAsStateWithLifecycle()
    val syncing by vm.syncing.collectAsStateWithLifecycle()

    val today = listOfNotNull(jobs?.current) + jobs?.queue.orEmpty()
    val upcoming = jobs?.upcoming.orEmpty()

    PullToRefreshBox(
        isRefreshing = syncing,
        onRefresh = { vm.refresh() },
        modifier = Modifier.fillMaxSize(),
    ) {
        if (today.isEmpty() && upcoming.isEmpty()) {
            LazyColumn(Modifier.fillMaxSize()) {
                item {
                    EmptyState(
                        Lucide.Briefcase,
                        "No jobs assigned",
                        "Jobs the office assigns to you will show here.",
                    )
                }
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(
                    start = 20.dp,
                    end = 20.dp,
                    top = 4.dp,
                    bottom = contentPadding.calculateBottomPadding() + 24.dp,
                ),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                if (today.isNotEmpty()) {
                    item { Text("Today", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 2.dp)) }
                    items(today, key = { it.id }) { JobRow(it, showDay = false) { onOpenJob(it.id) } }
                }
                if (upcoming.isNotEmpty()) {
                    item { Text("Later", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 6.dp)) }
                    items(upcoming, key = { it.id }) { JobRow(it, showDay = true) { onOpenJob(it.id) } }
                }
            }
        }
    }
}

@Composable
private fun JobRow(job: JobItem, showDay: Boolean, onClick: () -> Unit) {
    AppCard(onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    JobTypeChip(job.type)
                    val at = parseInstant(job.scheduledAt)
                    if (at != null) {
                        Spacer(Modifier.width(10.dp))
                        Text(
                            if (showDay) "${formatDay(at, Instant.now())}, ${formatTime(at)}" else formatTime(at),
                            style = MaterialTheme.typography.titleSmall,
                            color = Palette.TextSoft,
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                Text(job.customerName, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    shortAddress(job.address),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Palette.TextSoft,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Icon(Lucide.ChevronRight, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(24.dp))
        }
    }
}

@Composable
private fun SegmentChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = if (selected) Palette.Ink else Palette.Card,
        border = BorderStroke(1.dp, if (selected) Palette.Ink else Palette.Line),
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelLarge,
            color = if (selected) Color.White else Palette.TextSoft,
            modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp),
        )
    }
}
