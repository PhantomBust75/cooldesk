package com.cooldesk.technician.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.theme.Palette
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.Lucide

/** Shown instead of the app when this version is too old to work with the server. There is no way past it but to update. */
@Composable
fun UpdateScreen(vm: AppViewModel) {
    val context = LocalContext.current
    val version by vm.version.collectAsStateWithLifecycle()
    val update by vm.update.collectAsStateWithLifecycle()

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
        modifier = Modifier
            .fillMaxSize()
            .background(Palette.Paper)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 28.dp),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(72.dp).background(Palette.Ink, RoundedCornerShape(20.dp)),
        ) {
            Icon(Lucide.Download, contentDescription = null, tint = Color.White, modifier = Modifier.size(34.dp))
        }
        Spacer(Modifier.height(24.dp))
        Text("Please update the app", style = MaterialTheme.typography.displaySmall, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(
            "This version is too old. Update to carry on working.",
            style = MaterialTheme.typography.bodyLarge,
            color = Palette.TextSoft,
            textAlign = TextAlign.Center,
        )
        val notes = version?.latest?.notes
        if (!notes.isNullOrBlank()) {
            Spacer(Modifier.height(12.dp))
            Text(notes, style = MaterialTheme.typography.bodyMedium, color = Palette.TextMuted, textAlign = TextAlign.Center)
        }
        Spacer(Modifier.height(28.dp))
        UpdateButton(update) { vm.startUpdate(context) }
    }
}
