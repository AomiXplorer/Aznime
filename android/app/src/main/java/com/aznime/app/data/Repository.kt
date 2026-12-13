package com.aznime.app.data

import com.aznime.app.BuildConfig
import com.google.gson.Gson
import java.io.*
import java.util.concurrent.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.*
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import retrofit2.*
import retrofit2.converter.gson.GsonConverterFactory

class Repository(cacheDir: File, val store: LocalStore) {
    val http =
        OkHttpClient.Builder()
            .cache(Cache(File(cacheDir, "api"), 24L * 1024 * 1024))
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .callTimeout(60, TimeUnit.SECONDS)
            .addInterceptor { chain ->
                val b =
                    chain
                        .request()
                        .newBuilder()
                        .header("User-Agent", "AzNime-Android/${BuildConfig.VERSION_NAME}")
                        .header("Accept", "application/json")
                if (chain.request().url.host == BuildConfig.API_BASE_URL.toHttpUrl().host)
                    store.token?.let { b.header("Authorization", "Bearer $it") }
                chain.proceed(b.build())
            }
            .build()
    val api: AzNimeApi =
        Retrofit.Builder()
            .baseUrl(BuildConfig.API_BASE_URL)
            .client(http)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(AzNimeApi::class.java)
    private val locks = ConcurrentHashMap<String, Mutex>()
    private val cache = ConcurrentHashMap<String, Pair<Long, Any>>()

    @Suppress("UNCHECKED_CAST")
    suspend fun <T : Any> cached(key: String, fetch: suspend () -> T): T =
        locks
            .computeIfAbsent(key) { Mutex() }
            .withLock {
                cache[key]
                    ?.takeIf { System.currentTimeMillis() - it.first < 180000 }
                    ?.let {
                        return@withLock it.second as T
                    }
                val value = fetch()
                if (cache.size >= 40) cache.remove(cache.keys.first())
                cache[key] = System.currentTimeMillis() to value
                value
            }

    fun invalidate(key: String) {
        cache.remove(key)
    }

    suspend fun record(e: WatchEpisode, seconds: Long) {
        val id = e.seriesId ?: return
        val item =
            History(
                id,
                e.seriesTitle,
                e.poster,
                e.number,
                e.id,
                e.title,
                System.currentTimeMillis(),
                seconds.coerceAtLeast(0),
            )
        store.record(item)
        if (store.token != null)
            try {
                api.record(item)
            } catch (x: CancellationException) {
                throw x
            } catch (_: Exception) {}
    }

    suspend fun history(): List<History> {
        val local = store.history()
        if (store.token == null) return local
        val result = api.sync(HistoryFeed(local)).items
        store.history(result)
        return result
    }

    suspend fun logout() {
        try {
            if (store.token != null) {
                runCatching { api.unregister(mapOf("installationId" to store.installationId())) }
                api.logout()
            }
        } finally {
            store.logout()
        }
    }
}

fun errorMessage(e: Throwable): String =
    when (e) {
        is HttpException ->
            runCatching {
                    Gson().fromJson(e.response()?.errorBody()?.string(), Map::class.java)["error"]
                        as? String
                }
                .getOrNull()
                ?: when (e.code()) {
                    401 -> "Masuk untuk melanjutkan."
                    403 -> "Server menolak koneksi aplikasi. Coba lagi nanti."
                    429 -> "Terlalu banyak permintaan. Tunggu sebentar."
                    else -> "Layanan sedang tidak tersedia."
                }
        is IOException -> "Koneksi terputus. Periksa jaringan lalu coba lagi."
        else -> "Tidak bisa memuat data. Coba lagi."
    }
