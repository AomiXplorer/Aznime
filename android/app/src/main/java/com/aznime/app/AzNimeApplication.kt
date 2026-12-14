package com.aznime.app

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import com.aznime.app.data.*
import com.aznime.app.notifications.PushRegistration
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

class AzNimeApplication : Application(), ImageLoaderFactory {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    lateinit var store: LocalStore
        private set

    lateinit var repository: Repository
        private set

    override fun onCreate() {
        super.onCreate()
        store = LocalStore(this, scope)
        repository = Repository(cacheDir, store)
        PushRegistration.initializeCached(this)
        scope.launch {
            store.settings.filter { it.ready }.map { it.user?.id to (it.token != null && it.preferences.enabled) }
                .distinctUntilChanged().collectLatest { (id, enabled) ->
                    com.aznime.app.notifications.BroadcastJob.configure(this@AzNimeApplication, enabled && id != null)
                }
        }
        scope.launch {
            store.settings
                .filter { it.ready }
                .map { it.token }
                .distinctUntilChanged()
                .collectLatest {
                    if (it != null) {
                        runCatching {
                            val preferences = repository.api.preferences()
                            if (store.token == it) store.push(preferences)
                        }
                        runCatching { PushRegistration.refresh(this@AzNimeApplication) }
                    }
                }
        }
    }

    override fun newImageLoader(): ImageLoader =
        ImageLoader.Builder(this).okHttpClient(repository.http).crossfade(false).build()
}
