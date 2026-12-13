package com.aznime.app.data.sources

import com.aznime.app.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element

class HidoriSource(
    private val http: SourceHttp,
    internal val base: HttpUrl = "https://v10.hidoristream.online/".toHttpUrl(),
) {
    private suspend fun document(url: HttpUrl): Document {
        require(url.host == base.host && url.port == base.port)
        val raw =
            http.text(url, base.toString()) {
                it.host == base.host && it.port == base.port && it.scheme == base.scheme
            }
        return withContext(Dispatchers.Default) { Jsoup.parse(raw, url.toString()) }
    }

    internal fun card(root: Element): AnimeCard? {
        val a = root.selectFirst(".bsx > a") ?: return null
        val id = sourceSlug(a.attr("href"), base) ?: return null
        val title = cleanTitle(a.attr("title").ifBlank { root.textAt(".tt, .eggtitle") })
        if (
            title.isBlank() ||
                Regex("\\b(hentai|erotica|lolicon|shotacon)\\b", RegexOption.IGNORE_CASE)
                    .containsMatchIn(title)
        )
            return null
        val url = base.resolve(a.attr("href")) ?: return null
        return AnimeCard(
            id,
            title,
            picture(root, base),
            root.textAt(".eggtype, .typez").ifBlank { null },
            root.textAt(".status").ifBlank { null },
            root.textAt(".eggepisode, .bt .epx").ifBlank { null },
            if (url.encodedPath.startsWith("/anime/")) "anime" else "episode",
        )
    }

    private fun cards(root: Element) = root.select(".listupd article").mapNotNull(::card)

    internal fun listing(doc: Document, current: Int): CatalogPage {
        val next = doc.selectFirst(".hpage a.r, .pagination a.next")
        return CatalogPage(cards(doc), if (next != null) current + 1 else null)
    }

    suspend fun home(): HomeFeed {
        val doc = document(base)
        val featured =
            doc.select(".slidtop .slide-item").mapNotNull { el ->
                val a =
                    el.selectFirst(".info-left .title a")
                        ?: el.selectFirst(".poster a")
                        ?: return@mapNotNull null
                val id = sourceSlug(a.attr("href"), base) ?: return@mapNotNull null
                val title = cleanTitle(a.text().ifBlank { a.attr("title") })
                if (title.isBlank()) null
                else AnimeCard(id, title, picture(el.selectFirst(".poster") ?: el, base))
            }
        var latest = emptyList<AnimeCard>()
        var completed = emptyList<AnimeCard>()
        for (box in doc.select(".bixbox")) {
            val heading = box.textAt(".releases h1, .releases h2, .releases h3, h3").lowercase()
            if (heading.contains("rilisan terbaru")) latest = cards(box)
            if (heading.contains("complete")) completed = cards(box)
        }
        val popular =
            doc.select(".wpop-weekly li, .wpop-week li, #wpop-weekly li").mapNotNull { el ->
                val a = el.selectFirst("h4 a.series, .leftseries a") ?: return@mapNotNull null
                sourceSlug(a.attr("href"), base)?.let {
                    AnimeCard(it, cleanTitle(a.text()), picture(el, base))
                }
            }
        if (featured.isEmpty() && latest.isEmpty())
            throw SourceException("Beranda sumber berubah atau belum tersedia.")
        return HomeFeed(featured, latest, emptyList(), completed, popular)
    }

    suspend fun catalog(
        page: Int,
        status: String?,
        order: String?,
        genre: String?,
        type: String?,
    ): CatalogPage {
        val u = base.resolve("anime/")!!.newBuilder().addQueryParameter("page", page.toString())
        for ((k, v) in
            listOf("status" to status, "order" to order, "genre[]" to genre, "type" to type)) if (
            !v.isNullOrBlank()
        )
            u.addQueryParameter(k, v)
        return listing(document(u.build()), page)
    }

    suspend fun search(query: String, page: Int): CatalogPage {
        val u =
            (if (page > 1) base.resolve("page/$page/")!! else base)
                .newBuilder()
                .addQueryParameter("s", query)
                .build()
        return listing(document(u), page)
    }

    suspend fun filters(): Map<String, List<FilterOption>> {
        val doc = document(base.resolve("anime/")!!)
        return doc.select(".advancedsearch .filter.dropdown")
            .mapNotNull { box ->
                val key = box.textAt("button").substringBefore(' ').lowercase()
                if (key.isBlank()) null
                else
                    key to
                        box.select("ul li")
                            .mapNotNull { row ->
                                val input = row.selectFirst("input") ?: return@mapNotNull null
                                val label = row.textAt("label")
                                if (label.isBlank()) null
                                else FilterOption(input.attr("value"), label)
                            }
                            .distinctBy { it.value }
            }
            .toMap()
    }

    suspend fun detail(id: String, page: Int): AnimeDetail {
        require(Regex("[a-zA-Z0-9._-]{1,300}").matches(id))
        val doc = document(base.resolve("anime/$id/")!!)
        val title = cleanTitle(doc.textAt("h1.entry-title"))
        if (title.isBlank()) throw SourceException("Detail anime belum tersedia.")
        val info =
            doc.select(".infox .spe span")
                .mapNotNull { el ->
                    val s = el.text()
                    if (!s.contains(':')) null
                    else s.substringBefore(':').trim() to s.substringAfter(':').trim()
                }
                .toMap()
        val genres = doc.select(".genxed a").map { it.text() }.distinct()
        if (genres.any { it.lowercase() in setOf("hentai", "erotica", "lolicon", "shotacon") })
            throw SourceException("Judul ini tidak tersedia dalam katalog anime.")
        var episodes =
            doc.select(".eplister ul li")
                .mapNotNull { el ->
                    val a = el.selectFirst("a") ?: return@mapNotNull null
                    sourceSlug(a.attr("href"), base)?.let {
                        Episode(
                            it,
                            el.textAt(".epl-title").ifBlank { a.text() },
                            el.textAt(".epl-num").ifBlank { episodeNumber(a.text()) },
                        )
                    }
                }
                .distinctBy { it.id }
                .sortedBy { it.number?.toDoubleOrNull() ?: 0.0 }
        if (info["Tipe"].equals("movie", true) && episodes.isEmpty())
            episodes = listOf(Episode(id, title, "1"))
        return AnimeDetail(
            id,
            title,
            picture(doc.selectFirst(".thumb") ?: doc, base),
            doc.textAt(".entry-content[itemprop=description], .synp .entry-content"),
            info["Dirilis"] ?: info["Released"],
            info["Status"],
            info["Tipe"] ?: info["Type"],
            doc.textAt(".rating strong").removePrefix("Rating").trim(),
            genres,
            episodes.size,
            episodes.drop((page - 1) * 50).take(50),
            if (page * 50 < episodes.size) page + 1 else null,
            NativeTitles.dedupe(doc.select(".bixbox .listupd article").mapNotNull(::card)),
        )
    }

    suspend fun episode(id: String, authorize: suspend (String?) -> Unit): WatchEpisode {
        require(Regex("[a-zA-Z0-9._-]{1,300}").matches(id))
        val url = base.resolve("$id/")!!
        val doc = document(url)
        val title = doc.textAt("h1.entry-title")
        if (title.isBlank()) throw SourceException("Episode belum tersedia.")
        val number = episodeNumber(title)
        authorize(number)
        val servers =
            doc.select("select.mirror option[value]")
                .mapNotNull { decodeMirror(it.text(), it.attr("value"), base) }
                .toMutableList()
        if (servers.isEmpty())
            doc.selectFirst("#embed_holder iframe, .player-embed iframe")?.let {
                mediaServer(
                        "Default",
                        absolute(it.attr("src").ifBlank { it.attr("data-src") }, base),
                        base.toString(),
                    )
                    ?.let(servers::add)
            }
        var previous: Episode? = null
        var next: Episode? = null
        var all: Element? = null
        for (a in doc.select(".naveps a[href]")) {
            val ep =
                sourceSlug(a.attr("href"), base)?.let {
                    Episode(it, a.text(), episodeNumber(a.text()))
                } ?: continue
            val t = a.text().lowercase()
            when {
                t.contains("prev") || a.attr("rel") == "prev" -> previous = ep
                t.contains("next") || a.attr("rel") == "next" -> next = ep
                a.attr("href").contains("/anime/") -> all = a
            }
        }
        val series = doc.selectFirst(".headpost a[href*=/anime/], .detpost a[href*=/anime/]") ?: all
        return WatchEpisode(
            id,
            title,
            number,
            sourceSlug(series?.attr("href"), base),
            cleanTitle(series?.text().orEmpty()).ifBlank { cleanTitle(title) },
            servers = servers.distinctBy { it.url }.sortedByDescending { it.native },
            prev = previous,
            next = next,
            webUrl = url.toString(),
        )
    }

    suspend fun schedule(): ScheduleFeed {
        val doc = document(base.resolve("schedule/")!!)
        return ScheduleFeed(
            doc.select(".schedulepage .bixbox, .bixbox").mapNotNull { box ->
                val day = box.textAt(".releases h3, h3")
                val items =
                    box.select(".bsx").mapNotNull { el ->
                        val a = el.selectFirst("a[href]") ?: return@mapNotNull null
                        sourceSlug(a.attr("href"), base)?.let {
                            ScheduleAnime(
                                it,
                                cleanTitle(a.attr("title").ifBlank { el.textAt(".tt") }),
                                picture(el, base),
                                el.textAt(".epx"),
                                el.textAt(".sb"),
                            )
                        }
                    }
                if (day.isBlank() || items.isEmpty()) null else ScheduleDay(day, items)
            }
        )
    }
}
