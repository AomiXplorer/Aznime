package com.aznime.app.data.sources

import com.aznime.app.data.*
import java.text.Normalizer
import java.util.Base64
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.jsoup.Jsoup
import org.jsoup.nodes.Element

internal fun Element.textAt(selector: String) = selectFirst(selector)?.text()?.trim().orEmpty()

internal fun absolute(raw: String?, base: HttpUrl): String? {
    if (
        raw.isNullOrBlank() ||
            raw.startsWith("data:") ||
            raw.startsWith("javascript:") ||
            raw.startsWith('$')
    )
        return null
    val url = base.resolve(raw.trim()) ?: return null
    if (url.username.isNotEmpty() || url.password.isNotEmpty()) return null
    return url.toString()
}

internal fun picture(root: Element, base: HttpUrl): String? {
    val image =
        root.select("img").firstOrNull { it.parents().none { p -> p.tagName() == "noscript" } }
    for (key in listOf("data-src", "data-lazy-src", "src")) absolute(image?.attr(key), base)?.let {
        val u = it.toHttpUrl()
        return if (u.encodedPath == "/_next/image") absolute(u.queryParameter("url"), base) else it
    }
    root.selectFirst("noscript")?.html()?.let { raw ->
        return absolute(Jsoup.parse(raw).selectFirst("img")?.attr("src"), base)
    }
    return null
}

internal fun sourceSlug(raw: String?, base: HttpUrl): String? =
    absolute(raw, base)?.toHttpUrl()?.let { u ->
        if (u.host != base.host || u.port != base.port) null
        else
            u.pathSegments
                .lastOrNull { it.isNotBlank() }
                ?.takeIf { Regex("[a-zA-Z0-9._-]{1,300}").matches(it) }
    }

internal fun cleanTitle(raw: String) =
    raw.replace(Regex("\\s+"), " ")
        .trim()
        .replace(Regex("^(?:batch|full batch|batch anime)\\s+", RegexOption.IGNORE_CASE), "")
        .replace(
            Regex(
                "\\s*[-–—|]?\\s*(?:subtitle(?: bahasa)? indonesia|sub indo)\\s*$",
                RegexOption.IGNORE_CASE,
            ),
            "",
        )
        .trim()

internal fun episodeNumber(title: String): String? =
    Regex("(?:episode|eps?\\.?)[\\s:-]*(\\d+(?:\\.\\d+)?)", RegexOption.IGNORE_CASE)
        .find(title)
        ?.groupValues
        ?.get(1)

object NativeTitles {
    fun key(raw: String): String {
        var s =
            Normalizer.normalize(cleanTitle(raw), Normalizer.Form.NFKD)
                .replace(Regex("\\p{M}"), "")
                .lowercase()
                .replace(Regex("\\[[^\\]]*\\]"), " ")
                .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
        val noise =
            listOf(
                "subtitle bahasa indonesia",
                "subtitle indonesia",
                "subtitle indo",
                "sub indonesia",
                "sub indonesian",
                "sub indo",
                "batch",
                "lengkap",
                "uncensored",
                "uncut",
                "blu ray",
                "bluray",
                "bd",
                "web dl",
                "webdl",
                "web rip",
                "webrip",
                "softsub",
                "hardsub",
                "multi sub",
                "2160p",
                "1080p",
                "720p",
                "540p",
                "480p",
                "4k",
                "fhd",
            )
        val pattern = Regex("\\b(?:" + noise.joinToString("|") { Regex.escape(it) } + ")\\b")
        repeat(4) { s = s.replace(pattern, " ") }
        for ((roman, number) in
            mapOf(
                "ii" to 2,
                "iii" to 3,
                "iv" to 4,
                "vi" to 6,
                "vii" to 7,
                "viii" to 8,
                "ix" to 9,
                "xi" to 11,
                "xii" to 12,
            )) s = s.replace(Regex("\\b$roman\\b"), number.toString())
        s =
            s.replace(Regex("\\b(\\d+)(?:st|nd|rd|th) season\\b"), "season $1")
                .replace(Regex("\\bseason\\s+1\\b"), " ")
                .replace(Regex("\\bseason\\s+(\\d+)\\b"), "$1")
                .replace(Regex("([a-z])\\1+"), "$1")
                .replace(Regex("^the\\s+"), "")
        return s.replace(Regex("\\s+"), " ").trim()
    }

    fun dedupe(items: List<AnimeCard>): List<AnimeCard> {
        val result = linkedMapOf<String, AnimeCard>()
        for (item in items.filter { !it.id.isNullOrBlank() && it.title.isNotBlank() }) {
            val k = key(item.title)
            val old = result[k]
            if (
                old == null ||
                    (old.id!!.startsWith("nimegami-") && !item.id!!.startsWith("nimegami-"))
            )
                result[k] = item
        }
        return result.values.toList()
    }
}

internal fun mediaServer(
    name: String,
    url: String?,
    referer: String,
    forceVideo: Boolean = false,
): VideoServer? {
    val safe = absolute(url, referer.toHttpUrl()) ?: return null
    val path = safe.toHttpUrl().encodedPath.lowercase()
    val type =
        when {
            path.endsWith(".m3u8") -> "hls"
            path.endsWith(".mpd") -> "dash"
            path.endsWith(".mp4") || path.endsWith(".webm") || forceVideo -> "video"
            else -> "iframe"
        }
    return VideoServer(name, type, safe, type != "iframe", headers = mapOf("Referer" to referer))
}

internal fun decodeMirror(name: String, encoded: String, base: HttpUrl): VideoServer? {
    val html =
        runCatching { String(Base64.getDecoder().decode(encoded), Charsets.UTF_8) }
            .getOrDefault(encoded)
    val doc = Jsoup.parse(html)
    val video = doc.selectFirst("video source[src], video[src]")?.attr("src")
    if (!video.isNullOrBlank())
        return mediaServer(name, absolute(video, base), base.toString(), true)
    val frame = doc.selectFirst("iframe[src], iframe[data-src]") ?: return null
    return mediaServer(
        name,
        absolute(frame.attr("src").ifBlank { frame.attr("data-src") }, base),
        base.toString(),
    )
}
