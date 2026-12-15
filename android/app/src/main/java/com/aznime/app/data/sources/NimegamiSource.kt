package com.aznime.app.data.sources

import com.aznime.app.data.*
import com.google.gson.*
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import org.jsoup.parser.Parser

internal data class NimegamiPage(val detail: AnimeDetail, val links: List<JsonObject>)

class NimegamiSource(
    private val http: SourceHttp,
    internal val base: HttpUrl = "https://nimegami.id/".toHttpUrl(),
) {
    private val details = ConcurrentHashMap<String, Pair<Long, NimegamiPage>>()
    private val locks = Array(16) { Mutex() }
    private val sitemapLock = Mutex()
    private var index: Pair<Long, List<String>>? = null

    private fun permitted(u: HttpUrl, player: Boolean = false): Boolean {
        if (
            u.host != base.host ||
                u.port != base.port ||
                u.scheme != base.scheme ||
                u.username.isNotEmpty()
        )
            return false
        if (u.queryParameterNames.any { it == "q" || it == "s" }) return false
        val path = u.encodedPath
        if (
            player &&
                u.query == null &&
                Regex(
                        "^/[a-z0-9][a-z0-9-]*/streaming/(?:\\d+(?:\\.\\d+)?|movie)/(?:\\d{3,4}p|original)/[a-f0-9]{12,64}/$",
                        RegexOption.IGNORE_CASE,
                    )
                    .matches(path)
        )
            return true
        return !Regex(
                "^/(?:admin|api|login|akun|bookmark|history|demo|media)(?:/|$)|/(?:download|streaming|karakter)(?:/|$)",
                RegexOption.IGNORE_CASE,
            )
            .containsMatchIn(path)
    }

    private suspend fun document(u: HttpUrl, player: Boolean = false): Document {
        if (!permitted(u, player)) throw SourceException("Rute sumber Nimegami tidak didukung.")
        val raw = http.text(u, base.toString()) { permitted(it, player) }
        return withContext(Dispatchers.Default) { streamedDocument(raw, u.toString()) }
    }

    internal fun streamedDocument(raw: String, url: String): Document {
        val doc = Jsoup.parse(raw, url)
        // Reassemble public server-rendered fragments without executing JavaScript.
        val move =
            Regex(
                "\\$(RS|RC)\\(\"([BSP]:[a-z0-9]+)\",\"([BSP]:[a-z0-9]+)\"\\)",
                RegexOption.IGNORE_CASE,
            )
        for (m in move.findAll(raw).take(500)) {
            val first = m.groupValues[1] == "RS"
            val source = doc.getElementById(m.groupValues[if (first) 2 else 3]) ?: continue
            val target = doc.getElementById(m.groupValues[if (first) 3 else 2]) ?: continue
            if (source === target || target.parent() == null) continue
            for (node in source.childNodes().toList()) target.before(node)
            target.remove()
            source.remove()
        }
        return doc
    }

    internal fun flight(doc: Document): List<JsonElement> {
        val chunks = StringBuilder()
        val marker = "self.__next_f.push("
        for (script in doc.select("script")) {
            val text = script.data()
            var position = 0
            while (true) {
                val at = text.indexOf(marker, position)
                if (at < 0) break
                val start = at + marker.length
                var depth = 0
                var quoted = false
                var escaped = false
                var end = -1
                for (i in start until text.length) {
                    val c = text[i]
                    if (quoted) {
                        if (escaped) escaped = false
                        else if (c == '\\') escaped = true else if (c == '"') quoted = false
                    } else
                        when (c) {
                            '"' -> quoted = true
                            '[',
                            '{' -> depth++
                            ']',
                            '}' -> {
                                depth--
                                if (depth == 0) {
                                    end = i + 1
                                    break
                                }
                            }
                        }
                }
                if (end < 0) break
                runCatching { JsonParser.parseString(text.substring(start, end)).asJsonArray }
                    .getOrNull()
                    ?.let { a ->
                        if (a.size() >= 2 && a[0].asString == "1" && a[1].isJsonPrimitive)
                            chunks.append(a[1].asString)
                    }
                position = end
            }
        }
        return chunks
            .toString()
            .lineSequence()
            .mapNotNull { row ->
                if (!Regex("^[a-f0-9]+:.*", RegexOption.IGNORE_CASE).matches(row)) null
                else runCatching { JsonParser.parseString(row.substringAfter(':')) }.getOrNull()
            }
            .toList()
    }

    private fun walk(value: JsonElement, depth: Int = 0, onObject: (JsonObject) -> Unit) {
        if (depth > 45) return
        when {
            value.isJsonObject -> {
                val o = value.asJsonObject
                onObject(o)
                for ((_, v) in o.entrySet()) walk(v, depth + 1, onObject)
            }
            value.isJsonArray -> value.asJsonArray.forEach { walk(it, depth + 1, onObject) }
        }
    }

    internal fun listing(doc: Document, page: Int): CatalogPage {
        val items =
            doc.select("article.anime-card").mapNotNull { card ->
                val a = card.selectFirst(".card-title, a[href]") ?: return@mapNotNull null
                val slug = sourceSlug(a.attr("href"), base) ?: return@mapNotNull null
                val title = cleanTitle(a.text())
                if (title.isBlank()) null
                else
                    AnimeCard(
                        "nimegami-$slug",
                        title,
                        picture(card, base),
                        card.textAt(".format-badge").ifBlank { null },
                        card.textAt(".ongoing-badge").ifBlank { null },
                        card.textAt(".card-last-episode strong").ifBlank { null },
                    )
            }
        val next =
            doc.select(".pagination a[href]").any {
                Regex("berikutnya|next", RegexOption.IGNORE_CASE)
                    .containsMatchIn(it.attr("aria-label"))
            }
        return CatalogPage(NativeTitles.dedupe(items), if (next) page + 1 else null)
    }

    suspend fun catalog(page: Int, order: String? = null): CatalogPage {
        val u =
            base
                .resolve("anime/")!!
                .newBuilder()
                .addQueryParameter("sort", if (order == "popular") "popular" else "updated")
                .addQueryParameter("page", page.toString())
                .build()
        val parsed = listing(document(u), page)
        if (page == 1 && parsed.items.isEmpty())
            throw SourceException("Katalog Nimegami belum tersedia.")
        return parsed
    }

    private suspend fun slugs(): List<String> =
        sitemapLock.withLock {
            index
                ?.takeIf { System.currentTimeMillis() - it.first < 3600000 }
                ?.let {
                    return@withLock it.second
                }
            val xml = http.text(base.resolve("sitemap.xml")!!, base.toString()) { permitted(it) }
            val values =
                Jsoup.parse(xml, "", Parser.xmlParser())
                    .select("loc")
                    .mapNotNull { node ->
                        val u = base.resolve(node.text()) ?: return@mapNotNull null
                        if (
                            u.host != base.host ||
                                u.pathSegments.filter { it.isNotBlank() }.size != 1
                        )
                            null
                        else
                            u.pathSegments.first().takeIf {
                                Regex("[a-z0-9][a-z0-9-]*-sub-indo(?:-\\d+)?").matches(it)
                            }
                    }
                    .distinct()
            if (values.isEmpty()) throw SourceException("Indeks Nimegami belum tersedia.")
            index = System.currentTimeMillis() to values
            values
        }

    private fun slugTitle(slug: String) =
        slug.replace(Regex("-sub-indo(?:-\\d+)?$"), "").replace('-', ' ')

    private suspend fun canonical(input: String): String {
        val clean = input.removePrefix("samehadaku--").removePrefix("shd--")
        require(Regex("[a-z0-9][a-z0-9-]{0,199}", RegexOption.IGNORE_CASE).matches(clean))
        if (Regex("-sub-indo(?:-\\d+)?$").containsMatchIn(clean)) return clean
        val key = NativeTitles.key(clean.replace(Regex("-\\d+$"), "").replace('-', ' '))
        val matches = slugs().filter { NativeTitles.key(slugTitle(it)) == key }
        if (matches.size != 1)
            throw SourceException("Judul lama belum ditemukan di sumber Nimegami.", 404)
        return matches.single()
    }

    private fun JsonObject.string(key: String): String? =
        get(key)
            ?.takeIf { it.isJsonPrimitive }
            ?.asString
            ?.takeIf { it != "\$undefined" && it.isNotBlank() }

    internal fun parseDetail(doc: Document, slug: String): NimegamiPage {
        val page = doc.selectFirst(".post-page") ?: doc
        val raw = page.textAt("h1")
        if (raw.isBlank()) throw SourceException("Detail Nimegami berubah atau belum tersedia.")
        val metadata = linkedMapOf<String, String>()
        for (dl in page.select("dl")) for (group in dl.children()) {
            val key = group.textAt("dt")
            val value = group.textAt("dd")
            if (key.isNotBlank() && value.isNotBlank()) metadata.putIfAbsent(key, value)
        }
        val genres = page.select(".post-genres a").map { it.text() }.distinct()
        if (genres.any { it.lowercase() in setOf("hentai", "erotica", "lolicon", "shotacon") })
            throw SourceException("Judul ini tidak tersedia dalam katalog anime.")
        val links = linkedMapOf<String, JsonObject>()
        val episodes = linkedMapOf<String, Episode>()
        for (record in flight(doc)) walk(record) { obj ->
            (obj.get("links") as? JsonArray)?.forEach { el ->
                if (el.isJsonObject) {
                    val link = el.asJsonObject
                    if (link.string("url") != null || link.string("playUrl") != null)
                        links.putIfAbsent(
                            listOf("kind", "id", "url", "playUrl").joinToString("|") {
                                link.string(it).orEmpty()
                            },
                            link,
                        )
                }
            }
            (obj.get("episodeInfo") as? JsonArray)?.forEach { el ->
                if (el.isJsonObject) {
                    val ep = el.asJsonObject
                    val number = ep.string("number")
                    if (
                        (ep.string("type") ?: "episode") == "episode" &&
                            number != null &&
                            Regex("\\d+(?:\\.\\d+)?").matches(number)
                    )
                        episodes[number] =
                            Episode(
                                "nimegami-ep-$slug-episode-$number",
                                ep.string("title") ?: "Episode $number",
                                number,
                            )
                }
            }
        }
        for (link in links.values) {
            val number = link.string("episode") ?: continue
            if (
                link.string("kind") == "episode" &&
                    (link.string("episodeType") ?: "episode") == "episode" &&
                    Regex("\\d+(?:\\.\\d+)?").matches(number)
            )
                episodes.putIfAbsent(
                    number,
                    Episode("nimegami-ep-$slug-episode-$number", "Episode $number", number),
                )
        }
        val type = metadata["Tipe"]
        if (
            episodes.isEmpty() &&
                Regex("movie|film", RegexOption.IGNORE_CASE).containsMatchIn(type.orEmpty()) &&
                links.values.any { it.string("mode") == "embed" }
        )
            episodes["1"] = Episode("nimegami-ep-$slug-episode-1", cleanTitle(raw), "1")
        val ordered = episodes.values.sortedBy { it.number?.toDoubleOrNull() ?: 0.0 }
        val title =
            cleanTitle(
                metadata["Judul"]
                    ?: raw.replace(Regex("^Nonton\\s+", RegexOption.IGNORE_CASE), "")
                        .replace(Regex("\\s+Episode\\s+\\d.*$", RegexOption.IGNORE_CASE), "")
            )
        val detail =
            AnimeDetail(
                "nimegami-$slug",
                title,
                picture(page.selectFirst(".detail-poster") ?: page, base),
                page.textAt(".synopsis-block p"),
                Regex("(?:19|20)\\d{2}")
                    .find((metadata["Musim"] ?: metadata["Mulai tayang"]).orEmpty())
                    ?.value,
                metadata["Status"],
                type,
                page.textAt(".detail-score"),
                genres,
                ordered.size,
                ordered,
                recommendations = listing(doc, 1).items.filter { it.id != "nimegami-$slug" },
            )
        return NimegamiPage(detail, links.values.toList())
    }

    private suspend fun full(input: String): NimegamiPage {
        val slug = canonical(input)
        return locks[(slug.hashCode() and Int.MAX_VALUE) % locks.size].withLock {
            details[slug]
                ?.takeIf { System.currentTimeMillis() - it.first < 180000 }
                ?.let {
                    return@withLock it.second
                }
            val parsed = parseDetail(document(base.resolve("$slug/")!!), slug)
            if (details.size >= 8) details.remove(details.keys.first())
            details[slug] = System.currentTimeMillis() to parsed
            parsed
        }
    }

    suspend fun detail(id: String, page: Int): AnimeDetail {
        val d = full(id.removePrefix("nimegami-")).detail
        return d.copy(
            episodes = d.episodes.drop((page - 1) * 50).take(50),
            nextPage = if (page * 50 < d.episodes.size) page + 1 else null,
        )
    }

    suspend fun search(query: String, page: Int): CatalogPage {
        val terms = NativeTitles.key(query).split(' ').filter { it.isNotBlank() }
        if (terms.isEmpty()) return CatalogPage()
        val all =
            slugs().filter { slug ->
                val title = NativeTitles.key(slugTitle(slug))
                terms.all { title.contains(it) }
            }
        val selected = all.drop((page - 1) * 6).take(6)
        val result = coroutineScope {
            selected
                .map { slug -> async { runCatching { full(slug).detail }.getOrNull() } }
                .awaitAll()
                .filterNotNull()
        }
        return CatalogPage(
            result.map { AnimeCard(it.id, it.title, it.poster, it.type, it.status) },
            if (page * 6 < all.size) page + 1 else null,
        )
    }

    suspend fun episode(id: String, authorize: suspend (String?) -> Unit): WatchEpisode {
        val match =
            Regex("^nimegami-ep-(.+)-episode-(\\d+(?:\\.\\d+)?)$").matchEntire(id)
                ?: throw SourceException("ID episode tidak valid.")
        val number = match.groupValues[2]
        authorize(number)
        val p = full(match.groupValues[1])
        val d = p.detail
        val slug = d.id.removePrefix("nimegami-")
        val at = d.episodes.indexOfFirst { it.number?.toDoubleOrNull() == number.toDoubleOrNull() }
        if (at < 0) throw SourceException("Episode tidak ditemukan.", 404)
        val eligible =
            p.links.filter { link ->
                val ep = link.string("episode")
                (ep == null && d.episodes.size <= 1 ||
                    ep?.toDoubleOrNull() == number.toDoubleOrNull()) &&
                    ((link.string("episodeType") ?: "episode") == "episode" ||
                        d.type.equals("movie", true))
            }
        val frames =
            eligible.mapNotNull { link ->
                if (link.string("mode") != "embed") return@mapNotNull null
                val url = absolute(link.string("playUrl"), base) ?: return@mapNotNull null
                if (url.toHttpUrl().host == base.host) return@mapNotNull null
                mediaServer(
                    listOfNotNull(link.string("provider"), link.string("quality"))
                        .joinToString(" "),
                    url,
                    base.toString(),
                )
            }
        val players =
            eligible
                .filter {
                    (it.string("provider") ?: it.string("label"))
                        .orEmpty()
                        .startsWith("BerkasDrive", true) && it.string("kind") == "episode"
                }
                .mapNotNull { link ->
                    val u =
                        base.resolve(link.string("playUrl") ?: return@mapNotNull null)
                            ?: return@mapNotNull null
                    if (
                        !permitted(u, true) ||
                            (!u.encodedPath.startsWith("/$slug/streaming/") ||
                                u.pathSegments.getOrNull(2)?.toDoubleOrNull() !=
                                    number.toDoubleOrNull())
                    )
                        null
                    else u to link.string("quality")
                }
                .distinctBy { it.first }
                .take(6)
        val direct = coroutineScope {
            players
                .map { (u, quality) ->
                    async {
                        try {
                            val html = document(u, true)
                            val raw =
                                html.selectFirst("[data-src][data-media-id]")?.attr("data-src")
                            val media = raw?.let { runCatching { it.toHttpUrl() }.getOrNull() }
                            if (
                                media == null ||
                                    media.scheme != "https" ||
                                    media.host != "stream-stor.berkasdrive.com" ||
                                    media.port != 443 ||
                                    !Regex("/v/[A-Za-z0-9._-]+").matches(media.encodedPath)
                            )
                                null
                            else
                                mediaServer(
                                    "BerkasDrive ${quality?:"Original"}",
                                    media.toString(),
                                    base.toString(),
                                    true,
                                )
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            null
                        }
                    }
                }
                .awaitAll()
                .filterNotNull()
        }
        return WatchEpisode(
            id,
            d.episodes[at].title,
            number,
            d.id,
            d.title,
            d.poster,
            (direct + frames).distinctBy { it.url }.sortedByDescending { it.native },
            d.episodes.getOrNull(at - 1),
            d.episodes.getOrNull(at + 1),
            base.resolve("$slug/")!!.toString(),
        )
    }
}
