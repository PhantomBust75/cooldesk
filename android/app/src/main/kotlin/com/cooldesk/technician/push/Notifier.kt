package com.cooldesk.technician.push

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.cooldesk.technician.MainActivity
import com.cooldesk.technician.R
import com.cooldesk.technician.data.SessionStore
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging

object Notifier {
    const val JOBS_CHANNEL = "jobs"
    const val TRACKING_CHANNEL = "tracking"
    const val EXTRA_JOB_ID = "jobId"

    fun createChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(JOBS_CHANNEL, context.getString(R.string.channel_jobs), NotificationManager.IMPORTANCE_HIGH)
                .apply { enableVibration(true) },
        )
        manager.createNotificationChannel(
            NotificationChannel(TRACKING_CHANNEL, context.getString(R.string.channel_tracking), NotificationManager.IMPORTANCE_LOW),
        )
    }

    /** Shown when a job alert arrives while the app is open (Android shows it itself otherwise). */
    @SuppressLint("MissingPermission")
    fun showJobAlert(context: Context, title: String, body: String, jobId: String?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val open = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .apply { jobId?.takeIf { it.isNotEmpty() }?.let { putExtra(EXTRA_JOB_ID, it) } }
        val pending = PendingIntent.getActivity(
            context,
            (jobId ?: title).hashCode(),
            open,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, JOBS_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(pending)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        NotificationManagerCompat.from(context).notify(jobId ?: title, 0, notification)
    }
}

/** Push needs the Firebase config file; without it the app runs fine and simply has no token. */
object PushTokens {
    fun isAvailable(context: Context): Boolean = FirebaseApp.getApps(context).isNotEmpty()

    /** Asks Firebase for this phone's token and remembers it; the next sync registers it with the server. */
    fun refresh(context: Context, session: SessionStore, onChanged: () -> Unit) {
        if (!isAvailable(context)) return
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            if (token != session.fcmToken) {
                session.fcmToken = token
                onChanged()
            } else if (token != session.registeredFcmToken) {
                onChanged()
            }
        }
    }
}
