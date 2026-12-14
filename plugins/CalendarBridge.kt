package com.zzpapy.cloud

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CalendarContract
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/**
 * Agenda « Mon cloud » sur le téléphone : un agenda local que les autres applis (France Travail, etc.)
 * proposent dans leur liste. Les rendez-vous qu'on y ajoute sont envoyés à l'agenda du cloud
 * (POST /api/agenda/import, qui ignore les doublons). Appelé chaque minute par DepositWatchService.
 */
object CalendarBridge {
    private const val ACCOUNT = "Mon cloud"
    private const val PREFS = "calsync"

    private class Item(val key: String, val uid: String, val title: String, val start: Long, val end: Long?, val allDay: Boolean, val place: String)

    private fun allowed(ctx: Context): Boolean =
        ctx.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED &&
            ctx.checkSelfPermission(Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED

    private fun asSyncAdapter(uri: Uri): Uri = uri.buildUpon()
        .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
        .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, ACCOUNT)
        .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
        .build()

    // Retourne l'identifiant de l'agenda « Mon cloud », en le créant s'il n'existe pas encore (-1 en cas d'échec).
    private fun ensureCalendar(ctx: Context): Long {
        val cr = ctx.contentResolver
        cr.query(
            CalendarContract.Calendars.CONTENT_URI,
            arrayOf(CalendarContract.Calendars._ID),
            CalendarContract.Calendars.ACCOUNT_NAME + "=? AND " + CalendarContract.Calendars.ACCOUNT_TYPE + "=?",
            arrayOf(ACCOUNT, CalendarContract.ACCOUNT_TYPE_LOCAL),
            null,
        )?.use { c ->
            if (c.moveToFirst()) {
                return c.getLong(0)
            }
        }
        val values = ContentValues().apply {
            put(CalendarContract.Calendars.ACCOUNT_NAME, ACCOUNT)
            put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
            put(CalendarContract.Calendars.NAME, "moncloud")
            put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, ACCOUNT)
            put(CalendarContract.Calendars.CALENDAR_COLOR, 0xFF2F6DF6.toInt())
            put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER)
            put(CalendarContract.Calendars.OWNER_ACCOUNT, ACCOUNT)
            put(CalendarContract.Calendars.VISIBLE, 1)
            put(CalendarContract.Calendars.SYNC_EVENTS, 1)
            put(CalendarContract.Calendars.CALENDAR_TIME_ZONE, "Europe/Paris")
        }
        val created = cr.insert(asSyncAdapter(CalendarContract.Calendars.CONTENT_URI), values) ?: return -1L
        return ContentUris.parseId(created)
    }

    private fun esc(text: String): String =
        text.replace("\\", "\\\\").replace(";", "\;").replace(",", "\\,").replace("\r", "").replace("\n", "\\n")

    private fun buildIcs(items: List<Item>): String {
        val utc = TimeZone.getTimeZone("UTC")
        val stamp = SimpleDateFormat("yyyyMMdd'T'HHmmss'Z'", Locale.US).apply { timeZone = utc }
        val day = SimpleDateFormat("yyyyMMdd", Locale.US).apply { timeZone = utc }
        val sb = StringBuilder("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Mon cloud//FR\r\n")
        for (it in items) {
            sb.append("BEGIN:VEVENT\r\nUID:").append(it.uid).append("\r\n")
            if (it.allDay) {
                sb.append("DTSTART;VALUE=DATE:").append(day.format(it.start)).append("\r\n")
                if (it.end != null) sb.append("DTEND;VALUE=DATE:").append(day.format(it.end)).append("\r\n")
            } else {
                sb.append("DTSTART:").append(stamp.format(it.start)).append("\r\n")
                if (it.end != null) sb.append("DTEND:").append(stamp.format(it.end)).append("\r\n")
            }
            sb.append("SUMMARY:").append(esc(it.title)).append("\r\n")
            if (it.place.isNotEmpty()) sb.append("LOCATION:").append(esc(it.place)).append("\r\n")
            sb.append("END:VEVENT\r\n")
        }
        sb.append("END:VCALENDAR\r\n")
        return sb.toString()
    }

    fun sync(ctx: Context, base: String, token: String) {
        if (!allowed(ctx)) return
        val calendarId = ensureCalendar(ctx)
        if (calendarId < 0) return

        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val done = (prefs.getStringSet("done", emptySet()) ?: emptySet()).toMutableSet()
        val since = System.currentTimeMillis() - 86_400_000L
        val fresh = mutableListOf<Item>()

        ctx.contentResolver.query(
            CalendarContract.Events.CONTENT_URI,
            arrayOf(
                CalendarContract.Events._ID,
                CalendarContract.Events.TITLE,
                CalendarContract.Events.DTSTART,
                CalendarContract.Events.DTEND,
                CalendarContract.Events.ALL_DAY,
                CalendarContract.Events.EVENT_LOCATION,
            ),
            CalendarContract.Events.CALENDAR_ID + "=? AND " + CalendarContract.Events.DELETED + "=0 AND " + CalendarContract.Events.DTSTART + ">=?",
            arrayOf(calendarId.toString(), since.toString()),
            CalendarContract.Events.DTSTART + " ASC",
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0)
                val start = c.getLong(2)
                val key = id.toString() + ":" + start
                if (done.contains(key)) continue
                val title = (c.getString(1) ?: "").trim().ifEmpty { "(sans titre)" }
                val end = if (c.isNull(3)) null else c.getLong(3)
                fresh.add(Item(key, "moncloud-" + id + "-" + start + "@cloud", title, start, end, c.getInt(4) == 1, (c.getString(5) ?: "").trim()))
            }
        }
        if (fresh.isEmpty()) return

        val conn = URL(base + "/api/agenda/import").openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.connectTimeout = 15000
            conn.readTimeout = 20000
            conn.setRequestProperty("Authorization", "Bearer " + token)
            conn.setRequestProperty("Content-Type", "text/calendar; charset=utf-8")
            conn.setRequestProperty("Accept", "application/json")
            conn.outputStream.use { it.write(buildIcs(fresh).toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            // 200 : ajoutés (ou déjà présents) ; 400 : le serveur n'a rien pu lire, inutile de réessayer chaque minute.
            if (code == 200 || code == 400) {
                for (it in fresh) done.add(it.key)
                val kept = if (done.size > 500) done.toList().takeLast(300).toSet() else done
                prefs.edit().putStringSet("done", kept).apply()
            }
        } finally {
            conn.disconnect()
        }
    }
}
