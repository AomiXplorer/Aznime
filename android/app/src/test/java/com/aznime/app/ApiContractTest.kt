package com.aznime.app

import com.aznime.app.data.*
import com.google.gson.Gson
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory

class ApiContractTest {
    private lateinit var server: MockWebServer
    private lateinit var api: AzNimeApi

    @Before
    fun setup() {
        server = MockWebServer()
        server.start()
        api =
            Retrofit.Builder()
                .baseUrl(server.url("/"))
                .addConverterFactory(GsonConverterFactory.create())
                .build()
                .create(AzNimeApi::class.java)
    }

    @After
    fun close() {
        server.shutdown()
    }

    @Test
    fun searchEscapesQueryAndPreservesPagination() = runBlocking {
        server.enqueue(
            MockResponse()
                .setBody(
                    """{"items":[{"id":"clannad","title":"Clannad","kind":"anime"}],"nextPage":3}"""
                )
        )
        val page = api.search("Clannad & story", 2)
        val request = server.takeRequest()
        assertEquals("/api/mobile/v1/search", request.requestUrl!!.encodedPath)
        assertEquals("Clannad & story", request.requestUrl!!.queryParameter("q"))
        assertEquals("2", request.requestUrl!!.queryParameter("page"))
        assertEquals(3, page.nextPage)
        assertEquals("clannad", page.items.single().id)
    }

    @Test
    fun historyUsesSecondsAndDoesNotSendAnOwner() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"items":[],"synced":true}"""))
        api.sync(
            HistoryFeed(listOf(History(animeId = "clannad", title = "Clannad", position = 91)))
        )
        val body = server.takeRequest().body.readUtf8()
        assertTrue(body.contains("\"position\":91"))
        assertFalse(body.contains("userId"))
        assertFalse(body.contains("user_id"))
    }

    @Test
    fun deletionUsesAuthenticatedBodyContract() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        api.unfavorite(mapOf("animeId" to "clannad"))
        val request = server.takeRequest()
        assertEquals("DELETE", request.method)
        assertEquals("/api/mobile/v1/favorites", request.path)
        assertEquals("""{"animeId":"clannad"}""", request.body.readUtf8())
    }

    @Test
    fun iframeSourcesAreNeverTreatedAsNativeMedia() {
        val e =
            Gson()
                .fromJson(
                    """{"servers":[{"name":"BerkasDrive 720p","type":"video","native":true,"url":"https://example.test/video.mp4"},{"name":"iframe","type":"iframe","native":false,"url":"https://example.test/embed"}]}""",
                    WatchEpisode::class.java,
                )
        assertEquals(listOf(true, false), e.servers.map { it.native })
    }

    @Test
    fun unauthorizedResponseIsNotAnEmptySuccessfulHistory() = runBlocking {
        server.enqueue(
            MockResponse().setResponseCode(401).setBody("""{"error":"Masuk untuk melanjutkan."}""")
        )
        try {
            api.history()
            fail("401 must throw")
        } catch (e: HttpException) {
            assertEquals(401, e.code())
            assertEquals("Masuk untuk melanjutkan.", errorMessage(e))
        }
    }
}
