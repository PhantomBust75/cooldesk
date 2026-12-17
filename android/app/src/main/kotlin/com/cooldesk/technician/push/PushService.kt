package com.cooldesk.technician.push

import com.cooldesk.technician.CoolDeskApp
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** Receives job alerts from the office (new job, cancelled, changed) through Firebase. */
class PushService : FirebaseMessagingService() {
    private val container get() = (application as CoolDeskApp).container

    override fun onNewToken(token: String) {
        container.session.fcmToken = token
        if (container.session.signedIn.value) container.repository.kickSync()
    }

    override fun onMessageReceived(message: RemoteMessage) {
        if (!container.session.signedIn.value) return
        val title = message.notification?.title ?: "CoolDesk"
        val body = message.notification?.body.orEmpty()
        Notifier.showJobAlert(this, title, body, message.data["jobId"])
        container.repository.kickSync()
    }
}
