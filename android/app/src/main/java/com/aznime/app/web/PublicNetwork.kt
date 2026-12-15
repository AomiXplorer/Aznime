package com.aznime.app.web

import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.net.InetAddress
import java.util.concurrent.TimeUnit
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.RequestBody.Companion.toRequestBody

/** Separate public transport: deliberately has no session interceptor or account cookie jar. */
class PublicNetwork(posterCache: Cache) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(45, TimeUnit.SECONDS)
        .callTimeout(90, TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false)
        .dns(object : Dns { override fun lookup(hostname: String): List<InetAddress> = Dns.SYSTEM.lookup(hostname).also { addresses ->
            require(addresses.isNotEmpty() && addresses.none { privateAddress(it) }) { "Alamat jaringan tidak diizinkan." }
        } }).build()

    // Keep the socket idle timeout, but do not expire a healthy media transfer.
    private val streaming = client.newBuilder().callTimeout(0, TimeUnit.SECONDS).build()
    private val posters = client.newBuilder().cache(posterCache).build()
    /* Di luar folder Cache OkHttp: DiskLruCache menghapus seluruh isi folder
       cache-nya saat jurnalnya hilang, dan poster tidak boleh ikut terhapus. */
    private val posterDir = java.io.File(posterCache.directory.parentFile ?: posterCache.directory, "poster-bytes-v1").apply { mkdirs() }
    /* Ekor berkas disimpan di disk juga: menonton ulang, melanjutkan, atau
       berganti kualitas tidak perlu mengunduh 1 MB yang sama lagi. */
    private val tailDir = java.io.File(posterCache.directory.parentFile ?: posterCache.directory, "media-tails-v1").apply { mkdirs() }
    /* Rute mana yang berhasil terakhir kali, per host, supaya poster berikutnya
       tidak mengulang rute yang sudah gagal. */
    private val directWins = java.util.concurrent.ConcurrentHashMap<String, Long>()
    /* Berkas BerkasDrive menaruh atom `moov` di AKHIR berkas, jadi pemutar
       selalu meminta ujung berkas sebelum bisa menampilkan satu frame. Potongan
       ekor disimpan di memori supaya permintaan itu tidak perlu menunggu
       jaringan lagi. */
    private class Tail(val start: Long, val total: Long, val bytes: ByteArray, val until: Long)
    private val tails = object : java.util.LinkedHashMap<String, Tail>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Tail>) = size > 4
    }
    private val warming = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    /** Ukuran berkas yang sudah diketahui dari header Content-Range. */
    private val totals = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val warmLatches = java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.CountDownLatch>()
    /** Cookie per host pemutar pihak ketiga, hanya di memori. */
    private val embedCookies = java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.ConcurrentHashMap<String, String>>()
    private val posterHeaders = mapOf("Cache-Control" to "private, max-age=${POSTER_TTL / 1000}", "X-Content-Type-Options" to "nosniff")
    companion object {
        private const val HTML_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"
        private const val IMAGE_ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
        private const val ACCEPT_LANGUAGE = "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7"
        private const val BROWSER_UA = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"
        private const val BERKAS_HOST = "stream-stor.berkasdrive.com"

        private const val TAIL_BYTES = 1024L * 1024
        private const val TAIL_TTL = 30L * 60 * 1000
        /** Batas tunggu pemanasan ekor yang sedang berjalan. */
        private const val TAIL_WAIT_MS = 6000L
        private const val TAIL_FILES = 8
        private const val POSTER_TTL = 7L * 24 * 60 * 60 * 1000
        private const val MAX_POSTER = 4 * 1024 * 1024
        private const val RELAY_ONLY_WINDOW = 30L * 60 * 1000
        private val RELAY_HOSTS = listOf("relay.aznime.com", "aznime.com")
        @Volatile private var disk: Cache? = null
        @Synchronized fun posterCache(dir: java.io.File): Cache =
            disk ?: Cache(java.io.File(dir, "public-posters-v1"), 48L * 1024 * 1024).also { disk = it }

        fun privateAddress(ip: InetAddress): Boolean {
            if (ip.isAnyLocalAddress || ip.isLoopbackAddress || ip.isLinkLocalAddress || ip.isSiteLocalAddress || ip.isMulticastAddress) return true
            val bytes = ip.address
            if (bytes.size == 16 && (bytes[0].toInt() and 0xfe) == 0xfc) return true
            if (bytes.size == 4) {
                val a = bytes[0].toInt() and 255; val b = bytes[1].toInt() and 255
                if (a == 0 || a == 127 || a >= 224 || a == 100 && b in 64..127 || a == 169 && b == 254) return true
            }
            return false
        }
        fun url(value: String): HttpUrl {
            val u = value.toHttpUrlOrNull() ?: error("Alamat sumber tidak valid.")
            require(u.isHttps && u.port == 443 && u.username.isEmpty() && u.password.isEmpty())
            val host = u.host.lowercase()
            require(host != "localhost" && !host.endsWith(".local") && !host.endsWith(".internal"))
            require(host != "aznime.com" && !host.endsWith(".aznime.com") && host != "aznime.web.id" && !host.endsWith(".vercel.app") && !host.endsWith(".supabase.co") && !host.endsWith(".upstash.io") && host != "appassets.androidplatform.net")
            return u
        }
    }
    fun frameable(host: String): Boolean = MediaPolicy.frameLocked(host)

    /**
     * Ambil halaman pemutar pihak ketiga untuk ditampilkan sebagai iframe.
     * Cookie host itu disimpan di memori supaya rangkaian permintaan di dalam
     * pemutarnya tetap satu sesi, dan header pembatas bingkai dibuang.
     */
    fun embedFrame(value: String): WebResourceResponse {
        val target = url(value)
        val jar = embedCookies.getOrPut(target.host) { java.util.concurrent.ConcurrentHashMap() }
        val cookie = jar.entries.joinToString("; ") { "${it.key}=${it.value}" }
        val builder = Request.Builder().url(target)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", ACCEPT_LANGUAGE)
            .header("Referer", "https://nimegami.id/")
            .header("Accept-Encoding", "identity")
        if (cookie.isNotEmpty()) builder.header("Cookie", cookie)
        val response = streaming.newCall(builder.get().build()).execute()
        response.headers("Set-Cookie").forEach { raw ->
            val pair = raw.substringBefore(';')
            val name = pair.substringBefore('=', "").trim()
            if (name.isNotEmpty()) jar[name] = pair.substringAfter('=', "").trim()
        }
        val mime = (response.header("Content-Type") ?: "text/html; charset=utf-8").substringBefore(';').ifBlank { "text/html" }
        val body = response.body?.byteStream() ?: ByteArrayInputStream(ByteArray(0))
        val bounded = object : FilterInputStream(body) {
            override fun close() { super.close(); response.close() }
        }
        return WebResourceResponse(mime, "UTF-8", response.code.coerceIn(100, 599), "OK", MediaPolicy.embedHeaders(mime), bounded)
    }

    fun fetch(value: String, method: String = "GET", headers: Map<String, String> = emptyMap(), body: String? = null, follow: Boolean = true, media: Boolean = false, image: Boolean = false): Response {
        require(method in setOf("GET", "HEAD", "POST"))
        var target = url(value)
        if (method == "POST") {
            // Only public, read-only source APIs. These requests never use the account client.
            require(target.host == "graphql.anilist.co" || target.host.endsWith(".hidoristream.online"))
            require((body?.length ?: 0) <= 32768 && !Regex("\\bmutation\\b", RegexOption.IGNORE_CASE).containsMatchIn(body.orEmpty()))
            if (target.host.endsWith(".hidoristream.online")) require(target.encodedPath == "/wp-admin/admin-ajax.php" && body.orEmpty().contains("action=ts_ac_do_search"))
        }
        repeat(6) { hop ->
            val b = Request.Builder().url(target).header("User-Agent", BROWSER_UA)
            headers.forEach { (key, value) ->
                if (key.lowercase() in setOf("accept", "accept-language", "range", "referer", "origin", "content-type") && value.length <= 2048 && !value.contains('\n') && !value.contains('\r')) b.header(key, value)
            }
            if (b.build().header("Referer") == null && (target.host == "nimegami.id" || target.host.endsWith(".berkasdrive.com"))) b.header("Referer", "https://nimegami.id/")
            if (method == "POST") b.post(body.orEmpty().toRequestBody(null)) else b.method(method, null)
            if (image) MediaPolicy.referer(target.host)?.let { b.header("Referer", it) }
            /* Sebagian sumber duduk di belakang Cloudflare dan membalas 403
               untuk permintaan tanpa Accept/Accept-Language, walaupun UA-nya
               sudah Chrome. Tanpa header ini halaman /hentai dan /manhwa18
               kembali kosong: HTML-nya yang ditolak, bukan gambarnya. */
            if (b.build().header("Accept") == null) b.header("Accept", acceptFor(method, image, media))
            if (b.build().header("Accept-Language") == null) b.header("Accept-Language", ACCEPT_LANGUAGE)
            if (method == "GET" && !image && !media) {
                b.header("Upgrade-Insecure-Requests", "1")
                b.header("Sec-Fetch-Mode", "navigate")
                b.header("Sec-Fetch-Dest", "document")
                b.header("Sec-Fetch-Site", "none")
            }
            val kc = media && target.host == "stream-stor.berkasdrive.com"
            if (kc) {
                b.header("Accept-Encoding", "identity")
                b.header("Range", MediaPolicy.range(b.build().header("Range")))
            }
            val network = when { image -> posters; media -> streaming; else -> client }
            val request = b.build()
            val response = if (kc) {
                var result = network.newCall(request).execute()
                if (result.code in setOf(502, 503, 504)) {
                    result.close()
                    result = network.newCall(request).execute()
                }
                result
            } else network.newCall(request).execute()
            if (follow && response.code in setOf(301, 302, 303, 307, 308)) {
                val next = response.header("Location")?.let { target.resolve(it) }
                response.close()
                require(method != "POST" && next != null && hop < 5) { "Pengalihan sumber tidak valid." }
                target = url(next.toString())
            } else return response
        }
        error("Terlalu banyak pengalihan sumber.")
    }
    private fun acceptFor(method: String, image: Boolean, media: Boolean): String = when {
        image -> IMAGE_ACCEPT
        media -> "*/*"
        method == "POST" -> "application/json, text/plain, */*"
        else -> HTML_ACCEPT
    }

    private fun poster(value: String, headers: Map<String, String>): Response {
        val target = url(value)
        if (!MediaPolicy.canRelayPoster(target)) return fetch(value, headers = headers, image = true)
        val relayFirst = (directWins[target.host] ?: 0L) <= System.currentTimeMillis()
        val direct: () -> Response = { directPoster(target, value, headers) }
        val relays: List<() -> Response> = RELAY_HOSTS.map { host -> { relay(host, target) } }
        val routes: List<Pair<Boolean, () -> Response>> =
            if (relayFirst) relays.map { true to it } + (false to direct)
            else listOf(false to direct) + relays.map { true to it }
        var last: Exception? = null
        for ((isRelay, route) in routes) {
            val response = try { route() } catch (e: Exception) { last = e; null } ?: continue
            if (response.isSuccessful && response.header("Content-Type").orEmpty().startsWith("image/")) {
                if (isRelay) directWins.remove(target.host)
                else if (relayFirst) directWins[target.host] = System.currentTimeMillis() + RELAY_ONLY_WINDOW
                return response
            }
            response.close()
        }
        if (relayFirst) directWins[target.host] = System.currentTimeMillis() + RELAY_ONLY_WINDOW
        throw last ?: java.io.IOException("Sampul tidak tersedia")
    }

    private fun directPoster(target: HttpUrl, value: String, headers: Map<String, String>): Response =
        fetch(value, headers = headers, image = true)

    private fun relay(host: String, target: HttpUrl): Response {
        val url = HttpUrl.Builder().scheme("https").host(host).encodedPath("/api/img")
            .addQueryParameter("u", target.toString()).addQueryParameter("w", "320").build()
        val request = Request.Builder().url(url)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", IMAGE_ACCEPT)
            .header("Accept-Language", ACCEPT_LANGUAGE)
            .header("Referer", "https://$host/")
            .header("Sec-Fetch-Dest", "image")
            .header("Sec-Fetch-Mode", "no-cors")
            .header("Sec-Fetch-Site", "same-origin")
            .build()
        var response = posters.newCall(request).execute()
        if (response.code in setOf(502, 503, 504)) {
            response.close()
            response = posters.newCall(request).execute()
        }
        return response
    }

    /* Posters are public images shown in lists. Keeping the bytes on disk makes
       scrolling back through a catalogue instant, and lets the WebView reuse its
       own copy instead of re-downloading every thumbnail it sees again. */
    private fun posterFile(target: HttpUrl): java.io.File {
        val digest = java.security.MessageDigest.getInstance("SHA-256").digest(target.toString().toByteArray())
        val name = digest.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        return java.io.File(java.io.File(posterDir, name.substring(0, 2)).apply { mkdirs() }, name)
    }

    /** Berkas yang setengah tertulis tidak boleh pernah dilayani sebagai poster. */
    private fun looksLikeImage(bytes: ByteArray): Boolean {
        if (bytes.size < 16) return false
        fun at(i: Int) = bytes[i].toInt() and 0xff
        val jpeg = at(0) == 0xFF && at(1) == 0xD8
        val png = at(0) == 0x89 && at(1) == 0x50 && at(2) == 0x4E && at(3) == 0x47
        val gif = at(0) == 0x47 && at(1) == 0x49 && at(2) == 0x46
        val webp = at(0) == 0x52 && at(1) == 0x49 && at(2) == 0x46 && at(3) == 0x46 && at(8) == 0x57 && at(9) == 0x45 && at(10) == 0x42 && at(11) == 0x50
        val avif = at(4) == 0x66 && at(5) == 0x74 && at(6) == 0x79 && at(7) == 0x70
        return jpeg || png || gif || webp || avif
    }

    private fun cachedPoster(target: HttpUrl): WebResourceResponse? {
        val file = posterFile(target)
        if (!file.isFile || file.length() < 16L || System.currentTimeMillis() - file.lastModified() > POSTER_TTL) return null
        val bytes = runCatching { file.readBytes() }.getOrNull() ?: return null
        if (!looksLikeImage(bytes)) {
            runCatching { file.delete() }
            return null
        }
        val type = java.io.File(file.parentFile, file.name + ".type")
        val mime = runCatching { type.readText() }.getOrDefault("image/jpeg")
        return WebResourceResponse(mime, null, 200, "OK", posterHeadersOf(bytes.size), ByteArrayInputStream(bytes))
    }

    private fun posterHeadersOf(size: Int) = posterHeaders + ("Content-Length" to size.toString())

    private fun imageResponse(target: HttpUrl, value: String, headers: Map<String, String>): WebResourceResponse {
        val response = poster(value, headers)
        val mime = response.header("Content-Type").orEmpty().substringBefore(';').ifBlank { "application/octet-stream" }
        val body = response.body
        if (!response.isSuccessful || !mime.startsWith("image/") || body == null || body.contentLength() > MAX_POSTER) {
            response.close()
            return WebResourceResponse("text/plain", "UTF-8", 502, "Unavailable",
                mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"), ByteArrayInputStream(ByteArray(0)))
        }
        val bytes = body.bytes()
        response.close()
        if (!looksLikeImage(bytes) || bytes.size > MAX_POSTER) return WebResourceResponse("text/plain", "UTF-8", 502, "Unavailable",
            mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"), ByteArrayInputStream(ByteArray(0)))
        runCatching {
            val file = posterFile(target)
            val temp = java.io.File(file.parentFile, file.name + ".part")
            temp.writeBytes(bytes)
            if (!temp.renameTo(file)) temp.delete()
            java.io.File(file.parentFile, file.name + ".type").writeText(mime)
        }
        return WebResourceResponse(mime, null, 200, "OK", posterHeadersOf(bytes.size), ByteArrayInputStream(bytes))
    }
    private fun headerOf(headers: Map<String, String>, name: String): String? =
        headers.entries.firstOrNull { it.key.equals(name, true) }?.value

    private fun tailFile(key: String): java.io.File {
        val digest = java.security.MessageDigest.getInstance("SHA-1").digest(key.toByteArray())
        return java.io.File(tailDir, digest.joinToString("") { "%02x".format(it) }.take(20) + ".bin")
    }

    /** Baca ekor yang tersimpan di disk dari sesi sebelumnya. */
    private fun diskTail(key: String): Tail? {
        val file = tailFile(key)
        val meta = java.io.File(file.parentFile, file.name + ".meta")
        if (!file.isFile || !meta.isFile) return null
        return runCatching {
            val parts = meta.readText().split(',')
            val start = parts[0].toLong(); val total = parts[1].toLong(); val until = parts[2].toLong()
            if (until <= System.currentTimeMillis() || total <= 0 || !file.isFile) { file.delete(); meta.delete(); return@runCatching null }
            val bytes = file.readBytes()
            if (bytes.isEmpty() || bytes.size > TAIL_BYTES) return@runCatching null
            Tail(total - bytes.size, total, bytes, until).also { file.setLastModified(System.currentTimeMillis()) }
        }.getOrNull()
    }

    private fun saveDiskTail(key: String, entry: Tail) {
        runCatching {
            val file = tailFile(key)
            val temp = java.io.File(file.parentFile, file.name + ".tmp")
            temp.writeBytes(entry.bytes)
            if (!temp.renameTo(file)) temp.delete()
            java.io.File(file.parentFile, file.name + ".meta").writeText("${entry.start},${entry.total},${entry.until}")
            val files = tailDir.listFiles { f -> f.name.endsWith(".bin") }.orEmpty()
            if (files.size > TAIL_FILES) files.sortedBy { it.lastModified() }.take(files.size - TAIL_FILES).forEach { old ->
                old.delete(); java.io.File(old.parentFile, old.name + ".meta").delete()
            }
        }
    }

    /** Potongan ekor yang menutupi seluruh jendela `start`..`end`. */
    private fun tailSlice(key: String, start: Long, end: Long?): Tail? {
        val cached = synchronized(tails) { tails[key] } ?: diskTail(key)?.also { entry ->
            synchronized(tails) { tails[key] = entry }
        } ?: return null
        if (cached.until <= System.currentTimeMillis()) {
            synchronized(tails) { tails.remove(key) }
            return null
        }
        return sliceOf(cached, start, end)
    }

    private fun sliceOf(entry: Tail, start: Long, end: Long?): Tail? {
        if (entry.until <= System.currentTimeMillis()) return null
        val last = minOf(end ?: entry.total - 1, entry.total - 1)
        if (start < entry.start || last < start) return null
        val from = (start - entry.start).toInt()
        val to = (last - entry.start + 1).toInt()
        if (to > entry.bytes.size) return null
        return Tail(start, entry.total, entry.bytes.copyOfRange(from, to), entry.until)
    }

    private fun tailResponse(slice: Tail): WebResourceResponse {
        val last = slice.start + slice.bytes.size - 1
        val headers = mapOf(
            "Content-Range" to "bytes ${slice.start}-$last/${slice.total}",
            "Content-Length" to slice.bytes.size.toString(),
            "Accept-Ranges" to "bytes",
            "Cache-Control" to "private, max-age=3600",
            "X-Content-Type-Options" to "nosniff",
        )
        return WebResourceResponse("video/mp4", null, 206, "Partial Content", headers, ByteArrayInputStream(slice.bytes))
    }

    fun forgetTail(value: String) {
        val key = runCatching { url(value).toString() }.getOrNull() ?: return
        synchronized(tails) { tails.remove(key) }
        totals.remove(key)
        runCatching { tailFile(key).delete(); java.io.File(tailFile(key).parentFile, tailFile(key).name + ".meta").delete() }
    }

    /**
     * Tunggu pemanasan ekor yang sedang berjalan bila jendela yang diminta
     * tercakup olehnya. Memakai byte yang sama, jadi lebih cepat dan tidak
     * mengunduh dua kali di jaringan lambat.
     */
    private fun awaitWarm(key: String, start: Long, end: Long?) {
        val total = totals[key] ?: return
        if (!warming.contains(key)) return
        val last = minOf(end ?: total - 1, total - 1)
        if (start < total - TAIL_BYTES || last < start) return
        warmLatches[key]?.await(TAIL_WAIT_MS, java.util.concurrent.TimeUnit.MILLISECONDS)
    }

    /**
     * Siapkan 1 MB terakhir sebuah berkas BerkasDrive. Dipanggil dari halaman
     * saat tautan sumber baru saja didapat, jadi selesai sebelum pemutar
     * meminta ekornya. Kegagalan diabaikan: pemutaran tetap jalan tanpa ini.
     */
    fun warmTail(value: String) {
        val target = runCatching { url(value) }.getOrNull() ?: return
        if (target.host != BERKAS_HOST) return
        val key = target.toString()
        synchronized(tails) { if (tails[key]?.let { it.until > System.currentTimeMillis() } == true) return }
        /* Latch dipasang sebelum penanda pemanasan supaya permintaan yang
           datang di antaranya tetap bisa menunggu, bukan melewatkan cache. */
        val latch = java.util.concurrent.CountDownLatch(1)
        if (warmLatches.putIfAbsent(key, latch) != null) return
        if (!warming.add(key)) { warmLatches.remove(key); return }
        try {
            /* Satu permintaan akhiran sekaligus memberi ukuran berkas dan byte
               ekornya, jadi pemanasan hanya sekali perjalanan pulang-pergi. */
            fetch(key, headers = mapOf("Range" to "bytes=-$TAIL_BYTES"), media = true).use { response ->
                if (!response.isSuccessful) return
                val total = response.header("Content-Range")?.substringAfterLast('/')?.trim()?.toLongOrNull() ?: 0L
                /* Ukuran diketahui sebelum badannya selesai, jadi permintaan
                   pemutar yang datang di tengah pemanasan bisa menunggu. */
                if (total > 0) totals[key] = total
                val bytes = response.body?.bytes() ?: return
                if (total <= 0 || bytes.isEmpty()) return
                val entry = Tail(total - bytes.size, total, bytes, System.currentTimeMillis() + TAIL_TTL)
                synchronized(tails) { tails[key] = entry }
                saveDiskTail(key, entry)
            }
        } catch (_: Exception) {
            /* Pemanasan bersifat best effort. */
        } finally {
            warming.remove(key)
            warmLatches.remove(key)?.countDown()
        }
    }

    fun resource(value: String, method: String, headers: Map<String, String>, metadata: Boolean, follow: Boolean = true, image: Boolean = false): WebResourceResponse {
        if (image && !metadata && method == "GET") {
            val target = runCatching { url(value) }.getOrNull()
            if (target != null) return cachedPoster(target) ?: imageResponse(target, value, headers)
        }
        val media = !metadata && !image
        if (media) {
            val target = runCatching { url(value) }.getOrNull()
            if (target != null && target.host == BERKAS_HOST) {
                val parsed = runCatching { MediaPolicy.parseRange(headerOf(headers, "Range")) }.getOrNull()
                val key = target.toString()
                var slice = parsed?.start?.let { tailSlice(key, it, parsed.end) }
                if (slice == null && parsed?.start != null) {
                    awaitWarm(key, parsed.start, parsed.end)
                    slice = tailSlice(key, parsed.start, parsed.end)
                }
                if (slice != null) return tailResponse(slice)
            }
        }
        val r = fetch(value, method, headers, follow = follow, media = media, image = image)
        /* Tautan BerkasDrive membawa token; 403/404 berarti tautan yang
           tersimpan sudah tidak berlaku. Buang potongan ekornya. */
        if (media && r.code in setOf(403, 404, 410)) forgetTail(value)
        val mime = r.header("Content-Type").orEmpty().substringBefore(';').ifBlank { "application/octet-stream" }
        val safeHeaders = mutableMapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff", "Content-Security-Policy" to "sandbox; default-src 'none'")
        if (image && r.isSuccessful && mime.startsWith("image/") && !r.cacheControl.noStore && !r.cacheControl.noCache) {
            safeHeaders["Cache-Control"] = "private, max-age=" + r.cacheControl.maxAgeSeconds.coerceIn(0, 3600)
        }
        if (metadata) {
            safeHeaders["X-Aznime-Status"] = r.code.toString(); safeHeaders["X-Aznime-Url"] = r.request.url.toString(); safeHeaders["X-Aznime-Content-Type"] = r.header("Content-Type").orEmpty()
            r.header("Location")?.let { safeHeaders["Location"] = it }
        } else {
            require(mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/") || mime.contains("mpegurl") || mime == "application/octet-stream") { r.close(); "Jenis sumber tidak diizinkan." }
            for (key in listOf("Content-Range", "Accept-Ranges", "Content-Length")) r.header(key)?.let { safeHeaders[key] = it }
        }
        if (!metadata && (mime.contains("mpegurl") || r.request.url.encodedPath.endsWith(".m3u8"))) {
            val content = r.body?.string().orEmpty(); r.close(); require(content.length <= 2_000_000)
            fun proxy(uri: String): String = "/api/video?u=" + java.net.URLEncoder.encode(r.request.url.resolve(uri).toString(), "UTF-8") + (headers["Referer"]?.let { "&referer=" + java.net.URLEncoder.encode(it, "UTF-8") } ?: "")
            val playlist = content.lineSequence().joinToString("\n") { line ->
                if (line.isBlank()) line else if (line.startsWith('#')) Regex("URI=\"([^\"]+)\"").replace(line) { "URI=\"${proxy(it.groupValues[1])}\"" } else proxy(line.trim())
            }
            safeHeaders.remove("Content-Length")
            return WebResourceResponse("application/vnd.apple.mpegurl", "UTF-8", 200, "OK", safeHeaders, ByteArrayInputStream(playlist.toByteArray()))
        }
        val input = r.body?.byteStream() ?: ByteArrayInputStream(byteArrayOf())
        val bounded = object : FilterInputStream(input) {
            var count = 0L
            override fun read(): Int { val n = super.read(); if (n >= 0) checkCount(1); return n }
            override fun read(b: ByteArray, off: Int, len: Int): Int { val n = `in`.read(b, off, len); if (n > 0) checkCount(n); return n }
            private fun checkCount(n: Int) { count += n; if (metadata && count > 10_000_000) { close(); throw java.io.IOException("Respons sumber terlalu besar.") } }
            override fun close() { super.close(); r.close() }
        }
        val code = if (metadata) 200 else r.code.takeIf { it !in 300..399 } ?: 502
        return WebResourceResponse(if (metadata) "text/plain" else mime, "UTF-8", code.coerceIn(100, 599), r.message.ifBlank { "Response" }, safeHeaders, bounded)
    }
}
