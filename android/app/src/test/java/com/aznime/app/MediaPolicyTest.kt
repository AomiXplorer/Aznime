package com.aznime.app

import com.aznime.app.web.MediaPolicy
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.*
import org.junit.Test

class MediaPolicyTest {
    @Test fun openRangesAreNotTruncated() {
        /* Berkas BerkasDrive 138 MB harus mengalir dalam satu permintaan. */
        assertEquals("bytes=0-", MediaPolicy.range(null))
        assertEquals("bytes=4194304-", MediaPolicy.range("bytes=4194304-"))
        assertEquals("bytes=11-19", MediaPolicy.range("bytes=11-19"))
        assertEquals("bytes=-2048", MediaPolicy.range("bytes=-2048"))
        assertEquals("bytes=0-", MediaPolicy.range(""))
        for (s in listOf("bytes=7-2", "bytes=0-4,8-10", "bytes=abc", "bytes="))
            assertTrue(runCatching { MediaPolicy.range(s) }.isFailure)
    }

    @Test fun parsedRangeKeepsOffsets() {
        assertEquals(MediaPolicy.ByteRange("bytes=0-", 0, null), MediaPolicy.parseRange(null))
        assertEquals(MediaPolicy.ByteRange("bytes=137003008-", 137003008, null), MediaPolicy.parseRange("bytes=137003008-"))
        assertEquals(MediaPolicy.ByteRange("bytes=10-20", 10, 20), MediaPolicy.parseRange("bytes=10-20"))
        assertEquals(MediaPolicy.ByteRange("bytes=-1024", null, null), MediaPolicy.parseRange("bytes=-1024"))
    }
    @Test fun fallbackOnlyForKnownPosters() {
        for (host in listOf("nekopoi.care", "mangasusuku.com")) {
            assertTrue(MediaPolicy.canRelayPoster("https://$host/uploads/a.jpg?w=320".toHttpUrl()))
            for (invalid in listOf("https://$host.invalid/a.jpg","http://$host/a.jpg","https://$host/a.php","https://$host:4000/a.jpg"))
                assertFalse(MediaPolicy.canRelayPoster(invalid.toHttpUrl()))
        }
    }
    @Test fun posters() {
        assertEquals("https://m.webtoons.com/", MediaPolicy.referer("webtoon-phinf.pstatic.net"))
        assertNull(MediaPolicy.referer("webtoon-phinf.pstatic.net.invalid"))
        val cover = "https://thumbnail.komiku.org/a.jpg".toHttpUrl()
        assertEquals("240,320", MediaPolicy.thumbnail(cover,240,320).queryParameter("resize"))
        val page = "https://img.komiku.org/a.jpg".toHttpUrl()
        assertEquals(page, MediaPolicy.thumbnail(page,240,320))
    }
}
