package com.aznime.app.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.aznime.app.AzNimeApplication
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val app = context.applicationContext as AzNimeApplication
        app.scope.launch {
            val state = app.store.settings.first { it.ready }
            BroadcastJob.configure(app, state.token != null)
        }
    }
}
