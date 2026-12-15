package com.aznime.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import okhttp3.Request
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** Real Android networking, independent of the emulator's window/lifecycle services. */
@RunWith(AndroidJUnit4::class)
class NativeConnectionTest {
    @Test
    fun nativeProviderExtractsAnEpisodeAndReadsMedia() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        require(context.packageName.endsWith(".qa"))
        val app = context.applicationContext as AzNimeApplication
        val episode = app.repository.anime.episode(
            "nimegami-ep-overlord-season-1-sub-indo-episode-1"
        )
        val media = episode.servers.first { it.native && it.url != null }
        val request = Request.Builder().url(media.url!!).header("Range", "bytes=0-1023")
        media.headers.forEach { (key, value) -> request.header(key, value) }
        app.repository.mediaHttp.newCall(request.build()).execute().use { response ->
            assertNotEquals("aznime.com", response.request.url.host)
            assertTrue("Media status ${response.code}", response.isSuccessful)
            assertTrue(response.header("Content-Type").orEmpty().startsWith("video/"))
            assertTrue(response.body!!.byteStream().read(ByteArray(1024)) > 0)
            println("Android native media: ${response.request.url.host} ${response.code}")
        }
    }
}
