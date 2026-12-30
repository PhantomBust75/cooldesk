package com.cooldesk.technician.location

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.cooldesk.technician.CoolDeskApp
import com.cooldesk.technician.MainActivity
import com.cooldesk.technician.R
import com.cooldesk.technician.push.Notifier
import com.cooldesk.technician.util.LocationHelper
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Records where the technician is every couple of minutes while the work day is on, even with the screen off.
 * From On the way until Arrived it also sends the position every few seconds to the office's live map.
 * Android requires a visible notification for this; it also tells the technician tracking is running.
 */
class TrackingService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val container get() = (application as CoolDeskApp).container
    private val client by lazy { LocationServices.getFusedLocationProviderClient(this) }
    private var watching: Job? = null

    @Volatile private var onTheWay = false

    @Volatile private var lastStoredAt = 0L

    private val callback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            scope.launch {
                val repository = container.repository
                val live = onTheWay
                result.lastLocation?.takeIf { live }?.let {
                    repository.sendLiveLocation(it.latitude, it.longitude, it.accuracy.toDouble().takeIf { a -> a >= 0 }, it.time)
                }
                // On the way, fixes come every few seconds; the history keeps its usual spacing.
                val historyMs = repository.currentConfig().locationIntervalSeconds.coerceIn(30, 900) * 1000L
                var stored = false
                result.locations.forEach {
                    if (!live || it.time - lastStoredAt >= historyMs) {
                        repository.addLocation(
                            it.latitude,
                            it.longitude,
                            it.accuracy.toDouble().takeIf { a -> a >= 0 },
                            it.time,
                        )
                        lastStoredAt = it.time
                        stored = true
                    }
                }
                if (stored) repository.syncNow(full = false)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        Notifier.createChannels(this)
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            buildNotification(),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!container.session.onShift.value || !LocationHelper.hasForegroundPermission(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (watching == null) {
            watching = scope.launch {
                container.repository.onTheWay.collect {
                    onTheWay = it
                    startUpdates()
                }
            }
        } else {
            scope.launch { startUpdates() }
        }
        return START_STICKY
    }

    @SuppressLint("MissingPermission")
    private suspend fun startUpdates() {
        val config = container.repository.currentConfig()
        val seconds =
            if (onTheWay) config.liveIntervalSeconds.coerceIn(3, 30) else config.locationIntervalSeconds.coerceIn(30, 900)
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, seconds * 1000L)
            .setMinUpdateIntervalMillis(seconds * 500L)
            .build()
        client.removeLocationUpdates(callback)
        client.requestLocationUpdates(request, callback, mainLooper)
    }

    override fun onDestroy() {
        client.removeLocationUpdates(callback)
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, Notifier.TRACKING_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notification)
            .setContentTitle("Your work day is on")
            .setContentText("CoolDesk is sharing your location with the office")
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    companion object {
        private const val NOTIFICATION_ID = 1001

        fun start(context: Context) {
            if (!LocationHelper.hasForegroundPermission(context)) return
            try {
                ContextCompat.startForegroundService(context, Intent(context, TrackingService::class.java))
            } catch (e: Exception) {
                // Android refuses to start it from the background without "Allow all the time"; the app retries when opened.
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, TrackingService::class.java))
        }
    }
}

/** Starts tracking again after the phone restarts or the app is updated, if the work day was still on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val container = (context.applicationContext as CoolDeskApp).container
        if (container.session.signedIn.value) {
            com.cooldesk.technician.work.SyncScheduler.schedulePeriodic(context)
            if (container.session.onShift.value) TrackingService.start(context)
        }
    }
}
