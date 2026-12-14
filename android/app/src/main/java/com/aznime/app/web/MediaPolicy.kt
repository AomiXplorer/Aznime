package com.aznime.app.web

import okhttp3.HttpUrl

object MediaPolicy {
    private val posterHosts = setOf("nekopoi.care", "www.nekopoi.care", "mangasusuku.com", "www.mangasusuku.com")

    fun canRelayPoster(url: HttpUrl) = url.isHttps && url.host in posterHosts &&
        url.port == 443 && url.username.isEmpty() && url.password.isEmpty() &&
        url.encodedPath.substringAfterLast('.').lowercase() in setOf("jpg", "jpeg", "png", "webp", "avif", "gif")

    fun referer(host: String): String? = when (host) {
        "nekopoi.care", "www.nekopoi.care" -> "https://nekopoi.care/"
        "webtoon-phinf.pstatic.net" -> "https://m.webtoons.com/"
        "thumbnail.komiku.org", "komiku.org", "img.komiku.org", "image1.komiku.to", "image2.komiku.to" -> "https://komiku.org/"
        "v10.hidoristream.online", "hidoristream.online" -> "https://v10.hidoristream.online/"
        "mangasusuku.com", "www.mangasusuku.com" -> "https://mangasusuku.com/"
        else -> null
    }

    fun thumbnail(url: HttpUrl, width: Int?, height: Int?): HttpUrl {
        if (url.host != "thumbnail.komiku.org" || width == null || height == null) return url
        return url.newBuilder().setQueryParameter("resize", "${width.coerceIn(64, 1920)},${height.coerceIn(64, 1920)}").build()
    }

    fun range(input: String?): String {
        val match = requireNotNull(Regex("bytes=(\\d+)-(\\d*)").matchEntire(input ?: "bytes=0-"))
        val start = match.groupValues[1].toLong()
        val limit = Math.addExact(start, 4L * 1024 * 1024 - 1)
        val end = match.groupValues[2].ifEmpty { limit.toString() }.toLong()
        require(end >= start)
        return "bytes=$start-${minOf(end, limit)}"
    }
}
