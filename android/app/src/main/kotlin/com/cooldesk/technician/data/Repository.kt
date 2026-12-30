package com.cooldesk.technician.data

import android.content.Context
import android.net.Uri
import com.cooldesk.technician.BuildConfig
import com.cooldesk.technician.data.api.Api
import com.cooldesk.technician.data.api.AppJson
import com.cooldesk.technician.data.api.BrandDto
import com.cooldesk.technician.data.api.CallFailure
import com.cooldesk.technician.data.api.CallResult
import com.cooldesk.technician.data.api.ConfigDto
import com.cooldesk.technician.data.api.DeviceRequest
import com.cooldesk.technician.data.api.HistoryItem
import com.cooldesk.technician.data.api.JobDetail
import com.cooldesk.technician.data.api.JobItem
import com.cooldesk.technician.data.api.LocationPointDto
import com.cooldesk.technician.data.api.LocationsRequest
import com.cooldesk.technician.data.api.LoginRequest
import com.cooldesk.technician.data.api.MyJobsDto
import com.cooldesk.technician.data.api.PaymentMethodDto
import com.cooldesk.technician.data.api.ServiceItemDto
import com.cooldesk.technician.data.api.ServiceItemLine
import com.cooldesk.technician.data.api.ShiftDto
import com.cooldesk.technician.data.api.ShiftInfo
import com.cooldesk.technician.data.api.StepRecord
import com.cooldesk.technician.data.api.StepRequest
import com.cooldesk.technician.data.api.UndoRequest
import com.cooldesk.technician.data.api.safeCall
import com.cooldesk.technician.data.local.AppDb
import com.cooldesk.technician.data.local.CacheEntity
import com.cooldesk.technician.data.local.LocationEntity
import com.cooldesk.technician.data.local.OutboxEntity
import com.cooldesk.technician.location.TrackingService
import com.cooldesk.technician.util.LocationHelper
import com.cooldesk.technician.util.Photos
import com.cooldesk.technician.work.SyncScheduler
import java.io.File
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody

enum class SyncOutcome { Done, Offline, SignedOut }

sealed interface SignInResult {
    data object Ok : SignInResult
    data object WrongLogin : SignInResult
    data object Offline : SignInResult
    data class Failed(val message: String) : SignInResult
}

/** The last button the technician tapped on a job, remembered so it can be taken back for a short while. */
@Serializable
data class TapRecord(val step: String, val at: Long, val outboxId: Long, val actionId: String)

/** Extra details that go with finishing a job or giving up on it. */
data class StepExtras(
    val recordedAtMs: Long? = null,
    val delayReasonId: String? = null,
    val paymentAmount: Double? = null,
    val paymentMethodId: String? = null,
    val paymentStatus: String? = null,
    val serviceItems: List<ServiceItemLine>? = null,
    val installedBrandId: String? = null,
    val installationCharge: Double? = null,
    val reasonId: String? = null,
    val note: String? = null,
    /** Giving up on arrival: the server only allows it after work started, so work start is sent first. */
    val startWorkFirst: Boolean = false,
)

class Repository(
    private val context: Context,
    private val db: AppDb,
    val session: SessionStore,
    private val scope: CoroutineScope,
    private val api: Api,
) {
    private val syncMutex = Mutex()

    // Steps join the outbox one at a time, in the order they were tapped, even while one waits for a location fix.
    private val stepQueueLock = Mutex()

    // Guards the undo record against a step being queued at the same moment it is taken back.
    private val tapLock = Mutex()

    // Taps taken back before they were queued; recordStep drops them instead of sending them.
    private val cancelledTaps = mutableSetOf<Long>()

    private val _syncing = MutableStateFlow(false)
    val syncing: StateFlow<Boolean> = _syncing.asStateFlow()

    /** False after a failed call that looked like missing signal; true again after any call goes through. */
    private val _online = MutableStateFlow(true)
    val online: StateFlow<Boolean> = _online.asStateFlow()

    /** The phone itself says the connection dropped; no need to wait for a request to fail to tell the technician. */
    fun markOffline() {
        _online.value = false
    }

    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages.asSharedFlow()

    // ---- what the screens watch

    val config: Flow<ConfigDto?> = observe("config")
    val shift: Flow<ShiftDto?> = observe("shift")
    val myJobs: Flow<MyJobsDto?> = observe("my_jobs")
    val history: Flow<List<HistoryItem>?> = observe("history")
    val paymentMethods: Flow<List<PaymentMethodDto>?> = observe("payment_methods")
    val brands: Flow<List<BrandDto>?> = observe("brands")
    val serviceItems: Flow<List<ServiceItemDto>?> = observe("service_items")
    val pendingCount: Flow<Int> = db.outbox().observePendingCount()
    val rejected: Flow<List<OutboxEntity>> = db.outbox().observeRejected()
    val locationBacklog: Flow<Int> = db.locations().observeCount()

    /** True from the On the way tap until Arrived: the phone then shares its position every few seconds. */
    val onTheWay: Flow<Boolean> =
        myJobs.map { it?.current?.nextSteps?.contains(StepRules.ARRIVED) == true }.distinctUntilChanged()

    fun job(id: String): Flow<JobDetail?> = observe("job:$id")
    fun tap(id: String): Flow<TapRecord?> = observe("tap:$id")
    fun pendingPhotos(jobId: String): Flow<Int> = db.outbox().observePendingPhotos(jobId)

    /** Whether the job has a photo, sent or still waiting to be sent. A job not saved on the phone counts
     * as yes, so the server decides. */
    suspend fun hasPhoto(jobId: String): Boolean {
        val detail = read<JobDetail>("job:$jobId") ?: return true
        return detail.photoCount > 0 || db.outbox().observePendingPhotos(jobId).first() > 0
    }

    suspend fun currentConfig(): ConfigDto = read<ConfigDto>("config") ?: ConfigDto()

    // ---- signing in and out

    suspend fun signIn(email: String, password: String): SignInResult {
        val result = safeCall {
            api.login(LoginRequest(email.trim(), password, session.deviceId, session.deviceLabel, BuildConfig.VERSION_NAME))
        }
        return when (result) {
            is CallResult.Success -> {
                val user = result.value.user
                session.signIn(result.value.accessToken, user.id, user.name, user.email)
                SyncScheduler.schedulePeriodic(context)
                scope.launch { syncNow() }
                SignInResult.Ok
            }
            is CallResult.Failure -> when (val f = result.failure) {
                CallFailure.SignedOut -> SignInResult.WrongLogin
                is CallFailure.Retry -> SignInResult.Offline
                is CallFailure.Rejected ->
                    if (f.code == 401 || f.code == 403) SignInResult.WrongLogin else SignInResult.Failed(f.message)
            }
        }
    }

    suspend fun signOut() {
        safeCall { api.logout() } // Best effort: with no signal the server session simply stays until it is replaced.
        wipeLocalData(notice = null)
    }

    /** The server ended this session (signed in on another phone, account switched off). */
    fun onSessionEnded() {
        if (!session.signedIn.value) return
        scope.launch { wipeLocalData(notice = "You were signed out. Please sign in again.") }
    }

    private suspend fun wipeLocalData(notice: String?) = withContext(Dispatchers.IO) {
        TrackingService.stop(context)
        SyncScheduler.cancelAll(context)
        runCatching { db.outbox().allFilePaths().forEach { File(it).delete() } }
        db.cache().clear()
        db.outbox().clear()
        db.locations().clear()
        session.clear(notice)
    }

    // ---- starting and ending the work day

    suspend fun startShift() {
        enqueue(OutboxEntity.KIND_SHIFT_START, jobId = "", clientId = newId(), payload = "")
        session.setOnShift(true)
        write("shift", ShiftDto(onShift = true, shift = ShiftInfo(id = "local", startedAt = Instant.now().toString())))
        TrackingService.start(context)
        kickSync()
    }

    suspend fun endShift() {
        enqueue(OutboxEntity.KIND_SHIFT_END, jobId = "", clientId = newId(), payload = "")
        session.setOnShift(false)
        write("shift", ShiftDto(onShift = false))
        TrackingService.stop(context)
        kickSync()
    }

    // ---- location points collected while working

    /** Sends one position straight to the office's live map. It is not kept or retried, since a late live
     * position is no use; the history point every couple of minutes still goes through [addLocation]. */
    suspend fun sendLiveLocation(latitude: Double, longitude: Double, accuracy: Double?, atMs: Long) {
        session.rememberLocation(latitude, longitude, accuracy, atMs)
        if (!session.signedIn.value) return
        safeCall { api.liveLocation(LocationPointDto(latitude, longitude, accuracy, Instant.ofEpochMilli(atMs).toString())) }
    }

    suspend fun addLocation(latitude: Double, longitude: Double, accuracy: Double?, atMs: Long) {
        db.locations().insert(LocationEntity(latitude = latitude, longitude = longitude, accuracy = accuracy, recordedAt = atMs))
        session.rememberLocation(latitude, longitude, accuracy, atMs)
    }

    // ---- job steps

    suspend fun recordStep(jobId: String, step: String, extras: StepExtras = StepExtras(), onApplied: () -> Unit = {}) {
        // The time of the tap is fixed now, and the screen moves on at once. Finding the phone's location can
        // take a few seconds and must never make the button feel dead, nor hide the undo.
        val at = extras.recordedAtMs ?: System.currentTimeMillis()
        applyLocalStep(jobId, step, at, extras)
        onApplied()
        tapLock.withLock {
            if (StepRules.canUndo(step)) write("tap:$jobId", TapRecord(step, at, 0L, "")) else db.cache().delete("tap:$jobId")
        }
        stepQueueLock.withLock { queueStep(jobId, step, at, extras) }
        kickSync()
    }

    private suspend fun queueStep(jobId: String, step: String, at: Long, extras: StepExtras) {
        val recordedAt = Instant.ofEpochMilli(at).toString()
        val place = LocationHelper.now(context, session)

        val steps = if (step == StepRules.CANNOT_COMPLETE && extras.startWorkFirst) {
            listOf(StepRules.WORK_STARTED, StepRules.CANNOT_COMPLETE)
        } else {
            listOf(step)
        }
        tapLock.withLock {
            if (cancelledTaps.remove(at)) return // Taken back while the location was being found.
            var lastOutboxId = 0L
            var lastActionId = ""
            for (name in steps) {
                val actionId = newId()
                val body = StepRequest(
                    clientActionId = actionId,
                    step = name,
                    recordedAt = recordedAt,
                    latitude = place?.latitude,
                    longitude = place?.longitude,
                    accuracyMeters = place?.accuracy,
                    delayReasonId = extras.delayReasonId.takeIf { name == StepRules.COMPLETED },
                    paymentAmount = extras.paymentAmount.takeIf { name == StepRules.COMPLETED },
                    paymentMethodId = extras.paymentMethodId.takeIf { name == StepRules.COMPLETED },
                    paymentStatus = extras.paymentStatus.takeIf { name == StepRules.COMPLETED },
                    serviceItems = extras.serviceItems?.takeIf { name == StepRules.COMPLETED && it.isNotEmpty() },
                    installedBrandId = extras.installedBrandId.takeIf { name == StepRules.COMPLETED },
                    installationCharge = extras.installationCharge.takeIf { name == StepRules.COMPLETED },
                    reasonId = extras.reasonId.takeIf { name == StepRules.CANNOT_COMPLETE },
                    note = extras.note?.takeIf { name == StepRules.CANNOT_COMPLETE && it.isNotBlank() },
                )
                lastOutboxId = enqueue(OutboxEntity.KIND_STEP, jobId, actionId, AppJson.encodeToString(body))
                lastActionId = actionId
            }
            // A newer tap on this job may already own the undo; only fill in our own record.
            if (StepRules.canUndo(step) && read<TapRecord>("tap:$jobId")?.at == at) {
                write("tap:$jobId", TapRecord(step, at, lastOutboxId, lastActionId))
            }
        }
    }

    /** Takes back the last tap if it is still inside the undo window. Returns false when it is too late. */
    suspend fun undoLast(jobId: String): Boolean {
        tapLock.withLock {
            val tap = read<TapRecord>("tap:$jobId") ?: return false
            val windowMs = currentConfig().undoWindowSeconds * 1000L
            if (System.currentTimeMillis() - tap.at > windowMs) return false

            val waiting = if (tap.outboxId == 0L) null else db.outbox().get(tap.outboxId)
            when {
                tap.outboxId == 0L -> cancelledTaps += tap.at // Not queued yet: recordStep will drop it.
                waiting != null && waiting.state == OutboxEntity.STATE_PENDING ->
                    db.outbox().delete(waiting.id) // The server never saw it, so there is nothing to undo there.
                else -> {
                    val actionId = newId()
                    enqueue(OutboxEntity.KIND_UNDO, jobId, actionId, AppJson.encodeToString(UndoRequest(tap.actionId)))
                }
            }
            applyLocalUndo(jobId, tap.step)
            db.cache().delete("tap:$jobId")
        }
        kickSync()
        return true
    }

    // ---- photos

    suspend fun addPhoto(jobId: String, cameraFile: File): Boolean = withContext(Dispatchers.IO) {
        val stored = Photos.compressForUpload(context, cameraFile) ?: return@withContext false
        enqueue(OutboxEntity.KIND_PHOTO, jobId, newId(), payload = Instant.now().toString(), filePath = stored.path)
        read<JobDetail>("job:$jobId")?.let { write("job:$jobId", it.copy(photoCount = it.photoCount + 1)) }
        kickSync()
        true
    }

    /** Queues photos picked from the gallery like camera photos; returns how many could be read. */
    suspend fun addGalleryPhotos(jobId: String, uris: List<Uri>): Int = withContext(Dispatchers.IO) {
        var added = 0
        for (uri in uris) {
            val stored = Photos.compressFromGallery(context, uri) ?: continue
            val takenAt = Photos.takenAt(context, uri) ?: Instant.now()
            enqueue(OutboxEntity.KIND_PHOTO, jobId, newId(), payload = takenAt.toString(), filePath = stored.path)
            added++
        }
        if (added > 0) {
            read<JobDetail>("job:$jobId")?.let { write("job:$jobId", it.copy(photoCount = it.photoCount + added)) }
            kickSync()
        }
        added
    }

    // ---- talking to the server

    /** Sends whatever is waiting, then (when [full]) refreshes jobs and lookups. Safe to call at any time. */
    suspend fun syncNow(full: Boolean = true): SyncOutcome = syncMutex.withLock {
        if (!session.signedIn.value) return SyncOutcome.SignedOut
        _syncing.value = true
        try {
            val sent = flushOutbox()
            if (sent != SyncOutcome.Done) return sent
            val located = flushLocations()
            if (located != SyncOutcome.Done) return located
            registerDevice()
            if (!full) return SyncOutcome.Done
            refresh()
        } finally {
            _syncing.value = false
        }
    }

    /** Fire and forget: try now, and let WorkManager retry when the phone is back online. */
    fun kickSync() {
        scope.launch {
            val outcome = syncNow()
            if (outcome == SyncOutcome.Offline) SyncScheduler.enqueue(context)
        }
    }

    suspend fun refreshHistory() {
        historyPage(status = null, query = "", offset = 0)
    }

    /**
     * One page of job history, or null when it could not be loaded. The first page with no filter is also
     * kept on the phone, so History opens without internet.
     */
    suspend fun historyPage(status: String?, query: String, offset: Int): List<HistoryItem>? =
        when (val r = safeCall { api.history(status = status, query = query.ifBlank { null }, offset = offset) }) {
            is CallResult.Success -> {
                markOnline()
                if (status == null && query.isBlank() && offset == 0) write("history", r.value)
                r.value
            }
            is CallResult.Failure -> {
                noteFailure(r.failure)
                null
            }
        }

    /** Loads one job from the server (for jobs not in the cache, like an old job opened from History). */
    suspend fun loadJob(id: String): Boolean =
        when (val r = safeCall { api.job(id) }) {
            is CallResult.Success -> {
                markOnline()
                write("job:$id", r.value)
                true
            }
            is CallResult.Failure -> {
                noteFailure(r.failure)
                false
            }
        }

    suspend fun dismissRejected() = db.outbox().clearRejected()

    // ---- private: sending

    private suspend fun flushOutbox(): SyncOutcome {
        while (true) {
            val item = db.outbox().next() ?: return SyncOutcome.Done
            when (val result = send(item)) {
                is CallResult.Success -> {
                    markOnline()
                    db.outbox().delete(item.id)
                    item.filePath?.let { File(it).delete() }
                }
                is CallResult.Failure -> when (val f = result.failure) {
                    is CallFailure.Retry -> {
                        _online.value = false
                        return SyncOutcome.Offline
                    }
                    CallFailure.SignedOut -> return SyncOutcome.SignedOut
                    is CallFailure.Rejected -> {
                        markOnline()
                        db.outbox().markRejected(item.id, friendlyReason(item, f))
                        item.filePath?.let { File(it).delete() }
                    }
                }
            }
        }
    }

    private suspend fun send(item: OutboxEntity): CallResult<Unit> =
        when (item.kind) {
            OutboxEntity.KIND_STEP -> {
                val body = AppJson.decodeFromString<StepRequest>(item.payload)
                safeCall { api.step(item.jobId, body); Unit }
            }
            OutboxEntity.KIND_UNDO -> {
                val body = AppJson.decodeFromString<UndoRequest>(item.payload)
                safeCall { api.undo(item.jobId, body); Unit }
            }
            OutboxEntity.KIND_PHOTO -> sendPhoto(item)
            OutboxEntity.KIND_SHIFT_START -> shiftCall { api.startShift() }
            OutboxEntity.KIND_SHIFT_END -> shiftCall { api.endShift() }
            else -> CallResult.Success(Unit)
        }

    private suspend fun shiftCall(call: suspend () -> ShiftDto): CallResult<Unit> =
        when (val r = safeCall { call() }) {
            is CallResult.Success -> {
                // Only trust the answer when nothing newer is waiting to be sent.
                if (db.outbox().pendingCount() <= 1) write("shift", r.value)
                CallResult.Success(Unit)
            }
            is CallResult.Failure -> CallResult.Failure(r.failure)
        }

    private suspend fun sendPhoto(item: OutboxEntity): CallResult<Unit> {
        val file = item.filePath?.let { File(it) }
        if (file == null || !file.exists()) return CallResult.Success(Unit) // Nothing left to send.
        val part = MultipartBody.Part.createFormData(
            "photo",
            file.name,
            file.asRequestBody("image/jpeg".toMediaType()),
        )
        val textType = "text/plain".toMediaType()
        return safeCall {
            api.photo(item.jobId, part, item.clientId.toRequestBody(textType), item.payload.toRequestBody(textType))
            Unit
        }
    }

    private fun friendlyReason(item: OutboxEntity, failure: CallFailure.Rejected): String =
        when {
            item.kind == OutboxEntity.KIND_PHOTO -> "A photo could not be sent."
            failure.code == 409 -> "The office changed this job, so your last update was not saved."
            failure.code == 404 -> "This job is no longer yours."
            else -> failure.message
        }

    private suspend fun flushLocations(): SyncOutcome {
        while (true) {
            val batch = db.locations().oldest(200)
            if (batch.isEmpty()) return SyncOutcome.Done
            val body = LocationsRequest(
                batch.map {
                    LocationPointDto(it.latitude, it.longitude, it.accuracy, Instant.ofEpochMilli(it.recordedAt).toString())
                },
            )
            when (val r = safeCall { api.locations(body) }) {
                is CallResult.Success -> {
                    markOnline()
                    db.locations().delete(batch.map { it.id })
                    session.lastLocationSentAt = System.currentTimeMillis()
                    if (!r.value.shiftOpen && session.onShift.value && db.outbox().pendingCount() == 0) {
                        endedByServer()
                    }
                }
                is CallResult.Failure -> when (r.failure) {
                    is CallFailure.Retry -> {
                        _online.value = false
                        return SyncOutcome.Offline
                    }
                    CallFailure.SignedOut -> return SyncOutcome.SignedOut
                    is CallFailure.Rejected -> db.locations().delete(batch.map { it.id }) // Unusable points: drop them.
                }
            }
        }
    }

    private suspend fun registerDevice() {
        val token = session.fcmToken ?: return
        if (token == session.registeredFcmToken) return
        val result = safeCall {
            api.device(DeviceRequest(session.deviceId, token, session.deviceLabel, BuildConfig.VERSION_NAME))
        }
        if (result is CallResult.Success) session.registeredFcmToken = token
    }

    // ---- private: refreshing

    private suspend fun refresh(): SyncOutcome {
        when (val r = safeCall { api.config() }) {
            is CallResult.Success -> {
                markOnline()
                write("config", r.value)
            }
            is CallResult.Failure -> return stop(r.failure)
        }

        when (val r = safeCall { api.shift() }) {
            is CallResult.Success -> if (db.outbox().pendingCount() == 0) {
                write("shift", r.value)
                if (!r.value.onShift && session.onShift.value) endedByServer()
                if (r.value.onShift && !session.onShift.value) session.setOnShift(true)
            }
            is CallResult.Failure -> return stop(r.failure)
        }

        val jobs = when (val r = safeCall { api.myJobs() }) {
            is CallResult.Success -> r.value
            is CallResult.Failure -> return stop(r.failure)
        }
        // A tap made while this answer was on its way is newer than the server's view: keep the phone's version.
        if (db.outbox().pendingCount() > 0) return SyncOutcome.Done
        write("my_jobs", jobs)

        val ids = listOfNotNull(jobs.current?.id) + jobs.queue.map { it.id } + jobs.upcoming.map { it.id }
        for (id in ids.take(MAX_CACHED_JOBS)) {
            when (val r = safeCall { api.job(id) }) {
                is CallResult.Success -> if (db.outbox().pendingCount() == 0) write("job:$id", r.value)
                is CallResult.Failure -> if (r.failure !is CallFailure.Rejected) return stop(r.failure)
            }
        }
        db.cache().jobKeys().filter { it.removePrefix("job:") !in ids }.forEach { db.cache().delete(it) }

        refreshLookupsIfStale()
        refreshHistory()
        session.lastSyncAt = System.currentTimeMillis()
        return SyncOutcome.Done
    }

    private suspend fun refreshLookupsIfStale() {
        suspend fun <T> load(key: String, call: suspend () -> T, save: suspend (T) -> Unit) {
            val age = System.currentTimeMillis() - (db.cache().get(key)?.updatedAt ?: 0L)
            if (age < LOOKUP_MAX_AGE_MS) return
            (safeCall { call() } as? CallResult.Success)?.let { save(it.value) }
        }
        load("payment_methods", { api.paymentMethods() }) { write("payment_methods", it) }
        load("brands", { api.brands() }) { write("brands", it) }
        load("service_items", { api.serviceItems() }) { write("service_items", it) }
    }

    private fun stop(failure: CallFailure): SyncOutcome =
        when (failure) {
            CallFailure.SignedOut -> SyncOutcome.SignedOut
            is CallFailure.Retry -> {
                _online.value = false
                SyncOutcome.Offline
            }
            is CallFailure.Rejected -> SyncOutcome.Done
        }

    private fun noteFailure(failure: CallFailure) {
        if (failure is CallFailure.Retry) _online.value = false
    }

    private fun markOnline() {
        _online.value = true
    }

    private fun endedByServer() {
        session.setOnShift(false)
        TrackingService.stop(context)
        _messages.tryEmit("Your work day was ended. Tap Start work when you begin again.")
    }

    // ---- private: local changes that make the screens move on before the server answers

    private suspend fun applyLocalStep(jobId: String, step: String, atMs: Long, extras: StepExtras) {
        val finished = step == StepRules.COMPLETED || step == StepRules.CANNOT_COMPLETE
        val atIso = Instant.ofEpochMilli(atMs).toString()
        val next = StepRules.nextAfter(step)

        read<MyJobsDto>("my_jobs")?.let { jobs ->
            val finishedJob = (listOfNotNull(jobs.current) + jobs.queue + jobs.upcoming).firstOrNull { it.id == jobId }
            if (finished) {
                write("my_jobs", promoteNext(jobs, jobId))
                if (step == StepRules.COMPLETED && finishedJob != null) {
                    val item = HistoryItem(
                        id = jobId,
                        type = finishedJob.type,
                        status = if (finishedJob.type == "installation") "completed" else "resolved",
                        customerName = finishedJob.customerName,
                        address = finishedJob.address,
                        brandName = finishedJob.brandName,
                        completedAt = atIso,
                    )
                    write("history", listOf(item) + (read<List<HistoryItem>>("history") ?: emptyList()).filter { it.id != jobId })
                }
            } else {
                write(
                    "my_jobs",
                    jobs.copy(
                        current = jobs.current?.takeIf { it.id == jobId }?.let {
                            it.copy(
                                nextSteps = next,
                                status = statusAfter(step, it.status),
                                workStartedAt = if (step == StepRules.WORK_STARTED) atIso else it.workStartedAt,
                            )
                        } ?: jobs.current,
                    ),
                )
            }
        }

        read<JobDetail>("job:$jobId")?.let { detail ->
            write(
                "job:$jobId",
                detail.copy(
                    nextSteps = if (finished) emptyList() else next,
                    status = if (finished) detail.status else statusAfter(step, detail.status),
                    steps = detail.steps + StepRecord(step = step, recordedAt = atIso),
                ),
            )
        }
    }

    private suspend fun applyLocalUndo(jobId: String, undoneStep: String) {
        val next = StepRules.nextAfterUndo(undoneStep)
        read<MyJobsDto>("my_jobs")?.let { jobs ->
            write(
                "my_jobs",
                jobs.copy(
                    current = jobs.current?.takeIf { it.id == jobId }?.let {
                        it.copy(
                            nextSteps = next,
                            status = statusBeforeUndo(undoneStep, it.status),
                            workStartedAt = if (undoneStep == StepRules.WORK_STARTED) null else it.workStartedAt,
                        )
                    } ?: jobs.current,
                ),
            )
        }
        read<JobDetail>("job:$jobId")?.let { detail ->
            val remaining = detail.steps.toMutableList()
            val index = remaining.indexOfLast { it.step == undoneStep }
            if (index >= 0) remaining.removeAt(index)
            write("job:$jobId", detail.copy(nextSteps = next, status = statusBeforeUndo(undoneStep, detail.status), steps = remaining))
        }
    }

    private fun statusAfter(step: String, current: String): String =
        when (step) {
            StepRules.ON_THE_WAY -> "in_transit"
            StepRules.WORK_STARTED -> "in_process"
            else -> current
        }

    private fun statusBeforeUndo(step: String, current: String): String =
        when (step) {
            StepRules.ON_THE_WAY -> "assigned"
            StepRules.WORK_STARTED -> "in_transit"
            else -> current
        }

    /** Removes a finished job and makes the next waiting job the current one. */
    private fun promoteNext(jobs: MyJobsDto, finishedId: String): MyJobsDto {
        val queue = jobs.queue.filter { it.id != finishedId }
        val upcoming = jobs.upcoming.filter { it.id != finishedId }
        val current = if (jobs.current?.id == finishedId) null else jobs.current
        if (current != null) return jobs.copy(queue = queue, upcoming = upcoming)
        val promoted: JobItem? = queue.firstOrNull()
        return MyJobsDto(
            current = promoted?.copy(isQueued = false, nextSteps = listOf(StepRules.ON_THE_WAY)),
            queue = queue.drop(1),
            upcoming = upcoming,
        )
    }

    // ---- private: storage helpers

    private suspend fun enqueue(kind: String, jobId: String, clientId: String, payload: String, filePath: String? = null): Long =
        db.outbox().insert(
            OutboxEntity(
                kind = kind,
                jobId = jobId,
                clientId = clientId,
                payload = payload,
                filePath = filePath,
                createdAt = System.currentTimeMillis(),
            ),
        )

    private fun newId(): String = UUID.randomUUID().toString()

    private suspend inline fun <reified T> write(key: String, value: T) {
        db.cache().put(CacheEntity(key, AppJson.encodeToString(value), System.currentTimeMillis()))
    }

    private suspend inline fun <reified T> read(key: String): T? =
        db.cache().get(key)?.json?.let { runCatching { AppJson.decodeFromString<T>(it) }.getOrNull() }

    private inline fun <reified T> observe(key: String): Flow<T?> =
        db.cache().observe(key)
            .map { entry -> entry?.json?.let { runCatching { AppJson.decodeFromString<T>(it) }.getOrNull() } }
            .distinctUntilChanged()

    private companion object {
        const val MAX_CACHED_JOBS = 12
        const val LOOKUP_MAX_AGE_MS = 6 * 60 * 60 * 1000L
    }
}
