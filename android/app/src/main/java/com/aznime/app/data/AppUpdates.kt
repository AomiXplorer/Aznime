package com.aznime.app.data

import com.google.gson.JsonParser
import com.aznime.app.data.sources.SourceHttp
import okhttp3.OkHttpClient
import okhttp3.HttpUrl.Companion.toHttpUrl

data class AppRelease(val version: String, val url: String, val notes: String)

object AppVersions {
    fun newer(remote: String, installed: String): Boolean {
        fun parse(value: String): List<Int>? {
            val m = Regex("^v?(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$").matchEntire(value.removePrefix("android-")) ?: return null
            return m.groupValues.drop(1).map { it.toInt() }
        }
        val a = parse(remote) ?: return false
        val b = parse(installed) ?: return false
        for (i in 0..2) if (a[i] != b[i]) return a[i] > b[i]
        return false
    }
    fun release(json: String, installed: String): AppRelease? {
        val root = JsonParser.parseString(json).asJsonObject
        if (root.get("draft")?.asBoolean == true || root.get("prerelease")?.asBoolean == true) return null
        val tag = root.get("tag_name")?.asString ?: return null
        if (!newer(tag, installed)) return null
        val asset = root.getAsJsonArray("assets")?.firstOrNull {
            it.asJsonObject.get("name")?.asString?.endsWith(".apk", true) == true
        } ?: return null
        val apk = asset.asJsonObject.get("browser_download_url")?.asString ?: return null
        val u = runCatching { apk.toHttpUrl() }.getOrNull() ?: return null
        if (u.scheme != "https" || u.host != "github.com" || u.port != 443 || u.username.isNotEmpty() ||
            u.pathSegments != listOf("AomiXplorer", "Aznime", "releases", "download", tag, asset.asJsonObject.get("name").asString) || u.query != null || u.fragment != null) return null
        return AppRelease(tag, apk, root.get("body")?.asString.orEmpty().take(1200))
    }
}

class AppUpdates(private val client: OkHttpClient) {
    private var lastCheck = 0L
    private var cached: AppRelease? = null
    private val lock = kotlinx.coroutines.sync.Mutex()
    suspend fun check(installed: String): AppRelease? {
        lock.lock()
        try {
            if (System.currentTimeMillis() - lastCheck < 30 * 60 * 1000L) return cached
            val url = "https://api.github.com/repos/AomiXplorer/Aznime/releases?per_page=10".toHttpUrl()
            val text = SourceHttp(client).text(url, permits = { it == url })
            val releases = JsonParser.parseString(text).asJsonArray
            cached = releases.mapNotNull { runCatching { AppVersions.release(it.toString(), installed) }.getOrNull() }
                .reduceOrNull { a, b -> if (AppVersions.newer(b.version, a.version)) b else a }
            lastCheck = System.currentTimeMillis()
            return cached
        } finally { lock.unlock() }
    }
}
