package com.cooldesk.technician

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.cooldesk.technician.push.Notifier
import com.cooldesk.technician.ui.AppRoot
import com.cooldesk.technician.ui.AppViewModel
import com.cooldesk.technician.ui.theme.CoolDeskTheme

// A FragmentActivity because the fingerprint sheet (BiometricPrompt) needs one.
class MainActivity : FragmentActivity() {
    private val viewModel: AppViewModel by viewModels {
        viewModelFactory { initializer { AppViewModel((application as CoolDeskApp).container) } }
    }

    // A job opened from a notification; consumed once the screen has navigated to it.
    private var openJobId by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        // The app is light only, so the bars always get dark icons whatever the phone's own theme is.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        if (savedInstanceState == null) openJobId = jobIdFrom(intent)
        setContent {
            CoolDeskTheme {
                AppRoot(viewModel, openJobId) { openJobId = null }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        jobIdFrom(intent)?.let { openJobId = it }
    }

    override fun onStart() {
        super.onStart()
        viewModel.onAppOpened(this)
    }

    private fun jobIdFrom(intent: Intent?): String? =
        intent?.getStringExtra(Notifier.EXTRA_JOB_ID)?.takeIf { it.isNotBlank() }
}
