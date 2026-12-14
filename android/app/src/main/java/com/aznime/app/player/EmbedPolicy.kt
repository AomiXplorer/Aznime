package com.aznime.app.player

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** Navigation is confined to the selected public player, never an external app/tab. */
object EmbedPolicy {
    fun url(value: String?): HttpUrl? = value?.toHttpUrlOrNull()?.takeIf {
        it.scheme == "https" && it.port == 443 && it.username.isEmpty() && it.password.isEmpty()
    }

    fun navigation(entry: String, target: String): Boolean {
        val from = url(entry) ?: return false
        val to = url(target) ?: return false
        if (from.host == to.host) return true
        val abyss = setOf("short.icu", "abyssplayer.com", "player.abyssplayer.com")
        if (from.host in abyss && to.host in abyss) return true
        fun berkas(host: String) = host == "berkasdrive.com" || host.endsWith(".berkasdrive.com")
        return berkas(from.host) && berkas(to.host)
    }
}
