package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.cooldesk.technician.data.StepRules
import com.cooldesk.technician.data.TapRecord
import com.cooldesk.technician.ui.components.ConfirmDialog
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.components.TextAction
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.countdown
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.Navigation
import com.composables.icons.lucide.Undo2
import com.composables.icons.lucide.Wrench
import kotlinx.coroutines.delay

/**
 * The single big button for the job's next step, plus the two small things around it: giving up on the job,
 * and taking back a tap made by mistake. Used on both the home card and the job screen.
 */
@Composable
fun JobActions(
    nextSteps: List<String>,
    tap: TapRecord?,
    undoWindowSeconds: Int,
    onShift: Boolean,
    onStep: (String) -> Unit,
    onFinish: () -> Unit,
    onCannot: (fromArrived: Boolean) -> Unit,
    onUndo: () -> Unit,
    onStartShiftAndGo: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var askToStartWork by remember { mutableStateOf(false) }

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        when (nextSteps.firstOrNull()) {
            StepRules.ON_THE_WAY -> PrimaryButton(
                "I'm on my way",
                icon = Lucide.Navigation,
                onClick = { if (onShift) onStep(StepRules.ON_THE_WAY) else askToStartWork = true },
            )
            StepRules.ARRIVED -> PrimaryButton("I've arrived", icon = Lucide.MapPin, onClick = { onStep(StepRules.ARRIVED) })
            StepRules.WORK_STARTED -> PrimaryButton("Start the job", icon = Lucide.Wrench, onClick = { onStep(StepRules.WORK_STARTED) })
            StepRules.COMPLETED -> PrimaryButton("Work finished", icon = Lucide.CircleCheck, onClick = onFinish)
            else -> Unit
        }

        val canGiveUp = nextSteps.contains(StepRules.CANNOT_COMPLETE) || nextSteps.contains(StepRules.WORK_STARTED)
        if (canGiveUp) {
            TextAction(
                "I can't finish this job",
                onClick = { onCannot(!nextSteps.contains(StepRules.CANNOT_COMPLETE)) },
                danger = true,
                modifier = Modifier.fillMaxWidth(),
            )
        }

        UndoBar(tap, undoWindowSeconds, onUndo)
    }

    if (askToStartWork) {
        ConfirmDialog(
            title = "Start your work day?",
            text = "Your work day is not on yet. Start work so the office can see you, then go to the job.",
            confirmLabel = "Start work and go",
            onConfirm = {
                askToStartWork = false
                onStartShiftAndGo()
            },
            onDismiss = { askToStartWork = false },
        )
    }
}

/** A step in the technician's own words. */
fun stepLabel(step: String): String =
    when (step) {
        StepRules.ON_THE_WAY -> "On my way"
        StepRules.ARRIVED -> "Arrived"
        StepRules.WORK_STARTED -> "Job started"
        StepRules.COMPLETED -> "Finished"
        StepRules.CANNOT_COMPLETE -> "Could not finish"
        else -> step
    }

/** For a couple of minutes after a tap: a way back if it was a mistake, with the time left counting down. */
@Composable
fun UndoBar(tap: TapRecord?, windowSeconds: Int, onUndo: () -> Unit, modifier: Modifier = Modifier) {
    if (tap == null) return
    val remaining by produceState(initialValue = secondsLeft(tap, windowSeconds), tap, windowSeconds) {
        while (true) {
            value = secondsLeft(tap, windowSeconds)
            if (value <= 0) break
            delay(1000)
        }
    }
    if (remaining <= 0) return
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .fillMaxWidth()
            .height(52.dp)
            .clickable(onClick = onUndo),
    ) {
        Icon(Lucide.Undo2, contentDescription = null, tint = Palette.TextSoft, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(10.dp))
        Text(
            "Tapped by mistake? Undo \"${stepLabel(tap.step)}\"",
            style = MaterialTheme.typography.titleSmall,
            color = Palette.TextSoft,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(12.dp))
        Text(countdown(remaining), style = MaterialTheme.typography.titleSmall, color = Palette.TextMuted)
    }
}

private fun secondsLeft(tap: TapRecord, windowSeconds: Int): Long =
    windowSeconds - (System.currentTimeMillis() - tap.at) / 1000
