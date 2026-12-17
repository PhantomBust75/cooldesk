package com.cooldesk.technician.util

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.cooldesk.technician.data.KnownLocation
import com.cooldesk.technician.data.SessionStore
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

object LocationHelper {
    fun hasForegroundPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** "Allow all the time": needed so tracking survives the screen being off and the app being closed. */
    fun hasBackgroundPermission(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    /**
     * Where the phone is right now, for stamping a button tap. Uses a fix from the last few seconds when there is one,
     * otherwise asks for a fresh one for up to 5 seconds, then falls back to the last known place.
     */
    @SuppressLint("MissingPermission")
    suspend fun now(context: Context, session: SessionStore): KnownLocation? {
        session.recentLocation(maxAgeMs = 15_000)?.let { return it }
        if (!hasForegroundPermission(context)) return null

        val client = LocationServices.getFusedLocationProviderClient(context)
        val fresh = withTimeoutOrNull(5_000) {
            suspendCancellableCoroutine<KnownLocation?> { cont ->
                val cancel = CancellationTokenSource()
                cont.invokeOnCancellation { cancel.cancel() }
                client.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cancel.token)
                    .addOnSuccessListener { loc ->
                        cont.resume(
                            loc?.let {
                                KnownLocation(
                                    it.latitude,
                                    it.longitude,
                                    it.accuracy.toDouble().takeIf { a -> a >= 0 },
                                    System.currentTimeMillis(),
                                )
                            },
                        )
                    }
                    .addOnFailureListener { cont.resume(null) }
            }
        }
        if (fresh != null) {
            session.rememberLocation(fresh.latitude, fresh.longitude, fresh.accuracy, fresh.at)
            return fresh
        }
        return session.recentLocation(maxAgeMs = 30 * 60_000)
    }
}
