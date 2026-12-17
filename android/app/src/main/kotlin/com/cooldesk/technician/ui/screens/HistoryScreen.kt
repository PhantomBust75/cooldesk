package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.data.api.HISTORY_PAGE_SIZE
import com.cooldesk.technician.data.api.HistoryItem
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.EmptyState
import com.cooldesk.technician.ui.components.JobStatusChip
import com.cooldesk.technician.ui.components.JobTypeChip
import com.cooldesk.technician.ui.components.TopBar
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.formatDay
import com.cooldesk.technician.util.formatMoney
import com.cooldesk.technician.util.formatTime
import com.cooldesk.technician.util.parseInstant
import com.cooldesk.technician.util.shortAddress
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.History
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Search
import java.time.Instant
import kotlin.math.roundToLong
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The same filters as the web's Job history. */
private val FILTERS = listOf(
    null to "All",
    "completed" to "Completed",
    "resolved" to "Resolved",
    "resolved_on_revisit" to "Resolved on revisit",
    "needs_revisit" to "Needs revisit",
)

@Composable
fun HistoryScreen(vm: AppViewModel, contentPadding: PaddingValues, onOpenJob: (String) -> Unit) {
    val cached by vm.history.collectAsStateWithLifecycle()
    var filter by rememberSaveable { mutableStateOf<String?>(null) }
    var search by rememberSaveable { mutableStateOf("") }
    var jobs by remember { mutableStateOf<List<HistoryItem>?>(null) }
    var loading by remember { mutableStateOf(false) }
    var reachedEnd by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    suspend fun loadFirstPage() {
        loading = true
        val page = vm.historyPage(filter, search, 0)
        failed = page == null
        // Without internet, the unfiltered list falls back to what was saved on the phone.
        jobs = page ?: if (filter == null && search.isBlank()) cached else null
        reachedEnd = page == null || page.size < HISTORY_PAGE_SIZE
        loading = false
    }

    suspend fun loadMore() {
        val current = jobs ?: return
        if (loading || reachedEnd) return
        loading = true
        val page = vm.historyPage(filter, search, current.size)
        if (page != null) {
            jobs = current + page.filter { new -> current.none { it.id == new.id } }
            reachedEnd = page.size < HISTORY_PAGE_SIZE
        }
        loading = false
    }

    LaunchedEffect(filter, search) {
        if (search.isNotEmpty()) delay(350) // wait until they stop typing
        loadFirstPage()
    }

    Column(modifier = Modifier.fillMaxSize()) {
        TopBar("Job history", onBack = null)
        OutlinedTextField(
            value = search,
            onValueChange = { search = it },
            singleLine = true,
            placeholder = { Text("Search customer or brand", color = Palette.TextMuted) },
            leadingIcon = { Icon(Lucide.Search, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(20.dp)) },
            textStyle = MaterialTheme.typography.bodyLarge,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            shape = RoundedCornerShape(16.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Palette.Ink,
                unfocusedBorderColor = Palette.LineStrong,
                focusedContainerColor = Color.White,
                unfocusedContainerColor = Color.White,
                cursorColor = Palette.Ink,
            ),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp),
        )
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
        ) {
            FILTERS.forEach { (value, label) ->
                FilterChip(label, selected = filter == value, onClick = { filter = value })
            }
        }

        PullToRefreshBox(
            isRefreshing = loading && jobs != null,
            onRefresh = { scope.launch { loadFirstPage() } },
            modifier = Modifier.fillMaxSize(),
        ) {
            val list = jobs
            when {
                list == null && (loading || !failed) -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = Palette.Ink)
                }
                list.isNullOrEmpty() -> LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        when {
                            failed -> EmptyState(Lucide.History, "Could not load jobs", "Check your internet, then pull down to try again.")
                            search.isNotBlank() || filter != null -> EmptyState(Lucide.History, "No jobs found", "Try another search or filter.")
                            else -> EmptyState(Lucide.History, "No past jobs yet", "Jobs you finish will show here.")
                        }
                    }
                }
                else -> LazyColumn(
                    contentPadding = PaddingValues(
                        start = 20.dp,
                        end = 20.dp,
                        top = 4.dp,
                        bottom = contentPadding.calculateBottomPadding() + 24.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(list, key = { it.id }) { job ->
                        HistoryCard(job, onClick = { onOpenJob(job.id) })
                        if (job.id == list.last().id) LaunchedEffect(list.size) { loadMore() }
                    }
                    if (loading) {
                        item {
                            Box(Modifier.fillMaxWidth().padding(12.dp), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(color = Palette.Ink, modifier = Modifier.size(28.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryCard(job: HistoryItem, onClick: () -> Unit) {
    AppCard(onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    JobTypeChip(job.type)
                    Spacer(Modifier.width(8.dp))
                    JobStatusChip(job.status)
                }
                Spacer(Modifier.height(10.dp))
                Text(job.customerName, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    shortAddress(job.address),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Palette.TextSoft,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val at = parseInstant(job.completedAt)?.let { "${formatDay(it, Instant.now())}, ${formatTime(it)}" }
                val paid = job.amount?.let { amount ->
                    formatMoney(amount.roundToLong()) + (job.paymentMethodName?.let { " · $it" } ?: "")
                }
                val meta = listOfNotNull(at, paid).joinToString("  ·  ")
                if (meta.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    Text(meta, style = MaterialTheme.typography.bodyMedium, color = Palette.TextMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Icon(Lucide.ChevronRight, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(24.dp))
        }
    }
}

@Composable
private fun FilterChip(label: String, selected: Boolean, onClick: () -> Unit) {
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
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
        )
    }
}
