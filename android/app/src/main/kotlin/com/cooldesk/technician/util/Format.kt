package com.cooldesk.technician.util

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlin.math.sqrt

private val timeFormat = DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH)
private val dayFormat = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)

fun parseInstant(value: String?): Instant? = value?.let { runCatching { Instant.parse(it) }.getOrNull() }

fun formatTime(instant: Instant, zone: ZoneId = ZoneId.systemDefault()): String =
    timeFormat.format(instant.atZone(zone))

/** "Today", "Tomorrow", "Yesterday", otherwise "Mon 21 Dec". */
fun formatDay(instant: Instant, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String {
    val day = instant.atZone(zone).toLocalDate()
    val today = LocalDate.ofInstant(now, zone)
    return when (day) {
        today -> "Today"
        today.plusDays(1) -> "Tomorrow"
        today.minusDays(1) -> "Yesterday"
        else -> dayFormat.format(day)
    }
}

fun formatMinutes(minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    return when {
        hours == 0 -> "$rest min"
        rest == 0 -> "$hours h"
        else -> "$hours h $rest min"
    }
}

fun formatMoney(amount: Long): String = "Rs " + "%,d".format(Locale.ENGLISH, amount)

/** Keeps the street and the area; the full address is on the job screen. */
fun shortAddress(address: String): String =
    address.split(",").map { it.trim() }.filter { it.isNotEmpty() }.take(2).joinToString(", ").ifEmpty { address }

fun relativeAgo(epochMs: Long, now: Long = System.currentTimeMillis()): String {
    if (epochMs <= 0) return "never"
    val minutes = (now - epochMs) / 60_000
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "$minutes min ago"
        minutes < 24 * 60 -> "${minutes / 60} h ago"
        else -> "${minutes / (24 * 60)} days ago"
    }
}

/** 102 seconds becomes "1:42". */
fun countdown(seconds: Long): String {
    val s = seconds.coerceAtLeast(0)
    return "%d:%02d".format(Locale.ENGLISH, s / 60, s % 60)
}

fun formatDistance(meters: Int): String =
    if (meters >= 1000) "%.1f km".format(Locale.ENGLISH, meters / 1000.0) else "$meters m"

private const val EARTH_RADIUS_M = 6_371_000.0

fun haversineMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Int {
    fun rad(d: Double) = Math.toRadians(d)
    val dLat = rad(lat2 - lat1)
    val dLng = rad(lng2 - lng1)
    val h = sin(dLat / 2).pow(2) + cos(rad(lat1)) * cos(rad(lat2)) * sin(dLng / 2).pow(2)
    return (2 * EARTH_RADIUS_M * asin(minOf(1.0, sqrt(h)))).roundToLong().toInt()
}
