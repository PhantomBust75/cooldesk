package com.cooldesk.technician

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import com.cooldesk.technician.data.FingerprintLogin
import com.cooldesk.technician.data.Repository
import com.cooldesk.technician.data.SessionStore
import com.cooldesk.technician.data.api.Api
import com.cooldesk.technician.data.api.buildApi
import com.cooldesk.technician.data.local.AppDb
import com.cooldesk.technician.push.Notifier
import com.cooldesk.technician.update.Updater
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** Builds the app's long-lived parts once. Hand-wired on purpose: the app is small enough not to need a DI library. */
class AppContainer(context: Context) {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val session = SessionStore(context)
    val fingerprint = FingerprintLogin(context)
    private val db = AppDb.create(context)
    val api: Api by lazy { buildApi(tokenProvider = { session.token }, onUnauthorized = { repository.onSessionEnded() }) }
    val repository: Repository by lazy { Repository(context, db, session, appScope, api) }
    val updater: Updater by lazy { Updater(context, api) }
}

class CoolDeskApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        Notifier.createChannels(this)
        watchConnection()
    }

    /** Sends whatever is waiting the moment signal comes back. */
    private fun watchConnection() {
        val manager = getSystemService(ConnectivityManager::class.java)
        manager.registerDefaultNetworkCallback(
            object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    if (container.session.signedIn.value) container.repository.kickSync()
                }

                override fun onLost(network: Network) {
                    container.repository.markOffline()
                }
            },
        )
    }
}
