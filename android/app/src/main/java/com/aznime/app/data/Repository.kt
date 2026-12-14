package com.aznime.app.data

import com.aznime.app.BuildConfig
import com.aznime.app.data.sources.*
import com.google.gson.Gson
import java.io.*
import java.util.concurrent.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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
                        .header(
                            "Accept",
                            if (
                                chain.request().url.encodedPath.startsWith("/api/mobile/v1/") &&
                                    !chain.request().url.encodedPath.endsWith("/media")
                            )
                                "application/json"
                            else "*/*",
                        )
                val target = chain.request().url
                if (chain.request().header("Referer") == null) {
                    if (target.host == "nimegami.id" || target.host.endsWith(".berkasdrive.com"))
                        b.header("Referer", "https://nimegami.id/")
                    else if (
                        target.host.endsWith(".hidoristream.online") ||
                            target.host == "hidoristream.online"
                    )
                        b.header("Referer", "https://v10.hidoristream.online/")
                }
                val origin = BuildConfig.API_BASE_URL.toHttpUrl()
                if (
                    target.scheme == origin.scheme &&
                        target.host == origin.host &&
                        target.port == origin.port &&
                        target.encodedPath.startsWith("/api/mobile/v1/")
                )
                    store.token?.let { b.header("Authorization", "Bearer $it") }
                chain.proceed(b.build())
            }
            .build()
    // Metadata requests are bounded; an active video response can last much longer.
    // Media3 manages buffering, retries and cancellation. Keep read/connect timeouts,
    // but do not expire a healthy stream or fill the metadata disk cache with video.
    val mediaHttp = http.newBuilder().callTimeout(0, TimeUnit.MILLISECONDS).cache(null).build()
    val api: AccountApi =
        Retrofit.Builder()
            .baseUrl(BuildConfig.API_BASE_URL)
            .client(http)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(AccountApi::class.java)
    val anime =
        NativeAnimeRepository(
            SourceHttp(http),
            authorize = { number ->
                val parsed = number?.toDoubleOrNull()
                if (parsed == null || parsed > 3) {
                    if (store.token == null)
                        throw SourceException("Episode ini memerlukan login.", 401)
                    api.me() // Validate the session server-side; media still comes directly from
                    // the provider.
                }
            },
        )
    private val locks = Array(32) { Mutex() }
    private val cache = ConcurrentHashMap<String, Pair<Long, Any>>()

    @Suppress("UNCHECKED_CAST")
    suspend fun <T : Any> cached(key: String, ttl: Long = 180000, fetch: suspend () -> T): T =
        locks[(key.hashCode() and Int.MAX_VALUE) % locks.size].withLock {
            cache[key]
                ?.takeIf { System.currentTimeMillis() - it.first < ttl }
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
        if (!store.settings.value.saveHistory) return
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

    suspend fun syncHistory(items: List<History>, expectedOwner: String? = store.settings.value.user?.id): List<History> {
        val session = store.token
        fun checkOwner() {
            if (session == null || expectedOwner == null || store.token != session || store.settings.value.user?.id != expectedOwner)
                throw CancellationException("Akun berubah saat sinkronisasi.")
        }
        checkOwner()
        val batches = withContext(Dispatchers.Default) { historyBatches(items) }
        var result = if (batches.isEmpty()) api.history().items else emptyList()
        checkOwner()
        for (batch in batches) {
            checkOwner()
            result = api.sync(HistoryFeed(batch)).items
            checkOwner()
        }
        return result
    }

    suspend fun history(): List<History> {
        val owner = store.settings.value.user?.id
        val local = store.history(owner ?: "guest")
        if (store.token == null) return local
        val result = syncHistory(local, owner)
        store.history(result, owner ?: "guest")
        return result
    }

    suspend fun logout() {
        try {
            if (store.token != null) {
                runCatching { api.unregister(mapOf("installationId" to store.installationId())) }
                api.logout()
            }
        } finally {
            cache.clear()
            withContext(kotlinx.coroutines.NonCancellable) { store.logout() }
        }
    }
}

fun errorMessage(e: Throwable): String =
    when (e) {
        is SourceException -> e.message ?: "Sumber anime belum tersedia."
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
