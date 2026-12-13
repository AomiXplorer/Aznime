package com.aznime.app.ui

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.aznime.app.BuildConfig
import com.aznime.app.data.*
import kotlinx.coroutines.*
import okhttp3.OkHttpClient

@Composable
fun AppUpdatePrompt(client: OkHttpClient) {
    val checker = remember(client) { AppUpdates(client) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var release by remember { mutableStateOf<AppRelease?>(null) }
    var dismissed by remember { mutableStateOf<String?>(null) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        scope.launch {
            try { release = withContext(Dispatchers.IO) { checker.check(BuildConfig.VERSION_NAME) } }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* Offline/rate limiting must not block the app. */ }
        }
    }
    release?.takeIf { it.version != dismissed }?.let { update ->
        AlertDialog(onDismissRequest = { dismissed = update.version },
            title = { Text("Pembaruan AzNime tersedia") },
            text = { Text("Versi ${update.version} sudah dirilis.\n\n" + update.notes.ifBlank { "Unduh APK terbaru dari GitHub resmi AzNime." }) },
            confirmButton = { TextButton(onClick = { openWeb(context, update.url) }) { Text("Update sekarang") } },
            dismissButton = { TextButton(onClick = { dismissed = update.version }) { Text("Nanti") } },
            containerColor = Surface)
    }
}
