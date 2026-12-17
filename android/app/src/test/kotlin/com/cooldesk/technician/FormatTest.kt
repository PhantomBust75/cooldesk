package com.cooldesk.technician

import com.cooldesk.technician.util.countdown
import com.cooldesk.technician.util.formatDay
import com.cooldesk.technician.util.formatDistance
import com.cooldesk.technician.util.formatMinutes
import com.cooldesk.technician.util.formatMoney
import com.cooldesk.technician.util.formatTime
import com.cooldesk.technician.util.haversineMeters
import com.cooldesk.technician.util.parseInstant
import com.cooldesk.technician.util.relativeAgo
import com.cooldesk.technician.util.shortAddress
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FormatTest {
    private val lahore = ZoneId.of("Asia/Karachi")
    private val noon = Instant.parse("2026-12-17T07:00:00Z") // 12:00 in Pakistan

    @Test
    fun `times are shown in the technician's own clock`() {
        assertEquals("12:00 PM", formatTime(noon, lahore))
        assertEquals("1:05 AM", formatTime(Instant.parse("2026-12-16T20:05:00Z"), lahore))
    }

    @Test
    fun `days read as today and tomorrow`() {
        assertEquals("Today", formatDay(noon, noon, lahore))
        assertEquals("Tomorrow", formatDay(Instant.parse("2026-12-18T07:00:00Z"), noon, lahore))
        assertEquals("Yesterday", formatDay(Instant.parse("2026-12-16T07:00:00Z"), noon, lahore))
        assertEquals("Mon 21 Dec", formatDay(Instant.parse("2026-12-21T07:00:00Z"), noon, lahore))
    }

    @Test
    fun `a day changes at midnight where the technician is, not in UTC`() {
        // 23:30 Pakistan time on the 17th is still the 17th there, though 18:30 UTC.
        val lateEvening = Instant.parse("2026-12-17T18:30:00Z")
        assertEquals("Today", formatDay(lateEvening, noon, lahore))
        // 00:30 on the 18th in Pakistan is 19:30 UTC on the 17th.
        assertEquals("Tomorrow", formatDay(Instant.parse("2026-12-17T19:30:00Z"), noon, lahore))
    }

    @Test
    fun `durations are short`() {
        assertEquals("45 min", formatMinutes(45))
        assertEquals("2 h", formatMinutes(120))
        assertEquals("1 h 30 min", formatMinutes(90))
    }

    @Test
    fun `money has a thousands separator and no decimals`() {
        assertEquals("Rs 0", formatMoney(0))
        assertEquals("Rs 1,200", formatMoney(1200))
        assertEquals("Rs 1,234,567", formatMoney(1_234_567))
    }

    @Test
    fun `an address keeps the street and the area`() {
        assertEquals("House 24, Street 5", shortAddress("House 24, Street 5, Gulberg III, Lahore"))
        assertEquals("Lahore", shortAddress("Lahore"))
        assertEquals("  ", shortAddress("  "))
    }

    @Test
    fun `the undo countdown is minutes and seconds`() {
        assertEquals("1:42", countdown(102))
        assertEquals("0:05", countdown(5))
        assertEquals("0:00", countdown(-3))
    }

    @Test
    fun `how long ago reads naturally`() {
        val now = 10_000_000_000L
        assertEquals("never", relativeAgo(0, now))
        assertEquals("just now", relativeAgo(now - 30_000, now))
        assertEquals("5 min ago", relativeAgo(now - 5 * 60_000, now))
        assertEquals("3 h ago", relativeAgo(now - 3 * 3_600_000L, now))
        assertEquals("2 days ago", relativeAgo(now - 2 * 86_400_000L, now))
    }

    @Test
    fun `distances switch to kilometres`() {
        assertEquals("450 m", formatDistance(450))
        assertEquals("1.5 km", formatDistance(1500))
    }

    @Test
    fun `distance between two points on a map`() {
        assertEquals(0, haversineMeters(31.5204, 74.3587, 31.5204, 74.3587))
        // One degree of latitude is about 111 km.
        val oneDegree = haversineMeters(31.0, 74.0, 32.0, 74.0)
        assertTrue("was $oneDegree", oneDegree in 110_500..111_800)
    }

    @Test
    fun `bad timestamps are ignored instead of crashing`() {
        assertNull(parseInstant(null))
        assertNull(parseInstant("not a date"))
        assertEquals(noon, parseInstant("2026-12-17T07:00:00Z"))
    }
}
