package com.zzpapy.cloud

import android.app.Activity
import android.os.Bundle
import android.provider.CalendarContract
import android.util.Log
import android.widget.Toast
import org.json.JSONObject
import java.io.File

/**
 * « Mon cloud » dans la liste que les applis proposent pour « Ajouter à l'agenda » (demande standard d'Android
 * ACTION_INSERT sur un événement) : lit le titre, les heures et le lieu envoyés par l'appli et crée le rendez-vous
 * dans l'agenda « Mon cloud », d'où il part vers l'Agenda du cloud. Activité invisible : elle se ferme aussitôt.
 */
class AddEventActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            val i = intent
            val title = (i.getStringExtra(CalendarContract.Events.TITLE) ?: "").trim().ifEmpty { "Rendez-vous" }
            val place = (i.getStringExtra(CalendarContract.Events.EVENT_LOCATION) ?: "").trim()
            val allDay = i.getBooleanExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, false)
            val start = i.getLongExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, -1L)
            var end = i.getLongExtra(CalendarContract.EXTRA_EVENT_END_TIME, -1L)
            if (start < 0) {
                Toast.makeText(this, "Mon cloud : l'appli n'a pas envoyé de date", Toast.LENGTH_LONG).show()
            } else {
                if (end <= start) end = if (allDay) start + 86_400_000L else start + 3_600_000L
                val result = CalendarBridge.addAppointment(this, title, start, end, place, allDay)
                Log.i("AddEvent", "ajout de « " + title + " » : " + result)
                val message = when (result) {
                    "ajouté" -> "Rendez-vous ajouté à Mon cloud"
                    "déjà présent" -> "Rendez-vous déjà dans Mon cloud"
                    else -> "Mon cloud : $result. Vérifie l'autorisation Agenda dans Mes liens."
                }
                Toast.makeText(this, message, Toast.LENGTH_LONG).show()
                if (result == "ajouté") pushNow()
            }
        } catch (e: Exception) {
            Log.w("AddEvent", "échec : " + e.message)
            Toast.makeText(this, "Mon cloud : ajout impossible", Toast.LENGTH_LONG).show()
        }
        finish()
    }

    // Envoie tout de suite le rendez-vous au cloud, sans attendre la vérification de la minute.
    private fun pushNow() {
        val ctx = applicationContext
        Thread {
            try {
                val json = JSONObject(File(ctx.filesDir, "watch.json").readText(Charsets.UTF_8))
                val base = json.optString("base")
                val token = json.optString("token")
                if (base.isEmpty() || token.isEmpty()) return@Thread
                CalendarBridge.sync(ctx, base, token)
            } catch (e: Exception) {
                Log.w("AddEvent", "envoi immédiat impossible : " + e.message)
            }
        }.start()
    }
}
