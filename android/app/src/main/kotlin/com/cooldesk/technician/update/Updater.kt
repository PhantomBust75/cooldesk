package com.cooldesk.technician.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import com.cooldesk.technician.BuildConfig
import com.cooldesk.technician.data.api.Api
import com.cooldesk.technician.data.api.CallResult
import com.cooldesk.technician.data.api.VersionDto
import com.cooldesk.technician.data.api.safeCall
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request

/** Checks for a newer app version and installs it (APP-40, APP-41). The APK is downloaded from the link the server gives. */
class Updater(private val context: Context, private val api: Api) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    /** The server's answer for this version, or null when there is no signal. */
    suspend fun check(): VersionDto? =
        (safeCall { api.version(BuildConfig.VERSION_CODE) } as? CallResult.Success)?.value

    /** Downloads the APK into the app cache, reporting percent done. Returns null when it fails. */
    suspend fun download(url: String, onProgress: (Int) -> Unit): File? = withContext(Dispatchers.IO) {
        if (!url.startsWith("https://") && !(BuildConfig.DEBUG && url.startsWith("http://"))) return@withContext null
        val target = File(File(context.cacheDir, "updates").apply { mkdirs() }, "cooldesk.apk")
        try {
            client.newCall(Request.Builder().url(url).build()).execute().use { response ->
                val body = response.body
                if (!response.isSuccessful) return@withContext null
                val total = body.contentLength()
                var done = 0L
                target.outputStream().use { out ->
                    body.byteStream().use { input ->
                        val buffer = ByteArray(32 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            out.write(buffer, 0, read)
                            done += read
                            if (total > 0) onProgress((done * 100 / total).toInt())
                        }
                    }
                }
            }
            target
        } catch (e: IOException) {
            target.delete()
            null
        }
    }

    /** Opens Android's installer. When this app is not yet allowed to install apps, opens that setting first. */
    fun install(apk: File): InstallResult {
        if (!context.packageManager.canRequestPackageInstalls()) {
            context.startActivity(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            return InstallResult.NeedsPermission
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", apk)
        context.startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        return InstallResult.Started
    }
}

enum class InstallResult { Started, NeedsPermission }
