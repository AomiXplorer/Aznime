package com.aznime.app.notifications

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.*
import androidx.core.content.ContextCompat
import com.aznime.app.*
import com.aznime.app.R
import com.aznime.app.data.*
import com.google.firebase.*
import com.google.firebase.messaging.*
import com.google.gson.Gson
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.tasks.await

object PushRegistration {
    private fun initialize(app: AzNimeApplication, f: FirebaseConfig) {
        if (FirebaseApp.getApps(app).isEmpty())
            FirebaseApp.initializeApp(
                app,
                FirebaseOptions.Builder()
                    .setApiKey(f.apiKey)
                    .setApplicationId(f.appId)
                    .setProjectId(f.projectId)
                    .setGcmSenderId(f.senderId)
                    .build(),
            )
    }

    fun initializeCached(app: AzNimeApplication) {
        val raw =
            app.getSharedPreferences("firebase-public", Context.MODE_PRIVATE)
                .getString("config", null) ?: return
        runCatching { initialize(app, Gson().fromJson(raw, FirebaseConfig::class.java)) }
    }

    private fun bundled(app: AzNimeApplication): FirebaseConfig? {
        val values =
            FirebaseConfig(
                app.getString(R.string.google_api_key),
                app.getString(R.string.google_app_id),
                app.getString(R.string.project_id),
                app.getString(R.string.gcm_defaultSenderId),
            )
        return values.takeIf { it.apiKey.isNotBlank() && it.appId.isNotBlank() && it.projectId.isNotBlank() && it.senderId.isNotBlank() }
    }

    suspend fun refresh(app: AzNimeApplication): Boolean {
        app.store.settings.first { it.ready }
        if (app.store.token == null) return false
        val config = runCatching { app.repository.cached("config") { app.repository.api.config() } }.getOrNull()
        // The bundled Firebase options keep push working when the server only exposes the
        // public project values through the APK resources.
        // Registering the installation token is safe before the server can send: delivery
        // starts working as soon as the trusted backend has its Firebase credentials.
        val f = config?.firebase ?: bundled(app) ?: return false
        app.getSharedPreferences("firebase-public", Context.MODE_PRIVATE)
            .edit()
            .putString("config", Gson().toJson(f))
            .apply()
        initialize(app, f)
        if (FirebaseApp.getInstance().options.projectId != f.projectId) return false
        val messaging = FirebaseMessaging.getInstance()
        messaging.isAutoInitEnabled = true
        val token = messaging.token.await()
        app.repository.api.register(Device(app.store.installationId(), token))
        return true
    }
}

class AzNimeMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        val app = application as AzNimeApplication
        app.scope.launch {
            app.store.settings.first { it.ready }
            if (app.store.token != null)
                runCatching {
                    app.repository.api.register(Device(app.store.installationId(), token))
                }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val app = application as AzNimeApplication
        app.scope.launch {
            val s = app.store.settings.first { it.ready }
            if (s.token == null) return@launch
            val d = message.data
            if (d["userId"] != s.user?.id) return@launch
            val category = d["category"] ?: return@launch
            val allowed =
                s.preferences.enabled &&
                    when (category) {
                        "episodes" ->
                            s.preferences.episodes ||
                                (s.preferences.following &&
                                    d["animeId"] in s.preferences.followed_anime_ids)
                        "announcements" -> s.preferences.announcements
                        "updates" -> s.preferences.updates
                        else -> false
                    }
            if (!allowed) return@launch
            val path = d["path"] ?: "/"
            if (path != "/" && !Regex("^/(?:anime|watch)/[a-zA-Z0-9._-]+$").matches(path))
                return@launch
            val id = d["id"] ?: message.messageId ?: return@launch
            val item =
                InboxItem(
                    id,
                    (d["title"] ?: "AzNime").take(120),
                    (d["body"] ?: "").take(500),
                    path,
                    category,
                    System.currentTimeMillis(),
                )
            val owner = s.user?.id ?: return@launch
            if (app.store.addInbox(item, owner) && app.store.token == s.token) show(item)
        }
    }

}

internal fun Context.show(item: InboxItem) {
        if (
            Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
                    PackageManager.PERMISSION_GRANTED
        )
            return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val label =
            when (item.category) {
                "episodes" -> "Episode anime"
                "announcements" -> "Pengumuman"
                else -> "Pembaruan aplikasi"
            }
        manager.createNotificationChannel(
            NotificationChannel(item.category, label, NotificationManager.IMPORTANCE_DEFAULT)
        )
        val intent =
            Intent(this, MainActivity::class.java)
                .putExtra("path", item.path)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending =
            PendingIntent.getActivity(
                this,
                item.id.hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        val notification =
            NotificationCompat.Builder(this, item.category)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(item.title)
                .setContentText(item.body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(item.body))
                .setContentIntent(pending)
                .setAutoCancel(true)
                .build()
        NotificationManagerCompat.from(this).notify(item.id.hashCode(), notification)
    }
