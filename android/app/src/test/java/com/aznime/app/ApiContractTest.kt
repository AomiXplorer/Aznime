package com.aznime.app

import com.aznime.app.data.*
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
    private lateinit var api: AccountApi

    @Before
    fun setup() {
        server = MockWebServer()
        server.start()
        api =
            Retrofit.Builder()
                .baseUrl(server.url("/"))
                .addConverterFactory(GsonConverterFactory.create())
                .build()
                .create(AccountApi::class.java)
    }

    @Test fun appMaintenanceUsesMobileConfigAndAcceptsOlderServers() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"maintenance":{"enabled":true,"message":"Pembaruan"}}"""))
        val state = api.config().maintenance
        assertEquals("/api/mobile/v1/config", server.takeRequest().path)
        assertEquals(true, state?.enabled)
        assertEquals("Pembaruan", state?.message)
        server.enqueue(MockResponse().setBody("{}"))
        assertNull(api.config().maintenance)
    }

    @After
    fun close() {
        server.shutdown()
    }

    @Test
    fun challengeUsesPostAndReturnsNonceWithoutPuttingCredentialsInTheUrl() = runBlocking {
        server.enqueue(
            MockResponse()
                .setBody(
                    """{"challengeId":"challenge","nonce":"nonce","clientId":"web.apps.googleusercontent.com"}"""
                )
        )
        val challenge = api.challenge()
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/mobile/v1/auth/challenge", request.path)
        assertEquals("nonce", challenge.nonce)
        assertEquals("web.apps.googleusercontent.com", challenge.clientId)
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
    fun deviceRegistrationDoesNotAcceptAnOwnerField() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        api.register(Device("a24c37a2-84ce-4388-8237-d128977c8311", "test-device-token-only"))
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/mobile/v1/notifications/device", request.path)
        val body = request.body.readUtf8()
        assertTrue(body.contains("installationId"))
        assertFalse(body.contains("userId"))
        assertFalse(body.contains("user_id"))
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
