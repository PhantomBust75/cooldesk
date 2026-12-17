package com.cooldesk.technician.ui.screens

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
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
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
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.History
import com.composables.icons.lucide.Lucide
import java.time.Instant

@Composable
fun HistoryScreen(vm: AppViewModel, contentPadding: PaddingValues, onOpenJob: (String) -> Unit) {
    val history by vm.history.collectAsStateWithLifecycle()
    val syncing by vm.syncing.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) { vm.refreshHistory() }

    Column(modifier = Modifier.fillMaxSize()) {
        TopBar("Finished jobs", onBack = null)
        PullToRefreshBox(
            isRefreshing = syncing,
            onRefresh = { vm.refreshHistory() },
            modifier = Modifier.fillMaxSize(),
        ) {
            val list = history
            when {
                list == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = Palette.Ink)
                }
                list.isEmpty() -> LazyColumn(Modifier.fillMaxSize()) {
                    item { EmptyState(Lucide.History, "No finished jobs yet", "Jobs you finish in the last 30 days will show here.") }
                }
                else -> LazyColumn(
                    contentPadding = PaddingValues(
                        start = 20.dp,
                        end = 20.dp,
                        top = 8.dp,
                        bottom = contentPadding.calculateBottomPadding() + 24.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(list, key = { it.id }) { job ->
                        AppCard(onClick = { onOpenJob(job.id) }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        JobTypeChip(job.type)
                                        val at = parseInstant(job.completedAt)
                                        if (at != null) {
                                            Spacer(Modifier.width(10.dp))
                                            Text(
                                                "${formatDay(at, Instant.now())}, ${formatTime(at)}",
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
                }
            }
        }
    }
}
