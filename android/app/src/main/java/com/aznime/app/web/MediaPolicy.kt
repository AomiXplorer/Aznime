package com.aznime.app.web

import okhttp3.HttpUrl

object MediaPolicy {
    /**
     * Host pemutar yang memasang CSP `frame-ancestors`/X-Frame-Options ke
     * nimegami.id saja. Balasannya diambil aplikasi sendiri supaya header itu
     * tidak ikut, sehingga pemutarnya tetap tampil di dalam pemutar utama.
     */
    private val frameLockedHosts = setOf("workers-anime.berkasdrive.com", "desustream.net")

    fun frameLocked(host: String): Boolean = host.lowercase().removePrefix("www.") in frameLockedHosts

    /** Header untuk bingkai pemutar: tanpa CSP, tanpa X-Frame-Options. */
    fun embedHeaders(mime: String): Map<String, String> = mapOf(
        "Content-Type" to mime,
        "Cache-Control" to "no-store",
        "X-Content-Type-Options" to "nosniff",
    )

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

    /**
     * Rentang byte yang diminta pemutar media, sudah dinormalkan.
     *
     * `bytes=a-b`, `bytes=a-`, atau `bytes=-n`. Rentang ganda ditolak karena
     * tidak pernah dipakai pemutar media dan tidak bisa dijawab satu aliran.
     * `start` null berarti rentang akhiran, `end` null berarti sampai akhir.
     */
    data class ByteRange(val header: String, val start: Long?, val end: Long?)

    fun parseRange(input: String?): ByteRange {
        val value = input?.trim().orEmpty().ifEmpty { "bytes=0-" }
        val match = requireNotNull(Regex("bytes=(\\d*)-(\\d*)").matchEntire(value)) { "Rentang video tidak valid." }
        val (rawStart, rawEnd) = match.destructured
        require(rawStart.isNotEmpty() || rawEnd.isNotEmpty()) { "Rentang video tidak valid." }
        if (rawStart.isEmpty()) {
            val suffix = requireNotNull(rawEnd.toLongOrNull()) { "Rentang video tidak valid." }
            require(suffix > 0) { "Rentang video tidak valid." }
            return ByteRange("bytes=-$suffix", null, null)
        }
        val start = requireNotNull(rawStart.toLongOrNull()) { "Rentang video tidak valid." }
        require(start >= 0) { "Rentang video tidak valid." }
        if (rawEnd.isEmpty()) return ByteRange("bytes=$start-", start, null)
        val end = requireNotNull(rawEnd.toLongOrNull()) { "Rentang video tidak valid." }
        require(end >= start) { "Rentang video tidak valid." }
        return ByteRange("bytes=$start-$end", start, end)
    }

    /**
     * Rentang diteruskan apa adanya ke sumber.
     *
     * Dulu setiap balasan dipotong 4 MB, jadi berkas BerkasDrive 138 MB butuh
     * puluhan permintaan berurutan. Setiap permintaan menambah satu perjalanan
     * pulang-pergi lewat jembatan WebView, dan pemutaran tersendat terus.
     */
    fun range(input: String?): String = parseRange(input).header
}
