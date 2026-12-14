package com.zzpapy.cloud

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Surveille les dépôts reçus via un lien de dépôt : toutes les minutes, interroge l'API du site
 * (GET /api/deposits) et affiche une notification par envoi reçu.
 * Tourne en « service au premier plan » : Android impose donc une petite notification permanente.
 * Le jeton vient de watch.json (déposé par l'appli quand l'alerte est activée, supprimé quand elle est coupée).
 */
class DepositWatchService : Service() {

    private class Watch(val base: String, val token: String, val stamp: Long)

    companion object {
        private const val CH_WATCH = "watch"
        private const val CH_DEPOSIT = "deposits"
        private const val ONGOING_ID = 1
        private const val INFO_ID = 2
        private const val DISK_ID = 3
        private const val POLL_MS = 60_000L
    }

    @Volatile
    private var running = false
    private var worker: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createChannels()
        val ongoing = buildOngoing()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(ONGOING_ID, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(ONGOING_ID, ongoing)
        }
        if (readWatch() == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (worker?.isAlive != true) {
            running = true
            worker = Thread { loop() }.also { it.start() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        worker?.interrupt()
        super.onDestroy()
    }

    private fun loop() {
        val prefs = getSharedPreferences("watch", Context.MODE_PRIVATE)
        while (running) {
            val watch = readWatch()
            if (watch == null) {
                stopSelf()
                return
            }
            try {
                var last = prefs.getLong("last", -1L)
                if (prefs.getLong("stamp", 0L) != watch.stamp) {
                    // alerte (ré)activée : on repart du dernier envoi connu, sans notifier les anciens
                    last = -1L
                    prefs.edit().putLong("stamp", watch.stamp).putLong("last", -1L).apply()
                }
                val query = if (last >= 0) "?after=" + last else ""
                val conn = URL(watch.base + "/api/deposits" + query).openConnection() as HttpURLConnection
                try {
                    conn.connectTimeout = 15000
                    conn.readTimeout = 20000
                    conn.setRequestProperty("Authorization", "Bearer " + watch.token)
                    conn.setRequestProperty("Accept", "application/json")
                    val code = conn.responseCode
                    if (code == 401) {
                        File(filesDir, "watch.json").delete()
                        showInfo("Alerte de dépôt arrêtée", "Reconnecte-toi dans Mon cloud puis réactive l'alerte.")
                        stopSelf()
                        return
                    }
                    if (code == 200) {
                        val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                        val json = JSONObject(body)
                        val latest = json.optLong("latest", 0L)
                        val items = json.optJSONArray("items")
                        if (last >= 0 && items != null) {
                            for (i in 0 until items.length()) {
                                val item = items.getJSONObject(i)
                                showDeposit(item.optLong("id"), item.optString("folder"), item.optInt("count", 1))
                            }
                        }
                        prefs.edit().putLong("last", if (latest > last) latest else last).apply()
                        // Alerte d'espace disque du NAS : une notification par alerte (numéro différent à chaque fois).
                        val disk = json.optJSONObject("disk")
                        if (disk != null) {
                            val diskId = disk.optLong("id", 0L)
                            if (diskId != 0L && diskId != prefs.getLong("disk", 0L)) {
                                prefs.edit().putLong("disk", diskId).apply()
                                showDisk(disk.optString("text", "Le disque du NAS est presque plein."))
                            }
                        }
                        // Rappels d'agenda : une notification par événement (le serveur ne renvoie chaque rappel qu'une fois).
                        val reminders = json.optJSONArray("reminders")
                        if (reminders != null) {
                            for (i in 0 until reminders.length()) {
                                val r = reminders.getJSONObject(i)
                                showReminder(r.optLong("id"), r.optString("title"), r.optString("text"))
                            }
                        }
                    }
                } finally {
                    conn.disconnect()
                }
            } catch (e: Exception) {
                // pas de réseau ou serveur injoignable : on réessaie à la prochaine minute
            }
            // Rendez-vous ajoutés à l'agenda « Mon cloud » du téléphone : envoyés à l'agenda du cloud.
            try {
                CalendarBridge.sync(this, watch.base, watch.token)
            } catch (e: Exception) {
                // permission agenda refusée ou serveur injoignable : on réessaie à la prochaine minute
            }
            try {
                Thread.sleep(POLL_MS)
            } catch (e: InterruptedException) {
                return
            }
        }
    }

    private fun readWatch(): Watch? = try {
        val file = File(filesDir, "watch.json")
        if (!file.exists()) {
            null
        } else {
            val json = JSONObject(file.readText(Charsets.UTF_8))
            val base = json.optString("base", "")
            val token = json.optString("token", "")
            if (base.isEmpty() || token.isEmpty()) null else Watch(base.trimEnd('/'), token, json.optLong("stamp", 0L))
        }
    } catch (e: Exception) {
        null
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = getSystemService(NotificationManager::class.java)
        val watch = NotificationChannel(CH_WATCH, "Surveillance des dépôts", NotificationManager.IMPORTANCE_LOW)
        watch.description = "Petite icône affichée tant que l'alerte de dépôt est active"
        watch.setShowBadge(false)
        nm.createNotificationChannel(watch)
        val deposit = NotificationChannel(CH_DEPOSIT, "Dépôts reçus", NotificationManager.IMPORTANCE_HIGH)
        deposit.description = "Fichiers reçus via un lien de dépôt"
        nm.createNotificationChannel(deposit)
    }

    private fun openApp(): PendingIntent {
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
        return PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun buildOngoing() = NotificationCompat.Builder(this, CH_WATCH)
        .setSmallIcon(android.R.drawable.stat_notify_sync)
        .setContentTitle("Mon cloud")
        .setContentText("Surveille les dépôts de fichiers")
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setContentIntent(openApp())
        .build()

    private fun showDeposit(id: Long, folder: String, count: Int) {
        val name = folder.trimEnd('/').substringAfterLast('/')
        val what = if (count == 1) "1 fichier reçu" else "$count fichiers reçus"
        val notification = NotificationCompat.Builder(this, CH_DEPOSIT)
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setContentTitle(what)
            .setContentText("dans « " + name + " »")
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openApp())
            .build()
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(1000 + (id % 100000).toInt(), notification)
    }

    private fun showDisk(text: String) {
        val notification = NotificationCompat.Builder(this, CH_DEPOSIT)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle("Espace disque faible sur le NAS")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openApp())
            .build()
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(DISK_ID, notification)
    }

    private fun showReminder(id: Long, title: String, text: String) {
        val notification = NotificationCompat.Builder(this, CH_DEPOSIT)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(if (title.isEmpty()) "Rappel" else title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openApp())
            .build()
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(200000 + (id % 100000).toInt(), notification)
    }

    private fun showInfo(title: String, text: String) {
        val notification = NotificationCompat.Builder(this, CH_DEPOSIT)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setContentIntent(openApp())
            .build()
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(INFO_ID, notification)
    }
}
