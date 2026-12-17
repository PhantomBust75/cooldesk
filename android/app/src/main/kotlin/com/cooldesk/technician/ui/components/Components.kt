package com.cooldesk.technician.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cooldesk.technician.ui.theme.Palette
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.Navigation
import com.composables.icons.lucide.Wrench

private val ButtonShape = RoundedCornerShape(16.dp)
private val CardShape = RoundedCornerShape(20.dp)

/** The one big button on a screen: black, full width, thumb-sized. */
@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    loading: Boolean = false,
) {
    Button(
        onClick = onClick,
        enabled = enabled && !loading,
        shape = ButtonShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = Palette.Ink,
            contentColor = Color.White,
            disabledContainerColor = Palette.LineStrong,
            disabledContentColor = Color.White,
        ),
        contentPadding = PaddingValues(horizontal = 20.dp),
        modifier = modifier.fillMaxWidth().height(64.dp),
    ) {
        if (loading) {
            CircularProgressIndicator(color = Color.White, strokeWidth = 3.dp, modifier = Modifier.size(24.dp))
        } else {
            if (icon != null) {
                Icon(icon, contentDescription = null, modifier = Modifier.size(24.dp))
                Spacer(Modifier.width(10.dp))
            }
            Text(text, style = MaterialTheme.typography.labelLarge.copy(fontSize = 19.sp), color = Color.White)
        }
    }
}

/** A calmer second choice: white with a line around it. [danger] turns the label red. */
@Composable
fun OutlineButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    danger: Boolean = false,
) {
    val tint = if (danger) Palette.Red else Palette.Text
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = ButtonShape,
        border = BorderStroke(1.5.dp, if (danger) Palette.RedLine else Palette.LineStrong),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = Color.White, contentColor = tint),
        contentPadding = PaddingValues(horizontal = 16.dp),
        modifier = modifier.height(56.dp),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(22.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, style = MaterialTheme.typography.titleSmall.copy(fontSize = 16.sp), color = tint)
    }
}

@Composable
fun TextAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, danger: Boolean = false) {
    TextButton(onClick = onClick, modifier = modifier.height(48.dp)) {
        Text(
            text,
            style = MaterialTheme.typography.titleSmall,
            color = if (danger) Palette.Red else Palette.TextSoft,
        )
    }
}

@Composable
fun AppCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val base = modifier.fillMaxWidth()
    if (onClick != null) {
        Surface(
            onClick = onClick,
            shape = CardShape,
            color = Palette.Card,
            border = BorderStroke(1.dp, Palette.Line),
            modifier = base,
        ) { Column(Modifier.padding(18.dp), content = content) }
    } else {
        Surface(
            shape = CardShape,
            color = Palette.Card,
            border = BorderStroke(1.dp, Palette.Line),
            modifier = base,
        ) { Column(Modifier.padding(18.dp), content = content) }
    }
}

@Composable
fun Pill(
    text: String,
    foreground: Color,
    background: Color,
    border: Color,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .background(background, CircleShape)
            .border(1.dp, border, CircleShape)
            .padding(horizontal = 12.dp, vertical = 5.dp),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = foreground, modifier = Modifier.size(14.dp))
            Spacer(Modifier.width(5.dp))
        }
        Text(text, style = MaterialTheme.typography.labelMedium, color = foreground)
    }
}

/** Installation = green, Complaint = orange, exactly as in the web app. */
@Composable
fun JobTypeChip(type: String, modifier: Modifier = Modifier) {
    if (type == "installation") {
        Pill("Installation", Palette.Green, Palette.GreenBg, Palette.GreenLine, modifier)
    } else {
        Pill("Complaint", Palette.Orange, Palette.OrangeBg, Palette.OrangeLine, modifier)
    }
}

/** A finished job's status, worded as in the web's Job history. */
@Composable
fun JobStatusChip(status: String, modifier: Modifier = Modifier) {
    when (status) {
        "completed" -> Pill("Completed", Palette.Green, Palette.GreenBg, Palette.GreenLine, modifier)
        "resolved" -> Pill("Resolved", Palette.Green, Palette.GreenBg, Palette.GreenLine, modifier)
        "resolved_on_revisit" -> Pill("Resolved on revisit", Palette.Green, Palette.GreenBg, Palette.GreenLine, modifier)
        "needs_revisit" -> Pill("Needs revisit", Palette.Amber, Palette.AmberBg, Palette.AmberLine, modifier)
        "cancelled" -> Pill("Cancelled", Palette.Red, Palette.RedBg, Palette.RedLine, modifier)
        else -> Pill(statusLabel(status), Palette.TextSoft, Palette.Fill, Palette.Line, modifier)
    }
}

/** "needs_revisit" -> "Needs revisit". */
fun statusLabel(status: String): String = status.replace('_', ' ').replaceFirstChar { it.uppercase() }

/** What stage the job is at, in the technician's own words. */
@Composable
fun StageChip(nextSteps: List<String>, isQueued: Boolean, modifier: Modifier = Modifier) {
    when {
        isQueued -> Pill("Waiting", Palette.TextSoft, Palette.Fill, Palette.Line, modifier)
        nextSteps.contains("completed") -> Pill("Working", Palette.Amber, Palette.AmberBg, Palette.AmberLine, modifier)
        nextSteps.contains("work_started") -> Pill("Arrived", Palette.Teal, Palette.TealBg, Palette.TealLine, modifier)
        nextSteps.contains("arrived") -> Pill("On the way", Palette.TextSoft, Palette.Fill, Palette.Line, modifier)
        else -> Pill("Not started", Palette.TextSoft, Palette.Fill, Palette.Line, modifier)
    }
}

enum class Tone { Info, Warning, Danger, Good }

@Composable
fun Banner(
    text: String,
    tone: Tone,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val (fg, bg, line) = when (tone) {
        Tone.Info -> Triple(Palette.TextSoft, Palette.Fill, Palette.Line)
        Tone.Warning -> Triple(Palette.Amber, Palette.AmberBg, Palette.AmberLine)
        Tone.Danger -> Triple(Palette.Red, Palette.RedBg, Palette.RedLine)
        Tone.Good -> Triple(Palette.Teal, Palette.TealBg, Palette.TealLine)
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .fillMaxWidth()
            .background(bg, RoundedCornerShape(16.dp))
            .border(1.dp, line, RoundedCornerShape(16.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = fg, modifier = Modifier.size(22.dp))
            Spacer(Modifier.width(10.dp))
        }
        Text(text, style = MaterialTheme.typography.bodyMedium, color = fg, modifier = Modifier.weight(1f))
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.width(8.dp))
            TextButton(onClick = onAction) {
                Text(actionLabel, style = MaterialTheme.typography.titleSmall, color = fg)
            }
        }
    }
}

private val railIcons = listOf(Lucide.Navigation, Lucide.MapPin, Lucide.Wrench, Lucide.CircleCheck)
private val railLabels = listOf("On the way", "Arrived", "Working", "Done")

/**
 * Four stops from leaving to finishing. Stops already passed are black with a tick, the next one has a
 * black ring, the rest are grey. Readable at a glance without reading a word.
 */
@Composable
fun StepRail(position: Int, modifier: Modifier = Modifier) {
    Row(modifier = modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        railIcons.forEachIndexed { index, icon ->
            val passed = index < position
            val current = index == position
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(64.dp)) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(44.dp)
                        .background(if (passed) Palette.Ink else Color.White, CircleShape)
                        .border(
                            width = if (current) 3.dp else 1.5.dp,
                            color = if (passed || current) Palette.Ink else Palette.LineStrong,
                            shape = CircleShape,
                        ),
                ) {
                    Icon(
                        imageVector = if (passed) Lucide.Check else icon,
                        contentDescription = null,
                        tint = if (passed) Color.White else if (current) Palette.Ink else Palette.TextMuted,
                        modifier = Modifier.size(22.dp),
                    )
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    railLabels[index],
                    style = MaterialTheme.typography.labelSmall,
                    color = if (current) Palette.Ink else Palette.TextMuted,
                    fontWeight = if (current) FontWeight.Bold else FontWeight.Medium,
                    textAlign = TextAlign.Center,
                )
            }
            if (index < railIcons.lastIndex) {
                Box(
                    Modifier
                        .weight(1f)
                        .padding(top = 20.dp)
                        .height(3.dp)
                        .background(if (index < position) Palette.Ink else Palette.Line, CircleShape),
                )
            }
        }
    }
}

@Composable
fun EmptyState(icon: ImageVector, title: String, text: String, modifier: Modifier = Modifier) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier.fillMaxWidth().padding(vertical = 40.dp, horizontal = 24.dp),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(72.dp).background(Palette.Fill, CircleShape),
        ) {
            Icon(icon, contentDescription = null, tint = Palette.TextMuted, modifier = Modifier.size(32.dp))
        }
        Spacer(Modifier.height(16.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft, textAlign = TextAlign.Center)
    }
}

@Composable
fun TopBar(title: String, onBack: (() -> Unit)?, modifier: Modifier = Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .fillMaxWidth()
            .background(Palette.Paper)
            .statusBarsPadding()
            .height(64.dp)
            .padding(horizontal = 8.dp),
    ) {
        if (onBack != null) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.size(48.dp).clickable(onClick = onBack),
            ) {
                Icon(Lucide.ArrowLeft, contentDescription = "Back", modifier = Modifier.size(26.dp))
            }
        } else {
            Spacer(Modifier.width(12.dp))
        }
        Text(title, style = MaterialTheme.typography.titleLarge, maxLines = 1, modifier = Modifier.padding(start = 4.dp))
    }
}

/** A big tappable row that works like a radio button: one choice from a short list. */
@Composable
fun ChoiceRow(label: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(16.dp),
        color = if (selected) Palette.Ink else Palette.Card,
        border = BorderStroke(1.5.dp, if (selected) Palette.Ink else Palette.LineStrong),
        modifier = modifier.fillMaxWidth().height(60.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 18.dp)) {
            Text(
                label,
                style = MaterialTheme.typography.titleSmall.copy(fontSize = 17.sp),
                color = if (selected) Color.White else Palette.Text,
                modifier = Modifier.weight(1f),
            )
            if (selected) Icon(Lucide.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(22.dp))
        }
    }
}

@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    danger: Boolean = false,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Palette.Card,
        title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = { Text(text, style = MaterialTheme.typography.bodyLarge, color = Palette.TextSoft) },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(confirmLabel, style = MaterialTheme.typography.titleMedium, color = if (danger) Palette.Red else Palette.Ink)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", style = MaterialTheme.typography.titleMedium, color = Palette.TextSoft)
            }
        },
    )
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = modifier.padding(top = 8.dp, bottom = 2.dp))
}
