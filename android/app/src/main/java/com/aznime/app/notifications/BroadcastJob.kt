package com.aznime.app.notifications

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import com.aznime.app.AzNimeApplication
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class BroadcastJob : JobService() {
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val app = application as AzNimeApplication
        work = app.scope.launch(Dispatchers.Main) {
            try {
                sync(app)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {}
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
            if (!enabled) {
                jobs.cancel(ID)
                return
            }
            if (jobs.getPendingJob(ID) == null) {
                jobs.schedule(
                    JobInfo.Builder(ID, ComponentName(app, BroadcastJob::class.java))
                        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                        .setPersisted(true)
                        .setPeriodic(15 * 60_000L)
                        .build()
                )
            }
            app.scope.launch { runCatching { sync(app) } }
        }

        suspend fun sync(app: AzNimeApplication) = withContext(Dispatchers.IO) {
            lock.withLock {
                val state = app.store.settings.first { it.ready }
                val owner = state.user?.id ?: return@withLock
                if (state.token == null) return@withLock
                val items = app.repository.api.broadcasts()
                for (item in items.asReversed()) {
                    val current = app.store.settings.value
                    if (current.token != state.token || current.user?.id != owner) break
                    if (item.path != "/") continue
                    val split = splitImage(item.body)
                    val entry = item.copy(body = split.first, image = item.image ?: split.second)
                    app.store.addInbox(entry, owner)
                    if (app.store.token == state.token) app.show(entry)
                }
            }
        }
    }
}
