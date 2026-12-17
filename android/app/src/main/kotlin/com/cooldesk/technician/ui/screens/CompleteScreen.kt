package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.data.StepExtras
import com.cooldesk.technician.data.StepRules
import com.cooldesk.technician.data.api.ServiceItemLine
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.components.AppCard
import com.cooldesk.technician.ui.components.Banner
import com.cooldesk.technician.ui.components.ChoiceRow
import com.cooldesk.technician.ui.components.PrimaryButton
import com.cooldesk.technician.ui.components.SectionTitle
import com.cooldesk.technician.ui.components.Tone
import com.cooldesk.technician.ui.components.TopBar
import com.cooldesk.technician.ui.theme.Palette
import com.cooldesk.technician.util.formatMinutes
import com.cooldesk.technician.util.formatMoney
import com.cooldesk.technician.util.parseInstant
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Clock
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Minus
import com.composables.icons.lucide.Plus

/**
 * The money step. The total is worked out for the technician the same way the office portal does it
 * (installation brand fee + items used + any other charge), so there is nothing to add up by hand.
 */
@Composable
fun CompleteScreen(
    vm: AppViewModel,
    jobId: String,
    finishedAtMs: Long,
    onBack: () -> Unit,
    onDone: () -> Unit,
) {
    val detail by vm.job(jobId).collectAsStateWithLifecycle(null)
    val config by vm.config.collectAsStateWithLifecycle()
    val methods by vm.paymentMethods.collectAsStateWithLifecycle()
    val brands by vm.brands.collectAsStateWithLifecycle()
    val items by vm.serviceItems.collectAsStateWithLifecycle()

    var methodId by rememberSaveable { mutableStateOf<String?>(null) }
    var brandId by rememberSaveable { mutableStateOf<String?>(null) }
    var delayId by rememberSaveable { mutableStateOf<String?>(null) }
    var moneyReceived by rememberSaveable { mutableStateOf(true) }
    var otherCharge by rememberSaveable { mutableStateOf("") }
    var sending by rememberSaveable { mutableStateOf(false) }
    // Which items are ticked, and how many of each; a quantity of 0 means not used.
    val used = remember { mutableStateMapOf<String, Int>() }

    val job = detail
    val isInstallation = job?.type == "installation"
    val activeMethods = methods.orEmpty().filter { it.isActive }
    val activeBrands = brands.orEmpty().filter { it.isActive }
    val itemList = items.orEmpty()

    // Single payment method: nothing to choose, so choose it.
    LaunchedEffect(activeMethods.size) {
        if (methodId == null && activeMethods.size == 1) methodId = activeMethods.first().id
    }

    val brandFee = if (isInstallation) activeBrands.firstOrNull { it.id == brandId }?.installationCharge?.toDoubleOrNull() ?: 0.0 else 0.0
    val itemsTotal = itemList.sumOf { item ->
        val qty = used[item.id] ?: 0
        (item.unitPrice?.toDoubleOrNull() ?: 0.0) * qty
    }
    val extra = otherCharge.toDoubleOrNull() ?: 0.0
    val total = brandFee + itemsTotal + extra

    // Work time = from "Job started" to this moment. Over the expected time, the office wants to know why.
    val startedAtMs = job?.steps?.lastOrNull { it.step == StepRules.WORK_STARTED }
        ?.let { parseInstant(it.recordedAt) }?.toEpochMilli()
    val workedMinutes = startedAtMs?.let { ((finishedAtMs - it) / 60_000L).toInt().coerceAtLeast(0) }
    val expected = job?.expectedMinutes
    val needsDelayReason = expected != null && startedAtMs != null && finishedAtMs - startedAtMs > expected * 60_000L
    val delayReasons = config?.delayReasons.orEmpty()

    val ready = job != null &&
        methodId != null &&
        total > 0 &&
        (!needsDelayReason || delayId != null || delayReasons.isEmpty())

    Column(modifier = Modifier.fillMaxSize().background(Palette.Paper).imePadding()) {
        TopBar("Finish job", onBack)
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (job != null) {
                Text(job.customerName, style = MaterialTheme.typography.titleLarge)
            }

            if (needsDelayReason) {
                Banner(
                    "This job took ${formatMinutes(workedMinutes ?: 0)}. It should take about ${formatMinutes(expected ?: 0)}. Tell the office why.",
                    Tone.Warning,
                    icon = Lucide.Clock,
                )
                delayReasons.forEach { reason ->
                    ChoiceRow(reason.label, delayId == reason.id, { delayId = reason.id })
                }
            }

            if (isInstallation) {
                SectionTitle("Which AC did you install?")
                if (activeBrands.isEmpty()) {
                    Text("No brands set up yet. Ask the office.", style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
                }
                activeBrands.forEach { brand ->
                    val fee = brand.installationCharge?.toDoubleOrNull()
                    ChoiceRow(
                        label = if (fee != null && fee > 0) "${brand.name}  ·  ${formatMoney(fee.toLong())}" else brand.name,
                        selected = brandId == brand.id,
                        onClick = { brandId = if (brandId == brand.id) null else brand.id },
                    )
                }
            }

            if (itemList.isNotEmpty()) {
                SectionTitle("Parts and extras you used")
                AppCard {
                    itemList.forEachIndexed { index, item ->
                        if (index > 0) Spacer(Modifier.height(12.dp))
                        ItemRow(
                            name = item.name,
                            price = item.unitPrice?.toDoubleOrNull() ?: 0.0,
                            unit = item.unitLabel,
                            variable = item.pricingType == "variable",
                            quantity = used[item.id] ?: 0,
                            onQuantity = { q -> if (q <= 0) used.remove(item.id) else used[item.id] = q },
                        )
                    }
                }
            }

            SectionTitle("Any other charge? (optional)")
            OutlinedTextField(
                value = otherCharge,
                onValueChange = { text -> otherCharge = text.filter { it.isDigit() }.take(7) },
                singleLine = true,
                placeholder = { Text("Rs 0", color = Palette.TextMuted) },
                textStyle = MaterialTheme.typography.titleMedium,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                shape = RoundedCornerShape(16.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Palette.Ink,
                    unfocusedBorderColor = Palette.LineStrong,
                    focusedContainerColor = Color.White,
                    unfocusedContainerColor = Color.White,
                    cursorColor = Palette.Ink,
                ),
                modifier = Modifier.fillMaxWidth().height(64.dp),
            )

            SectionTitle("How did the customer pay?")
            if (methods == null) {
                Text("Loading…", style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
            } else if (activeMethods.isEmpty()) {
                Banner("No payment methods yet. Connect to the internet and try again.", Tone.Warning)
            }
            activeMethods.forEach { method ->
                ChoiceRow(method.name, methodId == method.id, { methodId = method.id })
            }

            SectionTitle("Did you get the money?")
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                ChoiceRow("Yes", moneyReceived, { moneyReceived = true }, Modifier.weight(1f))
                ChoiceRow("Not yet", !moneyReceived, { moneyReceived = false }, Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Palette.Card)
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 10.dp)) {
                Text("Total", style = MaterialTheme.typography.titleMedium, color = Palette.TextSoft, modifier = Modifier.weight(1f))
                Text(formatMoney(total.toLong()), style = MaterialTheme.typography.displaySmall)
            }
            PrimaryButton(
                "Finish job",
                icon = Lucide.Check,
                enabled = ready,
                loading = sending,
                onClick = {
                    val lines = buildList {
                        itemList.forEach { item ->
                            val qty = used[item.id] ?: 0
                            if (qty > 0) {
                                val price = item.unitPrice?.toDoubleOrNull() ?: 0.0
                                add(ServiceItemLine(item.id, item.name, price, qty.toDouble(), price * qty))
                            }
                        }
                        if (extra > 0) add(ServiceItemLine(null, "Other charge", extra, 1.0, extra))
                    }
                    sending = true
                    vm.step(
                        jobId,
                        StepRules.COMPLETED,
                        StepExtras(
                            recordedAtMs = finishedAtMs,
                            delayReasonId = if (needsDelayReason) delayId else null,
                            paymentAmount = total,
                            paymentMethodId = methodId,
                            paymentStatus = if (moneyReceived) "collected" else "pending",
                            serviceItems = lines.ifEmpty { null },
                            installedBrandId = if (isInstallation) brandId else null,
                            installationCharge = if (isInstallation && brandId != null) brandFee else null,
                        ),
                        then = onDone,
                    )
                },
            )
            if (!ready && job != null) {
                Spacer(Modifier.height(8.dp))
                Text(
                    when {
                        needsDelayReason && delayId == null && delayReasons.isNotEmpty() -> "Choose why the job took longer."
                        total <= 0 -> if (isInstallation) "Choose the AC you installed, or add what you used." else "Add what you used or another charge."
                        methodId == null -> "Choose how the customer paid."
                        else -> ""
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = Palette.TextMuted,
                )
            }
        }
    }
}

@Composable
private fun ItemRow(
    name: String,
    price: Double,
    unit: String?,
    variable: Boolean,
    quantity: Int,
    onQuantity: (Int) -> Unit,
) {
    val priceText = if (variable) "${formatMoney(price.toLong())} per ${unit ?: "unit"}" else formatMoney(price.toLong())
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.titleSmall)
            Text(priceText, style = MaterialTheme.typography.bodyMedium, color = Palette.TextSoft)
        }
        if (variable) {
            Stepper(quantity, onQuantity)
        } else {
            val on = quantity > 0
            Surface(
                onClick = { onQuantity(if (on) 0 else 1) },
                shape = RoundedCornerShape(14.dp),
                color = if (on) Palette.Ink else Palette.Card,
                border = BorderStroke(1.5.dp, if (on) Palette.Ink else Palette.LineStrong),
                modifier = Modifier.size(width = 84.dp, height = 48.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    if (on) {
                        Icon(Lucide.Check, contentDescription = "Used", tint = Color.White, modifier = Modifier.size(22.dp))
                    } else {
                        Text("Add", style = MaterialTheme.typography.titleSmall)
                    }
                }
            }
        }
    }
}

@Composable
private fun Stepper(quantity: Int, onQuantity: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        StepperButton(Lucide.Minus, "Less", enabled = quantity > 0) { onQuantity(quantity - 1) }
        Text(
            quantity.toString(),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.width(40.dp),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        StepperButton(Lucide.Plus, "More", enabled = quantity < 999) { onQuantity(quantity + 1) }
    }
}

@Composable
private fun StepperButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(48.dp)
            .background(if (enabled) Palette.Fill else Palette.Paper, CircleShape)
            .clickable(enabled = enabled, onClick = onClick),
    ) {
        Icon(icon, contentDescription = label, tint = if (enabled) Palette.Text else Palette.LineStrong, modifier = Modifier.size(22.dp))
    }
}
