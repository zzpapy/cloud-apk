package com.zzpapy.cloud

import android.accessibilityservice.AccessibilityService
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.text.Normalizer
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * Lecture des pages de rendez-vous des autres applis (France Travail, etc.). Certaines applis n'arrivent pas à écrire dans
 * l'agenda du téléphone (Android bloque leur écriture) : ce service lit à la place le titre, la date, l'heure et l'adresse
 * affichés à l'écran. Il ne retient une page que si elle a un bouton du genre « Ajouter à mon agenda » ET une date avec une heure.
 * Quand ce bouton est touché, il crée le rendez-vous dans l'agenda « Mon cloud » (CalendarBridge), d'où il part vers l'Agenda du cloud.
 * Rien de ce qui est lu n'est conservé ni envoyé en dehors de ce rendez-vous.
 */
class FtCalendarService : AccessibilityService() {
    private class Rdv(val pkg: String, val title: String, val start: Long, val end: Long, val place: String, val lines: Set<String>)

    private var snapshot: Rdv? = null
    private var snapshotAt = 0L
    private var baseLines: Set<String> = emptySet()
    private val loggedNew = mutableSetOf<String>()
    private var chooserOpen = false
    private var validerEnabledSeen = false
    private var validerDisabledSeen = false
    private var lastValider: Boolean? = null
    private var rescanPkg = ""
    private val rescan = Runnable { if (rescanPkg.isNotEmpty()) scan(rescanPkg, System.currentTimeMillis()) }
    private var lastScan = 0L
    private var lastAddKey = ""
    private var lastAddAt = 0L
    private val handler = Handler(Looper.getMainLooper())

    override fun onServiceConnected() {
        super.onServiceConnected()
        try {
            File(filesDir, MARKER).writeText("{}")
        } catch (e: Exception) {
            Log.w(TAG, "marqueur illisible : " + e.message)
        }
        Log.i(TAG, "service connecté")
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        try {
            File(filesDir, MARKER).delete()
        } catch (e: Exception) {
            // sans effet
        }
        Log.i(TAG, "service arrêté")
        return super.onUnbind(intent)
    }

    override fun onInterrupt() {}

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName || IGNORED.any { pkg.startsWith(it) }) return
        val type = event.eventType
        val now = System.currentTimeMillis()

        // Lecture de l'écran : tout de suite (au plus toutes les 400 ms) et une dernière fois 600 ms après le dernier changement,
        // pour ne pas manquer la fermeture de la liste des agendas.
        if (type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED || type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            rescanPkg = pkg
            handler.removeCallbacks(rescan)
            handler.postDelayed(rescan, 600)
            if (now - lastScan > 400) {
                lastScan = now
                scan(pkg, now)
            }
            return
        }

        var trigger = false
        if (type == AccessibilityEvent.TYPE_VIEW_CLICKED) {
            val src = event.source
            val label = if (src == null) "" else labelOf(src)
            trigger = isAddLabel(label) || isAddLabel(event.contentDescription?.toString().orEmpty())
            val watching = snapshot != null && snapshot!!.pkg == pkg && now - snapshotAt < 60_000
            Log.i(
                TAG,
                "clic dans " + pkg + (if (trigger) " sur un bouton d'ajout à l'agenda" else "") +
                    (if (watching) " (source=" + (src != null) + " classe=" + event.className + " étiquette='" + label + "' texte=" + event.text + ")" else ""),
            )
        } else if (type == AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED && (event.className?.toString() ?: "").contains("Toast")) {
            trigger = true
            Log.i(TAG, "message à l'écran (toast) dans " + pkg)
        }
        if (!trigger) return

        val rdv = snapshot
        if (rdv == null || rdv.pkg != pkg || now - snapshotAt > 60_000) {
            Log.i(TAG, "déclencheur reçu mais aucun rendez-vous lu récemment dans cette appli")
            return
        }
        queueAdd(rdv, now)
    }

    // Lit l'écran : mémorise la page de rendez-vous, puis suit la liste « Choisissez dans quel agenda ajouter ce rendez-vous ».
    // Le rendez-vous est ajouté quand cette liste se ferme après un choix (bouton « Valider » devenu actif) ; si la liste est
    // fermée avec la croix sans aucun choix (« Valider » resté grisé), rien n'est ajouté.
    private fun scan(pkg: String, now: Long) {
        val lines = screenLines(pkg) ?: return
        val current = snapshot
        val watching = current != null && current.pkg == pkg && now - snapshotAt < 60_000

        val open = lines.any { strip(it).contains("choisissez dans quel agenda") }
        if (open) {
            if (!chooserOpen) Log.i(TAG, "liste des agendas affichée")
            chooserOpen = true
            val valider = lastValider
            if (valider == true && !validerEnabledSeen) {
                Log.i(TAG, "bouton Valider actif : un agenda est choisi")
            }
            if (valider == true) validerEnabledSeen = true
            if (valider == false) validerDisabledSeen = true
        } else if (chooserOpen) {
            chooserOpen = false
            val cancelled = validerDisabledSeen && !validerEnabledSeen
            Log.i(TAG, "liste des agendas fermée : " + (if (cancelled) "aucun choix, rien à ajouter" else "choix validé"))
            validerEnabledSeen = false
            validerDisabledSeen = false
            if (!cancelled && watching && current != null) {
                queueAdd(current, now)
            }
        }

        if (watching) {
            val fresh = lines.filter { it !in baseLines }
            for (line in fresh.take(6)) {
                if (line.length < 120 && loggedNew.add(line)) {
                    Log.i(TAG, "nouveau texte à l'écran : « " + line + " »")
                }
            }
        }

        val page = parsePage(pkg, lines)
        if (page != null) {
            val previous = snapshot
            if (previous == null || previous.start != page.start || previous.pkg != page.pkg || now - snapshotAt > 60_000) {
                Log.i(TAG, "page de rendez-vous lue dans " + pkg + " : « " + page.title + " »")
                baseLines = page.lines
                loggedNew.clear()
            }
            snapshot = page
            snapshotAt = now
        }
    }

    private fun queueAdd(rdv: Rdv, now: Long) {
        val key = rdv.start.toString() + rdv.title
        if (key == lastAddKey && now - lastAddAt < 20_000) return
        lastAddKey = key
        lastAddAt = now
        // Petit délai : laisse l'appli terminer son propre ajout avant le nôtre.
        handler.postDelayed({ add(rdv) }, 800)
    }

    private fun add(rdv: Rdv) {
        val result = try {
            CalendarBridge.addAppointment(this, rdv.title, rdv.start, rdv.end, rdv.place)
        } catch (e: Exception) {
            Log.w(TAG, "ajout impossible : " + e.message)
            "erreur"
        }
        Log.i(TAG, "ajout du rendez-vous « " + rdv.title + " » : " + result)
        if (result == "ajouté") {
            Toast.makeText(this, "Rendez-vous ajouté à Mon cloud", Toast.LENGTH_SHORT).show()
            pushNow()
        } else if (result == "déjà présent") {
            recheck(rdv)
        }
    }

    // Envoie tout de suite au cloud le rendez-vous qui vient d'être ajouté, sans attendre la vérification de la minute.
    private fun pushNow() {
        Thread {
            try {
                val json = JSONObject(File(filesDir, "watch.json").readText(Charsets.UTF_8))
                val base = json.optString("base")
                val token = json.optString("token")
                if (base.isEmpty() || token.isEmpty()) return@Thread
                CalendarBridge.sync(this, base, token)
            } catch (e: Exception) {
                Log.w(TAG, "envoi immédiat impossible : " + e.message)
            }
        }.start()
    }

    // Le rendez-vous est encore dans « Mon cloud » sur le téléphone : s'il vient d'être supprimé dans l'Agenda du cloud,
    // la copie du téléphone n'est retirée qu'à la vérification suivante (chaque minute). On la lance tout de suite,
    // puis on recrée le rendez-vous si la copie a été retirée.
    private fun recheck(rdv: Rdv) {
        Thread {
            try {
                val json = JSONObject(File(filesDir, "watch.json").readText(Charsets.UTF_8))
                val base = json.optString("base")
                val token = json.optString("token")
                if (base.isEmpty() || token.isEmpty()) return@Thread
                CalendarBridge.sync(this, base, token)
                val again = CalendarBridge.addAppointment(this, rdv.title, rdv.start, rdv.end, rdv.place)
                Log.i(TAG, "nouvelle tentative après vérification du cloud : " + again)
                if (again == "ajouté") {
                    handler.post { Toast.makeText(this, "Rendez-vous ajouté à Mon cloud", Toast.LENGTH_SHORT).show() }
                    CalendarBridge.sync(this, base, token)
                }
            } catch (e: Exception) {
                Log.w(TAG, "vérification impossible : " + e.message)
            }
        }.start()
    }

    private fun labelOf(node: AccessibilityNodeInfo): String {
        val text = node.text?.toString().orEmpty()
        return if (text.isNotEmpty()) text else node.contentDescription?.toString().orEmpty()
    }

    private fun isAddLabel(label: String): Boolean = label.length < 80 && ADD_BUTTON.containsMatchIn(strip(label))

    // Liste à plat des textes de l'écran, dans l'ordre d'affichage (au plus 600 éléments).
    private fun flatten(node: AccessibilityNodeInfo?, out: MutableList<String>, depth: Int) {
        if (node == null || depth > 40 || out.size > 600) return
        val label = labelOf(node).trim()
        if (label.isNotEmpty()) out.add(label)
        for (i in 0 until node.childCount) {
            flatten(node.getChild(i), out, depth + 1)
        }
    }

    // Textes affichés par l'appli au premier plan (null si ce n'est pas elle).
    private fun screenLines(pkg: String): List<String>? {
        val root = rootInActiveWindow ?: return null
        if (root.packageName?.toString() != pkg) return null
        val lines = mutableListOf<String>()
        flatten(root, lines, 0)
        lastValider = findValider(root, 0)
        return lines
    }

    // État (actif / grisé) du bouton « Valider » affiché ; null s'il n'y en a pas.
    private fun findValider(node: AccessibilityNodeInfo?, depth: Int): Boolean? {
        if (node == null || depth > 40) return null
        if (strip(labelOf(node)) == "valider") return node.isEnabled
        for (i in 0 until node.childCount) {
            val r = findValider(node.getChild(i), depth + 1)
            if (r != null) return r
        }
        return null
    }

    // Page de rendez-vous : un bouton « Ajouter à l'agenda » et une date avec une heure.
    private fun parsePage(pkg: String, lines: List<String>): Rdv? {
        if (lines.none { isAddLabel(it) }) return null

        val paris = TimeZone.getTimeZone("Europe/Paris")
        val now = Calendar.getInstance(paris)
        var found: LongArray? = null
        var dateIndex = -1
        for ((i, line) in lines.withIndex()) {
            val r = parseDate(line, now, paris)
            if (r != null) {
                found = r
                dateIndex = i
                break
            }
        }
        if (found == null) return null

        var title = "Rendez-vous"
        if (dateIndex > 0) {
            val before = lines[dateIndex - 1]
            if (before.length < 120 && !isAddLabel(before)) title = before
        }
        var place = ""
        val addr = lines.indexOfFirst { strip(it) == "adresse" || strip(it) == "lieu" }
        if (addr >= 0 && addr + 1 < lines.size) {
            place = lines[addr + 1].replace("\r", "").replace("\n", ", ").trim()
        }
        return Rdv(pkg, title, found[0], found[1], place, lines.toSet())
    }

    // Retourne [début, fin] en millisecondes, ou null si la ligne ne contient pas de date avec une heure.
    private fun parseDate(line: String, now: Calendar, paris: TimeZone): LongArray? {
        fun at(y: Int, mo: Int, d: Int, h: Int, mi: Int): Long {
            val c = Calendar.getInstance(paris)
            c.clear()
            c.set(y, mo, d, h, mi, 0)
            return c.timeInMillis
        }
        // « Jeudi 17 décembre de 10 heures 50 à 11 heures 30 »
        var m = RANGE.find(line)
        if (m != null) {
            val month = MONTHS.indexOf(strip(m.groupValues[2]))
            if (month >= 0) {
                val day = m.groupValues[1].toInt()
                val year0 = m.groupValues[3].toIntOrNull()
                val sh = m.groupValues[4].toInt()
                val sm = m.groupValues[5].toIntOrNull() ?: 0
                val eh = m.groupValues[6].toInt()
                val em = m.groupValues[7].toIntOrNull() ?: 0
                var year = year0 ?: now.get(Calendar.YEAR)
                var start = at(year, month, day, sh, sm)
                // Sans année affichée : prochaine date à venir.
                if (year0 == null && start < now.timeInMillis - 86_400_000L) {
                    year += 1
                    start = at(year, month, day, sh, sm)
                }
                var end = at(year, month, day, eh, em)
                if (end <= start) end = start + 3_600_000L
                return longArrayOf(start, end)
            }
        }
        // « 17 décembre 2026 à 10h50 » (une seule heure : durée d'une heure)
        m = LONG_DATE.find(line)
        if (m != null) {
            val month = MONTHS.indexOf(strip(m.groupValues[2]))
            if (month >= 0) {
                val day = m.groupValues[1].toInt()
                val year0 = m.groupValues[3].toIntOrNull()
                val h = m.groupValues[4].toInt()
                val mi = m.groupValues[5].toIntOrNull() ?: 0
                var year = year0 ?: now.get(Calendar.YEAR)
                var start = at(year, month, day, h, mi)
                if (year0 == null && start < now.timeInMillis - 86_400_000L) {
                    year += 1
                    start = at(year, month, day, h, mi)
                }
                return longArrayOf(start, start + 3_600_000L)
            }
        }
        // « 17/12/2026 10:50 »
        m = NUMERIC.find(line)
        if (m != null) {
            val day = m.groupValues[1].toInt()
            val month = m.groupValues[2].toInt() - 1
            var year = m.groupValues[3].toInt()
            if (year < 100) year += 2000
            val h = m.groupValues[4].toInt()
            val mi = m.groupValues[5].toIntOrNull() ?: 0
            if (month in 0..11 && day in 1..31 && h in 0..23) {
                val start = at(year, month, day, h, mi)
                return longArrayOf(start, start + 3_600_000L)
            }
        }
        return null
    }

    private fun strip(text: String): String =
        Normalizer.normalize(text, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase(Locale.FRANCE).trim()

    companion object {
        private const val TAG = "FtCalendar"
        private const val MARKER = "ft-service.json"
        // Applis système, claviers et agendas : jamais lus.
        private val IGNORED = listOf("com.android.systemui", "com.android.inputmethod", "com.samsung.android.honeyboard", "com.google.android.inputmethod", "com.sec.android.app.launcher", "com.google.android.calendar", "com.samsung.android.calendar", "com.android.settings")
        // « ajouter à mon agenda », « ajouter au calendrier », « add to calendar »…
        private val ADD_BUTTON = Regex("(ajouter|enregistrer|add|save|sauvegarder).{0,25}(agenda|calendrier|calendar)")
        private val MONTHS = listOf("janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre")
        private val RANGE = Regex("(\\d{1,2})\\s+(\\p{L}+)\\s+(?:(\\d{4})\\s+)?de\\s+(\\d{1,2})\\s*(?:heures?|h)\\s*(\\d{1,2})?\\s+à\\s+(\\d{1,2})\\s*(?:heures?|h)\\s*(\\d{1,2})?", RegexOption.IGNORE_CASE)
        private val LONG_DATE = Regex("(\\d{1,2})\\s+(\\p{L}+)(?:\\s+(\\d{4}))?[\\s,\\-]*(?:à|a)?[\\s,\\-]*(\\d{1,2})\\s*(?:heures?|h|:)\\s*(\\d{1,2})?", RegexOption.IGNORE_CASE)
        private val NUMERIC = Regex("(\\d{1,2})/(\\d{1,2})/(\\d{2,4})\\D{0,12}(\\d{1,2})\\s*(?:h|:)\\s*(\\d{1,2})?")
    }
}
