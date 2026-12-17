package com.cooldesk.technician.ui

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.cooldesk.technician.AppContainer
import com.cooldesk.technician.data.SignInResult
import com.cooldesk.technician.data.StepExtras
import com.cooldesk.technician.data.api.VersionDto
import com.cooldesk.technician.push.PushTokens
import com.cooldesk.technician.update.InstallResult
import java.io.File
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

sealed interface UpdateUi {
    data object Idle : UpdateUi
    data class Downloading(val percent: Int) : UpdateUi
    data object Failed : UpdateUi
    data object NeedsPermission : UpdateUi
}

class AppViewModel(private val container: AppContainer) : ViewModel() {
    private val repo = container.repository
    val session = container.session

    private fun <T> Flow<T>.state(initial: T): StateFlow<T> =
        stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), initial)

    val signedIn = session.signedIn
    val onShift = session.onShift
    val signOutNotice = session.notice
    val jobs = repo.myJobs.state(null)
    val shift = repo.shift.state(null)
    val history = repo.history.state(null)
    val config = repo.config.state(null)
    val paymentMethods = repo.paymentMethods.state(null)
    val brands = repo.brands.state(null)
    val serviceItems = repo.serviceItems.state(null)
    val pendingCount = repo.pendingCount.state(0)
    val rejected = repo.rejected.state(emptyList())
    val backlog = repo.locationBacklog.state(0)
    val online = repo.online
    val syncing = repo.syncing

    private val localMessages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: Flow<String> = merge(repo.messages, localMessages)

    val version = MutableStateFlow<VersionDto?>(null)
    private val _update = MutableStateFlow<UpdateUi>(UpdateUi.Idle)
    val update: StateFlow<UpdateUi> = _update.asStateFlow()

    fun job(id: String) = repo.job(id)
    fun tap(id: String) = repo.tap(id)
    fun pendingPhotos(id: String) = repo.pendingPhotos(id)

    suspend fun signIn(email: String, password: String): SignInResult = repo.signIn(email, password)

    fun signOut() {
        container.appScope.launch { repo.signOut() }
    }

    fun refresh() {
        container.appScope.launch { repo.syncNow() }
    }

    suspend fun historyPage(status: String?, query: String, offset: Int) = repo.historyPage(status, query, offset)

    fun loadJob(id: String) {
        viewModelScope.launch { repo.loadJob(id) }
    }

    fun startShift() {
        container.appScope.launch { repo.startShift() }
    }

    fun endShift() {
        container.appScope.launch { repo.endShift() }
    }

    fun step(jobId: String, step: String, extras: StepExtras = StepExtras(), then: () -> Unit = {}) {
        container.appScope.launch {
            repo.recordStep(jobId, step, extras, onApplied = { viewModelScope.launch { then() } })
        }
    }

    fun undo(jobId: String) {
        container.appScope.launch {
            if (!repo.undoLast(jobId)) localMessages.emit("It is too late to undo this.")
        }
    }

    fun addPhoto(jobId: String, file: File) {
        container.appScope.launch {
            if (!repo.addPhoto(jobId, file)) localMessages.emit("The photo could not be saved. Please try again.")
        }
    }

    fun dismissRejected() {
        container.appScope.launch { repo.dismissRejected() }
    }

    fun say(message: String) {
        localMessages.tryEmit(message)
    }

    // ---- app updates

    fun checkForUpdate() {
        viewModelScope.launch { container.updater.check()?.let { version.value = it } }
    }

    fun startUpdate(context: Context) {
        val release = version.value?.latest ?: return
        if (_update.value is UpdateUi.Downloading) return
        viewModelScope.launch {
            _update.value = UpdateUi.Downloading(0)
            val apk = container.updater.download(release.apkUrl) { _update.value = UpdateUi.Downloading(it) }
            _update.value = when {
                apk == null -> UpdateUi.Failed
                container.updater.install(apk) == InstallResult.NeedsPermission -> UpdateUi.NeedsPermission
                else -> UpdateUi.Idle
            }
        }
    }

    /** Called when the app comes to the front: pick up anything new and make sure tracking and push are healthy. */
    fun onAppOpened(context: Context) {
        if (!session.signedIn.value) return
        PushTokens.refresh(context, session) { repo.kickSync() }
        refresh()
        checkForUpdate()
        com.cooldesk.technician.work.SyncScheduler.schedulePeriodic(context)
        if (session.onShift.value) com.cooldesk.technician.location.TrackingService.start(context)
    }
}
