package com.zzpapy.cloud

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle

/**
 * Activité invisible : l'appli la lance pour démarrer ou arrêter le service de surveillance des dépôts
 * (extra « mode » = start ou stop), puis elle se ferme aussitôt.
 */
class WatchActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val service = Intent(this, DepositWatchService::class.java)
        try {
            if (intent?.getStringExtra("mode") == "stop") {
                stopService(service)
            } else if (Build.VERSION.SDK_INT >= 26) {
                startForegroundService(service)
            } else {
                startService(service)
            }
        } catch (e: Exception) {
            // service impossible à démarrer : l'interrupteur de l'appli restera simplement sans effet
        }
        finish()
    }
}
