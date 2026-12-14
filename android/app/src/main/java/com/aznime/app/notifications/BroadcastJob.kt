package com.aznime.app.notifications

import android.app.job.*
import android.content.ComponentName
import com.aznime.app.AzNimeApplication
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Periodic delivery when a device has no push transport. Android controls the exact schedule. */
class BroadcastJob : JobService() {
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val app = application as AzNimeApplication
        work = app.scope.launch(Dispatchers.Main) {
            try { sync(app) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* Retry at the next scheduled interval. */ }
            if (isActive) jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        return false
    }

    companion object {
        private const val ID = 17103
        private val lock = Mutex()
        fun configure(app: AzNimeApplication, enabled: Boolean) {
            val jobs = app.getSystemService(JobScheduler::class.java)
            if (!enabled) { jobs.cancel(ID); return }
            if (jobs.getPendingJob(ID) == null) {
                jobs.schedule(JobInfo.Builder(ID, ComponentName(app, BroadcastJob::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(15 * 60_000L).build())
            }
            app.scope.launch { runCatching { sync(app) } }
        }

        suspend fun sync(app: AzNimeApplication) = withContext(Dispatchers.IO) {
            lock.withLock {
                val state = app.store.settings.first { it.ready }
                val owner = state.user?.id ?: return@withLock
                if (state.token == null || !state.preferences.enabled) return@withLock
                val items = app.repository.api.broadcasts()
                for (item in items.asReversed()) {
                    val current = app.store.settings.value
                    if (current.token != state.token || current.user?.id != owner || !current.preferences.enabled) break
                    val allowed = when (item.category) {
                        "announcements" -> current.preferences.announcements
                        "updates" -> current.preferences.updates
                        else -> false
                    }
                    if (allowed && item.path == "/" && app.store.addInbox(item, owner) && app.store.token == state.token)
                        app.show(item)
                }
            }
        }
    }
}
