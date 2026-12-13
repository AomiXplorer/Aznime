package com.aznime.app.data.sources

import com.google.gson.Gson
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class NativeSourceTest {
    private lateinit var server: MockWebServer
    private lateinit var other: MockWebServer
    private lateinit var http: SourceHttp

    @Before
    fun setup() {
        server = MockWebServer()
        server.start()
        other = MockWebServer()
        other.start()
        http = SourceHttp(OkHttpClient.Builder().callTimeout(5, TimeUnit.SECONDS).build())
    }

    @After
    fun close() {
        server.shutdown()
        other.shutdown()
    }

    private fun article(id: String = "clannad", title: String = "Clannad") =
        """<article><div class="bsx"><a href="${server.url("/anime/$id/")}" title="$title"><img src="${server.url("/cover.webp")}"><div class="tt">$title</div></a></div></article>"""

    private fun list(id: String = "clannad") = """<div class="listupd">${article(id)}</div>"""

    @Test
    fun featuredTitlesPreferTheirSeriesLinkOverPosterAdvertisements() = runBlocking {
        server.enqueue(
            MockResponse()
                .setBody(
                    """<div class="slidtop"><div class="slide-item"><div class="poster"><a href="https://advert.example.test/"><img src="${server.url("/cover.jpg")}"></a></div><div class="info-left"><div class="title"><a href="${server.url("/anime/clannad/")}">Clannad</a></div></div></div></div>"""
                )
        )
        val result = HidoriSource(http, server.url("/")).home()
        assertEquals("clannad", result.featured.single().id)
        assertEquals("Clannad", result.featured.single().title)
    }

    @Test
    fun hidoriCatalogIsFetchedFromTheProviderWithNativeFilterParameters() = runBlocking {
        server.enqueue(
            MockResponse()
                .setBody(
                    list() + """<nav class="hpage"><a class="r" href="?page=3">Next</a></nav>"""
                )
        )
        val source = HidoriSource(http, server.url("/"))
        val result = source.catalog(2, "ongoing", "popular", "drama", "tv")
        val request = server.takeRequest()
        assertEquals("/anime/", request.requestUrl!!.encodedPath)
        assertEquals("drama", request.requestUrl!!.queryParameter("genre[]"))
        assertEquals("2", request.requestUrl!!.queryParameter("page"))
        assertFalse(request.path!!.contains("/api/mobile"))
        assertEquals("clannad", result.items.single().id)
        assertEquals(3, result.nextPage)
    }

    @Test
    fun homeWorksWithoutAnyAzNimeBackendEndpoint() = runBlocking {
        server.dispatcher =
            object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    assertFalse(request.path!!.startsWith("/api/"))
                    return MockResponse()
                        .setBody(
                            if (request.requestUrl!!.encodedPath == "/")
                                """<div class="bixbox"><div class="releases"><h2>Rilisan Terbaru</h2></div>${list()}</div>"""
                            else list()
                        )
                }
            }
        other.enqueue(MockResponse().setResponseCode(503))
        val repository =
            NativeAnimeRepository(
                http,
                { error("Public discovery must not authenticate") },
                server.url("/"),
                other.url("/"),
            )
        val home = repository.home()
        assertEquals("Clannad", home.latest.single().title)
        assertEquals("clannad", home.ongoing.single().id)
        assertEquals(2, server.requestCount)
    }

    @Test
    fun nativeSearchUsesPublicProviderQueryAndEscapesIt() = runBlocking {
        server.enqueue(MockResponse().setBody(list()))
        val result = HidoriSource(http, server.url("/")).search("Clannad & story", 1)
        assertEquals("Clannad & story", server.takeRequest().requestUrl!!.queryParameter("s"))
        assertEquals(1, result.items.size)
    }

    @Test
    fun base64PlayerExtractionKeepsDirectVideoSeparateFromIframeDocuments() {
        val base = server.url("/")
        val mp4 =
            java.util.Base64.getEncoder()
                .encodeToString(
                    """<video><source src="https://media.example.test/video.mp4"></video>"""
                        .toByteArray()
                )
        val iframe =
            java.util.Base64.getEncoder()
                .encodeToString(
                    """<iframe src="https://embed.example.test/player"></iframe>""".toByteArray()
                )
        assertTrue(decodeMirror("720p", mp4, base)!!.native)
        assertFalse(decodeMirror("Embed", iframe, base)!!.native)
        assertEquals("https://media.example.test/video.mp4", decodeMirror("720p", mp4, base)!!.url)
        assertNull(
            decodeMirror(
                "Missing",
                java.util.Base64.getEncoder().encodeToString("Unavailable".toByteArray()),
                base,
            )
        )
    }

    @Test
    fun episodePolicyRunsBeforeReturningAnyServer() = runBlocking {
        server.enqueue(
            MockResponse()
                .setBody(
                    """<h1 class="entry-title">Clannad Episode 4</h1><select class="mirror"><option value="bad">Server</option></select>"""
                )
        )
        try {
            HidoriSource(http, server.url("/")).episode("clannad-episode-4") { number ->
                assertEquals("4", number)
                throw SourceException("Login required", 401)
            }
            fail("Expected authorization failure")
        } catch (e: SourceException) {
            assertEquals(401, e.status)
        }
    }

    private fun flightDetail(): String {
        val links =
            listOf(
                mapOf(
                    "id" to "one",
                    "provider" to "BerkasDrive",
                    "quality" to "720p",
                    "kind" to "episode",
                    "episode" to 1,
                    "episodeType" to "episode",
                    "mode" to "direct",
                    "playUrl" to
                        server.url("/overlord-sub-indo/streaming/1/720p/0123456789ab/").toString(),
                ),
                mapOf(
                    "id" to "two",
                    "provider" to "MEGA",
                    "quality" to "720p",
                    "kind" to "episode",
                    "episode" to 2,
                    "episodeType" to "episode",
                    "mode" to "embed",
                    "playUrl" to "https://mega.example.test/second-episode",
                ),
            )
        val record =
            Gson()
                .toJson(
                    mapOf(
                        "links" to links,
                        "episodeInfo" to
                            listOf(
                                mapOf("number" to 1, "type" to "episode", "title" to "Episode 1"),
                                mapOf("number" to 2, "type" to "episode"),
                            ),
                    )
                )
        val chunk = Gson().toJson(listOf(1, "a:$record\n"))
        return """<main class="post-page"><h1>Overlord</h1><dl><div><dt>Judul</dt><dd>Overlord</dd></div><div><dt>Tipe</dt><dd>TV</dd></div></dl><div class="post-genres"><a>Fantasy</a></div><div class="synopsis-block"><p>Test synopsis.</p></div></main><script>self.__next_f.push($chunk)</script>"""
    }

    @Test
    fun legacyFavoriteAndHistoryIdentifiersSurviveNativeProviderResolution() = runBlocking {
        server.enqueue(MockResponse().setBody(flightDetail()))
        server.enqueue(
            MockResponse()
                .setBody(
                    """<video data-media-id="123" data-src="https://stream-stor.berkasdrive.com/v/test-media.mp4"></video>"""
                )
        )
        val repository = NativeAnimeRepository(http, {}, other.url("/"), server.url("/"))
        val detail = repository.anime("sanka-overlord-sub-indo")
        assertEquals("sanka-overlord-sub-indo", detail.id)
        assertEquals("sanka-ep-overlord-sub-indo-episode-1", detail.episodes.first().id)
        val episode = repository.episode("anisail-ep-overlord-sub-indo-episode-1")
        assertEquals(
            "anisail-ep-overlord-sub-indo-episode-1",
            episode.id,
        )
        assertEquals("anisail-overlord-sub-indo", episode.seriesId)
        assertEquals("anisail-ep-overlord-sub-indo-episode-2", episode.next?.id)
    }

    @Test
    fun nimegamiFlightDataResolvesBerkasDriveDirectlyAndDoesNotMixEpisodes() = runBlocking {
        server.enqueue(MockResponse().setBody(flightDetail()))
        server.enqueue(
            MockResponse()
                .setBody(
                    """<video data-media-id="123" data-src="https://stream-stor.berkasdrive.com/v/test-media.mp4"></video>"""
                )
        )
        val e =
            NimegamiSource(http, server.url("/")).episode(
                "nimegami-ep-overlord-sub-indo-episode-1"
            ) {
                assertEquals("1", it)
            }
        assertEquals("Overlord", e.seriesTitle)
        assertEquals(1, e.servers.size)
        assertEquals("BerkasDrive 720p", e.servers.single().name)
        assertTrue(e.servers.single().native)
        assertEquals("https://stream-stor.berkasdrive.com/v/test-media.mp4", e.servers.single().url)
        assertEquals("/overlord-sub-indo/", server.takeRequest().path)
        assertTrue(server.takeRequest().path!!.contains("/streaming/1/"))
        assertEquals("2", e.next?.number)
    }

    @Test
    fun streamedReactFragmentsAreReassembledWithoutExecutingScripts() {
        val raw =
            """<main class="post-page"><template id="B:0"></template></main><div hidden id="S:0"><h1>Clannad</h1></div><script>${'$'}RC("B:0","S:0")</script>"""
        val source = NimegamiSource(http, server.url("/"))
        assertEquals(
            "Clannad",
            source
                .parseDetail(
                    source.streamedDocument(raw, server.url("/").toString()),
                    "clannad-sub-indo",
                )
                .detail
                .title,
        )
    }

    @Test
    fun blockedSourceRedirectsAreRefusedBeforeTheDestinationIsContacted() = runBlocking {
        server.enqueue(
            MockResponse().setResponseCode(302).setHeader("Location", other.url("/private"))
        )
        try {
            http.text(server.url("/"), permits = { it.port == server.port })
            fail("Redirect must be denied")
        } catch (e: SourceException) {
            assertTrue(e.message!!.contains("tidak diizinkan"))
        }
        assertEquals(0, other.requestCount)
    }

    @Test
    fun cancellationCancelsTheUnderlyingProviderRequest() = runBlocking {
        server.enqueue(MockResponse().setBody("delayed").setBodyDelay(4, TimeUnit.SECONDS))
        val job = launch { http.text(server.url("/")) }
        withContext(Dispatchers.IO) { server.takeRequest() }
        withTimeout(1500) { job.cancelAndJoin() }
        assertTrue(job.isCancelled)
    }

    @Test
    fun titleDeduplicationPreservesSeasonsYearsAndNonLatinTitles() {
        assertEquals(
            NativeTitles.key("BATCH Mushoku Tensei III Subtitle Indonesia"),
            NativeTitles.key("Mushoku Tensei 3rd Season"),
        )
        assertEquals(NativeTitles.key("Overlord Season II"), NativeTitles.key("Overlord Season 2"))
        assertEquals(NativeTitles.key("Overlord 2"), NativeTitles.key("Overlord Season 2"))
        assertEquals(NativeTitles.key("Overlord"), NativeTitles.key("Overlord Season 1"))
        assertNotEquals(NativeTitles.key("Overlord"), NativeTitles.key("Overlord Season 2"))
        assertEquals(
            NativeTitles.key("Naruto Shippuuden [BD]"),
            NativeTitles.key("Naruto Shippuden"),
        )
        assertNotEquals(NativeTitles.key("Clannad"), NativeTitles.key("Clannad After Story"))
        assertNotEquals(NativeTitles.key("Anime (2024)"), NativeTitles.key("Anime (2025)"))
        assertNotEquals(NativeTitles.key("氷菓"), NativeTitles.key("四月は君の嘘"))
    }
}
