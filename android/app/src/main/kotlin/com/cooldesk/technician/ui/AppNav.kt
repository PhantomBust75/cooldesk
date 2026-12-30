package com.cooldesk.technician.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.cooldesk.technician.ui.screens.CannotCompleteScreen
import com.cooldesk.technician.ui.screens.CompleteScreen
import com.cooldesk.technician.ui.screens.HistoryScreen
import com.cooldesk.technician.ui.screens.HomeScreen
import com.cooldesk.technician.ui.screens.JobDetailScreen
import com.cooldesk.technician.ui.screens.LoginScreen
import com.cooldesk.technician.ui.screens.MeScreen
import com.cooldesk.technician.ui.screens.SetupScreen
import com.cooldesk.technician.ui.screens.UpdateScreen
import com.cooldesk.technician.ui.screens.openAppSettings
import com.cooldesk.technician.ui.theme.Palette
import com.composables.icons.lucide.History
import com.composables.icons.lucide.House
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.User
import kotlinx.coroutines.launch

private const val TODAY = "today"
private const val HISTORY = "history"
private const val ME = "me"
private const val JOB = "job/{id}"
private const val COMPLETE = "complete/{id}/{at}"
private const val CANNOT = "cannot/{id}/{fromArrived}"

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab(TODAY, "Today", Lucide.House),
    Tab(HISTORY, "History", Lucide.History),
    Tab(ME, "Me", Lucide.User),
)

/** Decides which whole-screen state the app is in: signed out, must update, setting up, or working. */
@Composable
fun AppRoot(vm: AppViewModel, openJobId: String?, onJobHandled: () -> Unit) {
    val signedIn by vm.signedIn.collectAsStateWithLifecycle()
    val notice by vm.signOutNotice.collectAsStateWithLifecycle()
    val version by vm.version.collectAsStateWithLifecycle()
    val perms by rememberPermissionStatus()
    var setupDone by remember { mutableStateOf(vm.session.setupDone) }
    val snackbar = remember { SnackbarHostState() }

    LaunchedEffect(Unit) { vm.messages.collect { snackbar.showSnackbar(it) } }

    Box(Modifier.fillMaxSize().background(Palette.Paper)) {
        when {
            !signedIn -> LoginScreen(
                notice = notice,
                signIn = vm::signIn,
                fingerprint = vm.fingerprint,
                signInWithFingerprint = vm::signInWithFingerprint,
            )
            version?.updateRequired == true -> UpdateScreen(vm)
            !perms.location || (!setupDone && !(perms.always && perms.notifications && perms.battery)) -> SetupScreen(
                status = perms,
                onContinue = {
                    vm.session.setupDone = true
                    setupDone = true
                },
            )
            else -> Working(vm, perms, snackbar, openJobId, onJobHandled)
        }
        SnackbarHost(
            hostState = snackbar,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 88.dp),
        ) { data ->
            // The theme's text styles carry their own dark colour, so the message colour is set on the text itself.
            Snackbar(modifier = Modifier.padding(12.dp), containerColor = Palette.Ink) {
                Text(data.visuals.message, style = MaterialTheme.typography.bodyLarge, color = Color.White)
            }
        }
    }
}

@Composable
private fun Working(
    vm: AppViewModel,
    perms: PermissionStatus,
    snackbar: SnackbarHostState,
    openJobId: String?,
    onJobHandled: () -> Unit,
) {
    val nav = rememberNavController()
    val route = nav.currentBackStackEntryAsState().value?.destination?.route
    val showTabs = route == TODAY || route == HISTORY || route == ME
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()

    // The server refuses to finish a job that has no photo, so say so before the payment screen,
    // and from Today open the job, where the photo buttons are.
    fun finish(id: String, at: Long, onJobScreen: Boolean) {
        scope.launch {
            if (vm.hasPhoto(id)) {
                nav.navigate("complete/$id/$at")
            } else {
                vm.say("Add at least one photo before finishing this job.")
                if (!onJobScreen) nav.navigate("job/$id")
            }
        }
    }

    LaunchedEffect(openJobId) {
        if (openJobId != null) {
            nav.navigate("job/$openJobId") { launchSingleTop = true }
            onJobHandled()
        }
    }

    Scaffold(
        containerColor = Palette.Paper,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = { if (showTabs) TabBar(nav, route) },
    ) { padding ->
        NavHost(nav, startDestination = TODAY, modifier = Modifier.fillMaxSize()) {
            composable(TODAY) {
                Box(Modifier.statusBarsPadding()) {
                    HomeScreen(
                        vm = vm,
                        perms = perms,
                        contentPadding = padding,
                        onOpenJob = { nav.navigate("job/$it") },
                        onFinish = { id, at -> finish(id, at, onJobScreen = false) },
                        onCannot = { id, fromArrived -> nav.navigate("cannot/$id/$fromArrived") },
                        onFixPermissions = { openAppSettings(context) },
                    )
                }
            }
            composable(HISTORY) { HistoryScreen(vm, padding) { nav.navigate("job/$it") } }
            composable(ME) { MeScreen(vm, perms, padding) }
            composable(JOB, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                JobDetailScreen(
                    vm = vm,
                    jobId = id,
                    onBack = { nav.popBackStack() },
                    onFinish = { at -> finish(id, at, onJobScreen = true) },
                    onCannot = { fromArrived -> nav.navigate("cannot/$id/$fromArrived") },
                )
            }
            composable(
                COMPLETE,
                arguments = listOf(
                    navArgument("id") { type = NavType.StringType },
                    navArgument("at") { type = NavType.LongType },
                ),
            ) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                val at = entry.arguments?.getLong("at") ?: System.currentTimeMillis()
                CompleteScreen(vm, id, at, onBack = { nav.popBackStack() }, onDone = { backToToday(nav) })
            }
            composable(
                CANNOT,
                arguments = listOf(
                    navArgument("id") { type = NavType.StringType },
                    navArgument("fromArrived") { type = NavType.BoolType },
                ),
            ) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                val fromArrived = entry.arguments?.getBoolean("fromArrived") ?: false
                CannotCompleteScreen(vm, id, fromArrived, onBack = { nav.popBackStack() }, onDone = { backToToday(nav) })
            }
        }
    }
}

private fun backToToday(nav: NavHostController) {
    nav.popBackStack(TODAY, inclusive = false)
}

@Composable
private fun TabBar(nav: NavHostController, current: String?) {
    NavigationBar(containerColor = androidx.compose.ui.graphics.Color.White, tonalElevation = 0.dp) {
        tabs.forEach { tab ->
            NavigationBarItem(
                selected = current == tab.route,
                onClick = {
                    if (current != tab.route) {
                        nav.navigate(tab.route) {
                            popUpTo(TODAY) { inclusive = false }
                            launchSingleTop = true
                        }
                    }
                },
                icon = { Icon(tab.icon, contentDescription = null) },
                label = { Text(tab.label) },
                colors = NavigationBarItemDefaults.colors(
                    selectedIconColor = androidx.compose.ui.graphics.Color.White,
                    selectedTextColor = Palette.Ink,
                    indicatorColor = Palette.Ink,
                    unselectedIconColor = Palette.TextMuted,
                    unselectedTextColor = Palette.TextMuted,
                ),
            )
        }
    }
}
