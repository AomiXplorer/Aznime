package com.aznime.app.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.aznime.app.AzNimeApplication
import com.aznime.app.MainActivity
import com.aznime.app.R
import com.aznime.app.data.Device
import com.aznime.app.data.FirebaseConfig
import com.aznime.app.data.InboxItem
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.google.gson.Gson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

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
        return values.takeIf {
            it.apiKey.isNotBlank() && it.appId.isNotBlank() && it.projectId.isNotBlank() && it.senderId.isNotBlank()
        }
    }

    suspend fun refresh(app: AzNimeApplication): Boolean {
        app.store.settings.first { it.ready }
        if (app.store.token == null) return false
        val config = runCatching { app.repository.cached("config") { app.repository.api.config() } }.getOrNull()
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
            val path = d["path"] ?: "/"
            if (path != "/" && !Regex("^/(?:anime|watch)/[a-zA-Z0-9._-]+$").matches(path)) return@launch
            val id = d["id"] ?: message.messageId ?: return@launch
            val split = splitImage(d["body"] ?: "")
            val item =
                InboxItem(
                    id,
                    (d["title"] ?: "AzNime").take(120),
                    split.first.take(500),
                    path,
                    d["category"] ?: "announcements",
                    System.currentTimeMillis(),
                    d["image"] ?: split.second,
                )
            val owner = s.user?.id ?: return@launch
            app.store.addInbox(item, owner)
            if (app.store.token == s.token) app.show(item)
        }
    }
}

private const val LEDGER = "notification-ledger"
private val IMAGE_URL =
    Regex("""https://[^\s]+\.(?:jpg|jpeg|png|webp|gif)(?:\?[^\s]*)?""", RegexOption.IGNORE_CASE)
private val imageClient =
    OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .build()

internal fun splitImage(body: String): Pair<String, String?> {
    val match = IMAGE_URL.find(body) ?: return body.trim() to null
    val text = body.removeRange(match.range).trim().trimEnd('-', ':', '|', ',').trim()
    return text to match.value
}

private fun Context.markNotified(id: String): Boolean {
    val prefs = getSharedPreferences(LEDGER, Context.MODE_PRIVATE)
    val ids =
        prefs.getString("ids", "").orEmpty().split('\n').filter { it.isNotEmpty() }.toMutableList()
    if (id in ids) return false
    ids.add(id)
    prefs.edit().putString("ids", ids.takeLast(300).joinToString("\n")).apply()
    return true
}

private suspend fun loadPicture(url: String): Bitmap? = withContext(Dispatchers.IO) {
    if (!url.startsWith("https://")) return@withContext null
    runCatching {
        imageClient.newCall(Request.Builder().url(url).header("User-Agent", "AzNime").build())
            .execute()
            .use { response ->
                val body = response.body
                if (!response.isSuccessful || body == null || body.contentLength() > 3_000_000) null
                else
                    body.bytes().takeIf { it.size <= 3_000_000 }?.let { bytes ->
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { bitmap ->
                            if (bitmap.width > 1024)
                                Bitmap.createScaledBitmap(
                                    bitmap,
                                    1024,
                                    bitmap.height * 1024 / bitmap.width,
                                    true,
                                )
                            else bitmap
                        }
                    }
            }
    }.getOrNull()
}

internal suspend fun Context.show(item: InboxItem) {
    if (
        Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
    )
        return
    if (!markNotified(item.id)) return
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
    val picture = item.image?.let { loadPicture(it) }
    val builder =
        NotificationCompat.Builder(this, item.category)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(item.title)
            .setContentText(item.body)
            .setContentIntent(pending)
            .setAutoCancel(true)
    if (picture != null) {
        builder.setLargeIcon(picture)
        builder.setStyle(
            NotificationCompat.BigPictureStyle().bigPicture(picture).bigLargeIcon(null as Bitmap?)
        )
    } else {
        builder.setStyle(NotificationCompat.BigTextStyle().bigText(item.body))
    }
    NotificationManagerCompat.from(this).notify(item.id.hashCode(), builder.build())
}
