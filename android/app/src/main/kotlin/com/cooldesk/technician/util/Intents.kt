package com.cooldesk.technician.util

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

/** Opens the dialer with the number filled in; the technician presses call. */
fun callPhone(context: Context, phone: String): Boolean =
    tryStart(context, Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(phone))))

/** Opens turn-by-turn directions: to the pin when the office set one, otherwise to the address text. */
fun navigateTo(context: Context, latitude: Double?, longitude: Double?, address: String): Boolean {
    val query = if (latitude != null && longitude != null) "$latitude,$longitude" else Uri.encode(address)
    val geo = Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=$query"))
    if (tryStart(context, geo)) return true
    val web = Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/maps/search/?api=1&query=$query"))
    return tryStart(context, web)
}

private fun tryStart(context: Context, intent: Intent): Boolean =
    try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (e: ActivityNotFoundException) {
        false
    }
