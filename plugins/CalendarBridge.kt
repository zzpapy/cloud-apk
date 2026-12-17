package com.zzpapy.cloud

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CalendarContract
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/**
 * Agenda « Mon cloud » sur le téléphone : un agenda local que les autres applis (France Travail, etc.)
 * proposent dans leur liste. Les rendez-vous qu'on y ajoute sont envoyés à l'agenda du cloud
 * (POST /api/agenda/import, qui ignore les doublons). Quand un rendez-vous recopié dans le cloud est supprimé
 * dans l'agenda du cloud, il est aussi supprimé de « Mon cloud » sur le téléphone. Appelé chaque minute par DepositWatchService.
 */
object CalendarBridge {
    private const val ACCOUNT = "Mon cloud"
    private const val PREFS = "calsync"
    private const val TAG = "CalendarBridge"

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
        text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r", "").replace("\n", "\\n")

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

    // Rendez-vous du cloud (date « yyyy-MM-dd » + heure « HH:mm »). Retourne null si la liste n'a pas pu être lue.
    private fun cloudSlots(base: String, token: String): Set<String>? {
        val conn = URL(base + "/api/agenda?all=1").openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "GET"
            conn.connectTimeout = 15000
            conn.readTimeout = 20000
            conn.setRequestProperty("Authorization", "Bearer " + token)
            conn.setRequestProperty("Accept", "application/json")
            if (conn.responseCode != 200) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val items = JSONObject(body).optJSONArray("items") ?: return null
            val slots = mutableSetOf<String>()
            for (i in 0 until items.length()) {
                val o = items.getJSONObject(i)
                slots.add(o.optString("date") + " " + o.optString("start"))
            }
            return slots
        } finally {
            conn.disconnect()
        }
    }

    /**
     * Ajoute un rendez-vous dans « Mon cloud » (lu à l'écran de l'appli France Travail). Retourne « ajouté »,
     * « déjà présent » (même titre à la même heure déjà dans l'agenda) ou la raison de l'échec.
     * Le rendez-vous part ensuite vers l'Agenda du cloud à la prochaine vérification (chaque minute).
     */
    fun addAppointment(ctx: Context, title: String, start: Long, end: Long, place: String, allDay: Boolean = false): String {
        if (!allowed(ctx)) return "autorisation Agenda manquante"
        val calendarId = ensureCalendar(ctx)
        if (calendarId < 0) return "agenda « Mon cloud » introuvable"
        val cr = ctx.contentResolver
        var exists = false
        cr.query(
            CalendarContract.Events.CONTENT_URI,
            arrayOf(CalendarContract.Events._ID),
            CalendarContract.Events.CALENDAR_ID + "=? AND " + CalendarContract.Events.DELETED + "=0 AND " + CalendarContract.Events.DTSTART + "=? AND " + CalendarContract.Events.TITLE + "=?",
            arrayOf(calendarId.toString(), start.toString(), title),
            null,
        )?.use { c -> exists = c.moveToFirst() }
        if (exists) return "déjà présent"
        val values = ContentValues().apply {
            put(CalendarContract.Events.CALENDAR_ID, calendarId)
            put(CalendarContract.Events.TITLE, title)
            put(CalendarContract.Events.DTSTART, start)
            put(CalendarContract.Events.DTEND, end)
            put(CalendarContract.Events.EVENT_TIMEZONE, if (allDay) "UTC" else "Europe/Paris")
            put(CalendarContract.Events.EVENT_LOCATION, place)
            put(CalendarContract.Events.ALL_DAY, if (allDay) 1 else 0)
            put(CalendarContract.Events.HAS_ALARM, 1)
        }
        val uri = cr.insert(CalendarContract.Events.CONTENT_URI, values) ?: return "écriture refusée"
        val reminder = ContentValues().apply {
            put(CalendarContract.Reminders.EVENT_ID, ContentUris.parseId(uri))
            put(CalendarContract.Reminders.MINUTES, 60)
            put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
        }
        cr.insert(CalendarContract.Reminders.CONTENT_URI, reminder)
        return "ajouté"
    }

    fun sync(ctx: Context, base: String, token: String) {
        if (!allowed(ctx)) return
        val calendarId = ensureCalendar(ctx)
        if (calendarId < 0) return

        val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val done = (prefs.getStringSet("done3", emptySet()) ?: emptySet()).toMutableSet()
        // Rendez-vous réellement acceptés par le cloud : seuls ceux-là peuvent être supprimés du téléphone quand ils disparaissent du cloud.
        val imported = (prefs.getStringSet("ok3", emptySet()) ?: emptySet()).toMutableSet()
        // Rendez-vous vus au moins une fois dans la liste du cloud : seuls ceux-là sont supprimés du téléphone quand ils en disparaissent.
        val seen = (prefs.getStringSet("seen3", emptySet()) ?: emptySet()).toMutableSet()
        val since = System.currentTimeMillis() - 86_400_000L
        val fresh = mutableListOf<Item>()
        val known = mutableListOf<Item>() // rendez-vous déjà recopiés, encore présents dans « Mon cloud » du téléphone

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
                val title = (c.getString(1) ?: "").trim().ifEmpty { "(sans titre)" }
                val end = if (c.isNull(3)) null else c.getLong(3)
                val item = Item(key, "moncloud-" + id + "-" + start + "@cloud", title, start, end, c.getInt(4) == 1, (c.getString(5) ?: "").trim())
                if (done.contains(key)) {
                    known.add(item)
                } else {
                    fresh.add(item)
                }
            }
        }

        if (fresh.isNotEmpty()) {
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
                Log.i(TAG, "import de " + fresh.size + " rendez-vous : HTTP " + code)
                // 200 : ajoutés (ou déjà présents) ; 400 : le serveur n'a rien pu lire, inutile de réessayer chaque minute.
                if (code == 200 || code == 400) {
                    for (it in fresh) done.add(it.key)
                    if (code == 200) {
                        for (it in fresh) imported.add(it.key)
                    }
                    val keptDone = if (done.size > 500) done.toList().takeLast(300).toSet() else done
                    val keptOk = if (imported.size > 500) imported.toList().takeLast(300).toSet() else imported
                    prefs.edit().putStringSet("done3", keptDone).putStringSet("ok3", keptOk).apply()
                }
            } finally {
                conn.disconnect()
            }
        }

        // Suppression : un rendez-vous recopié dans le cloud qui n'y est plus est aussi supprimé du téléphone,
        // pour pouvoir le ré-ajouter depuis France Travail. Rien n'est supprimé si la liste du cloud n'a pas pu être lue.
        val candidates = known.filter { imported.contains(it.key) && !it.allDay }
        if (candidates.isEmpty()) return
        var slots: Set<String>? = null
        try {
            slots = cloudSlots(base, token)
        } catch (e: Exception) {
            slots = null
        }
        if (slots == null) return
        val paris = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).apply { timeZone = TimeZone.getTimeZone("Europe/Paris") }
        var changed = false
        for (it in candidates) {
            val slot = paris.format(it.start)
            if (slots.contains(slot)) {
                if (seen.add(it.key)) {
                    changed = true
                }
                continue
            }
            // Le cloud a accepté ce rendez-vous (HTTP 200 à l'envoi, sinon il ne serait pas dans « ok3 ») : s'il n'y est plus,
            // c'est qu'il a été supprimé dans l'Agenda du cloud, même s'il l'a été avant la vérification suivante.
            val id = it.key.substringBefore(":").toLong()
            ctx.contentResolver.delete(asSyncAdapter(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)), null, null)
            Log.i(TAG, "rendez-vous " + it.key + " (" + slot + ") supprimé du cloud : supprimé du téléphone")
            done.remove(it.key)
            imported.remove(it.key)
            seen.remove(it.key)
            changed = true
        }
        if (changed) {
            prefs.edit().putStringSet("done3", done).putStringSet("ok3", imported).putStringSet("seen3", seen).apply()
        }
    }
}
