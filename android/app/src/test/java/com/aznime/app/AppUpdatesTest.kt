package com.aznime.app

import com.aznime.app.data.*
import org.junit.Assert.*
import org.junit.Test

class AppUpdatesTest {
    @Test fun versionsCompareNumericallyAndRejectInvalidTags() {
        assertTrue(AppVersions.newer("v1.10.0", "1.9.9"))
        assertTrue(AppVersions.newer("android-v1.0.2", "1.0.1"))
        assertFalse(AppVersions.newer("v1.0.1", "1.0.1"))
        assertFalse(AppVersions.newer("v1.0.0", "1.0.1"))
        assertFalse(AppVersions.newer("v2.0.0-beta", "1.0.1"))
    }
    @Test fun onlyStableReleasesWithAnOfficialApkPromptAnUpdate() {
        val valid = """{"tag_name":"v1.0.2","draft":false,"prerelease":false,"assets":[{"name":"AzNime.apk","browser_download_url":"https://github.com/AomiXplorer/Aznime/releases/download/v1.0.2/AzNime.apk"}]}"""
        assertNotNull(AppVersions.release(valid, "1.0.1"))
        assertNull(AppVersions.release(valid.replace("download/v1.0.2/", "download/v1.0.0/"), "1.0.1"))
        assertNull(AppVersions.release(valid.replace("github.com/AomiXplorer/Aznime/", "evil.example/AomiXplorer/Aznime/"), "1.0.1"))
        assertNull(AppVersions.release(valid.replace("\"prerelease\":false", "\"prerelease\":true"), "1.0.1"))
        assertNull(AppVersions.release(valid.replace("AzNime.apk", "source.zip"), "1.0.1"))
    }
    @Test fun nsfwPolicyPreservesOrdinaryTitlesAndHidesExplicitLabels() {
        assertTrue(ContentPolicy.adult("hentai-sample"))
        assertTrue(ContentPolicy.adult("Manhwa 18+"))
        assertFalse(ContentPolicy.adult("Overlord Season 1"))
        assertFalse(ContentPolicy.visible(AnimeCard(id="hentai-example"), false))
        assertTrue(ContentPolicy.visible(AnimeCard(id="hentai-example"), true))
    }
}
