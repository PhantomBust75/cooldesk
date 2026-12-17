package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.data.StepExtras
import com.cooldesk.technician.data.StepRules
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.components.Banner
import com.cooldesk.technician.ui.components.ChoiceRow
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.components.Tone
import com.cooldesk.technician.ui.components.TopBar
import com.cooldesk.technician.ui.theme.Palette
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Send

/** Sends a job back to the office when it cannot be done, with the reason the office needs. */
@Composable
fun CannotCompleteScreen(
    vm: AppViewModel,
    jobId: String,
    fromArrived: Boolean,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val config by vm.config.collectAsStateWithLifecycle()
    val reasons = config?.cannotCompleteReasons.orEmpty()
    var reasonId by rememberSaveable { mutableStateOf<String?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    var sending by rememberSaveable { mutableStateOf(false) }

    val chosen = reasons.firstOrNull { it.id == reasonId }
    val needsNote = chosen?.code == "other"
    val ready = chosen != null && (!needsNote || note.isNotBlank())

    Column(modifier = Modifier.fillMaxSize().background(Palette.Paper).imePadding()) {
        TopBar("Can't finish this job", onBack)
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Why can't you finish it?", style = MaterialTheme.typography.titleLarge)
            if (reasons.isEmpty()) {
                Banner("The reasons did not load. Connect to the internet and open this screen again.", Tone.Warning)
            }
            reasons.forEach { reason ->
                ChoiceRow(reason.label, reasonId == reason.id, { reasonId = reason.id })
            }
            if (chosen != null) {
                Text(
                    if (needsNote) "Tell the office what happened" else "Anything to add? (optional)",
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.padding(top = 4.dp),
                )
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it.take(500) },
                    minLines = 3,
                    maxLines = 5,
                    textStyle = MaterialTheme.typography.bodyLarge,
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
            }
            Text(
                "The office will be told straight away. You cannot take this back.",
                style = MaterialTheme.typography.bodyMedium,
                color = Palette.TextMuted,
            )
            Spacer(Modifier.height(8.dp))
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Palette.Card)
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 12.dp),
        ) {
            PrimaryButton(
                "Send to office",
                icon = Lucide.Send,
                enabled = ready,
                loading = sending,
                onClick = {
                    sending = true
                    vm.step(
                        jobId,
                        StepRules.CANNOT_COMPLETE,
                        StepExtras(
                            reasonId = reasonId,
                            note = note.trim().ifBlank { null },
                            startWorkFirst = fromArrived,
                        ),
                        then = onDone,
                    )
                },
            )
        }
    }
}
