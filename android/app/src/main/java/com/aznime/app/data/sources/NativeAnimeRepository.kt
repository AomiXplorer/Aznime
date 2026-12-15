package com.aznime.app.data.sources

import com.aznime.app.data.*
import kotlinx.coroutines.*
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.jsoup.Jsoup

/** Anime discovery and extraction run on the device; the account backend is separate. */
class NativeAnimeRepository(
    private val http: SourceHttp,
    private val authorize: suspend (String?) -> Unit,
    hidoriBase: HttpUrl = "https://v10.hidoristream.online/".toHttpUrl(),
    nimegamiBase: HttpUrl = "https://nimegami.id/".toHttpUrl(),
) {
    private val hidori = HidoriSource(http, hidoriBase)
    private val nimegami = NimegamiSource(http, nimegamiBase)

    private fun episodeAlias(episode: Episode, seriesId: String): Episode =
        episode.number?.let { number ->
            episode.copy(
                id = "${seriesId.substringBefore('-')}-ep-${seriesId.substringAfter('-')}-episode-$number"
            )
        } ?: episode

    private suspend fun <T> attempt(block: suspend () -> T): Result<T> =
        try {
            Result.success(block())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }

    suspend fun home(): HomeFeed = coroutineScope {
        val h = async { attempt { hidori.home() } }
        val n = async { withTimeoutOrNull(6000) { attempt { nimegami.catalog(1) }.getOrNull() } }
        val o = async {
            withTimeoutOrNull(10000) {
                attempt { hidori.catalog(1, "ongoing", "update", null, null) }.getOrNull()
            }
        }
        val primary = h.await()
        val secondary = n.await()
        val feed = primary.getOrNull()
        if (feed == null && secondary == null)
            throw primary.exceptionOrNull() ?: SourceException("Sumber anime belum tersedia.")
        val extra = secondary?.items.orEmpty()
        val latest = feed?.latest.orEmpty()
        val series =
            latest
                .map {
                    NativeTitles.key(
                        it.title.replace(
                            Regex("\\s+(?:Episode|Eps?\\.?)\\s*\\d.*$", RegexOption.IGNORE_CASE),
                            "",
                        )
                    )
                }
                .toSet()
        HomeFeed(
            NativeTitles.dedupe(feed?.featured.orEmpty() + extra).take(5),
            (latest + extra.filter { NativeTitles.key(it.title) !in series })
                .distinctBy { it.id }
                .take(24),
            o.await()?.items.orEmpty(),
            feed?.completed.orEmpty(),
            feed?.popular.orEmpty(),
        )
    }

    suspend fun catalog(
        page: Int = 1,
        status: String? = null,
        order: String? = null,
        genre: String? = null,
        type: String? = null,
    ): CatalogPage = coroutineScope {
        require(page in 1..1000000)
        val h = async { attempt { hidori.catalog(page, status, order, genre, type) } }
        val filtered = !status.isNullOrBlank() || !genre.isNullOrBlank() || !type.isNullOrBlank()
        val n = async {
            if (filtered) null
            else withTimeoutOrNull(7000) { attempt { nimegami.catalog(page, order) }.getOrNull() }
        }
        val first = h.await()
        val second = n.await()
        val primary = first.getOrNull()
        if (primary == null && second == null)
            throw first.exceptionOrNull() ?: SourceException("Katalog belum tersedia.")
        CatalogPage(
            NativeTitles.dedupe(primary?.items.orEmpty() + second?.items.orEmpty()),
            if (primary?.nextPage != null || second?.nextPage != null) page + 1 else null,
        )
    }

    suspend fun search(query: String, page: Int = 1): CatalogPage {
        require(page in 1..1000000)
        if (query.isBlank()) return CatalogPage()
        val first = attempt { hidori.search(query.take(100), page) }
        if (first.getOrNull()?.items?.isNotEmpty() == true)
            return first.getOrThrow().let { it.copy(items = NativeTitles.dedupe(it.items)) }
        val second = attempt { nimegami.search(query.take(100), page) }
        if (second.isSuccess) return second.getOrThrow()
        if (first.isSuccess) return first.getOrThrow()
        throw first.exceptionOrNull() ?: second.exceptionOrNull()!!
    }

    suspend fun filters() = hidori.filters()

    suspend fun schedule() = hidori.schedule()

    suspend fun anime(id: String, page: Int = 1): AnimeDetail {
        require(page in 1..1000000)
        val detail =
            if (id.startsWith("nimegami-") || id.startsWith("sanka-") || id.startsWith("anisail-"))
                nimegami.detail("nimegami-" + id.substringAfter('-'), page)
            else hidori.detail(id, page)
        val archived = id.startsWith("nimegami-") || id.startsWith("sanka-") || id.startsWith("anisail-")
        return detail.copy(
            id = id,
            episodes = if (archived) detail.episodes.map { episodeAlias(it, id) } else detail.episodes,
        )
    }

    suspend fun episode(id: String): WatchEpisode {
        val e =
            if (
                id.startsWith("nimegami-ep-") ||
                    id.startsWith("sanka-ep-") ||
                    id.startsWith("anisail-ep-")
            )
                nimegami.episode("nimegami-ep-" + id.substringAfter("-ep-"), authorize)
            else hidori.episode(id, authorize)
        val servers = coroutineScope {
            e.servers
                .map { server ->
                    async {
                        if (server.native || server.url == null) return@async server
                        val u =
                            runCatching { server.url.toHttpUrl() }.getOrNull()
                                ?: return@async server
                        if (u.host != hidori.base.host && !u.host.endsWith(".hidoristream.online"))
                            return@async server
                        try {
                            val html =
                                http.text(u, hidori.base.toString()) {
                                    it.host == u.host && it.scheme == u.scheme && it.port == u.port
                                }
                            val doc = Jsoup.parse(html)
                            val video =
                                doc.selectFirst("video source[src], video[src]")?.attr("src")
                            val jw =
                                doc.select("script")
                                    .firstOrNull {
                                        it.data().contains("jwplayer") &&
                                            it.data().contains("setup")
                                    }
                                    ?.data()
                                    ?.let {
                                        Regex("\\bfile\\s*:\\s*['\"]([^'\"]+)['\"]")
                                            .find(it)
                                            ?.groupValues
                                            ?.get(1)
                                    }
                            mediaServer(server.name, absolute(video ?: jw, u), u.toString(), true)
                                ?: server
                        } catch (x: CancellationException) {
                            throw x
                        } catch (_: Exception) {
                            server
                        }
                    }
                }
                .awaitAll()
        }
        val seriesAlias = Regex("^(nimegami|sanka|anisail)-ep-(.+)-episode-\\d+(?:\\.\\d+)?$")
            .matchEntire(id)?.let { "${it.groupValues[1]}-${it.groupValues[2]}" }
        return e.copy(
            id = id,
            seriesId = seriesAlias ?: e.seriesId,
            prev = e.prev?.let { if (seriesAlias != null) episodeAlias(it, seriesAlias) else it },
            next = e.next?.let { if (seriesAlias != null) episodeAlias(it, seriesAlias) else it },
            servers = servers.distinctBy { it.url }.sortedByDescending { it.native },
        )
    }
}
