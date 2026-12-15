package com.aznime.app

import com.aznime.app.player.EmbedPolicy
import org.junit.Assert.*
import org.junit.Test

class EmbedPolicyTest {
    @Test fun publicPlayerCannotNavigateToAdsAppsOrLocalFiles() {
        val source = "https://player.abyssplayer.com/video/example"
        assertTrue(EmbedPolicy.navigation(source, "$source?quality=720"))
        for (target in listOf("https://shopee.co.id/", "intent://play", "file:///data/data/com.aznime.app/", "http://player.abyssplayer.com/video/example", "https://player.abyssplayer.com.evil.test/", "https://user:password@player.abyssplayer.com/"))
            assertFalse(target, EmbedPolicy.navigation(source, target))
    }
    @Test fun providerRedirectsStayWithinTheirOwnFamily() {
        assertTrue(EmbedPolicy.navigation("https://short.icu/example", "https://player.abyssplayer.com/video/example"))
        assertTrue(EmbedPolicy.navigation("https://berkasdrive.com/embed/example", "https://stream-stor.berkasdrive.com/v/example"))
        assertFalse(EmbedPolicy.navigation("https://player.example/video", "https://berkasdrive.com/"))
        assertFalse(EmbedPolicy.navigation("https://berkasdrive.com/", "https://berkasdrive.com.evil.test/"))
    }
}
