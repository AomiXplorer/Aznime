package com.aznime.app.data.sources

import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import okhttp3.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Opt-in real provider test. Never replaces unavailable upstreams with fixtures. */
class NativeLiveTest {
    private fun liveClient(hosts: MutableSet<String>): OkHttpClient {
        assumeTrue(
            "Enable explicitly for live upstream validation",
            System.getenv("AZNIME_RUN_LIVE") == "1",
        )
        System.getenv("AZNIME_TEST_TRUSTSTORE")?.let {
            System.setProperty("javax.net.ssl.trustStore", it)
        }
        val b =
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(25, TimeUnit.SECONDS)
                .callTimeout(35, TimeUnit.SECONDS)
                .addInterceptor { chain ->
                    assertFalse(
                        "Anime must not request the AzNime backend",
                        chain.request().url.host == "aznime.com",
                    )
                    synchronized(hosts) { hosts.add(chain.request().url.host) }
                    chain.proceed(
                        chain
                            .request()
                            .newBuilder()
                            .header("User-Agent", "AzNime-Android/1.0.0")
                            .build()
                    )
                }
        // CI's outbound proxy is a test environment setting, never part of the APK.
        System.getenv("HTTPS_PROXY")?.let { raw ->
            val p = URI(raw)
            b.proxy(
                Proxy(Proxy.Type.HTTP, InetSocketAddress(p.host, if (p.port > 0) p.port else 80))
            )
            if (p.userInfo != null) {
                val values = p.userInfo.split(':', limit = 2)
                b.proxyAuthenticator { _, response ->
                    if (response.request.header("Proxy-Authorization") != null) null
                    else
                        response.request
                            .newBuilder()
                            .header(
                                "Proxy-Authorization",
                                Credentials.basic(values[0], values.getOrElse(1) { "" }),
                            )
                            .build()
                }
            }
        }
        return b.build()
    }

    @Test
    fun realGuestFlowFetchesAnimeAndImagesWithoutAzNime() = runBlocking {
        val hosts = linkedSetOf<String>()
        val client = liveClient(hosts)
        val source =
            NativeAnimeRepository(
                SourceHttp(client),
                { n -> require(n?.toDoubleOrNull()?.let { it <= 3 } == true) },
            )
        val home = source.home()
        assertTrue(home.latest.isNotEmpty())
        println("LIVE home latest=${home.latest.size} featured=${home.featured.size}")
        val catalog = source.catalog()
        assertTrue(catalog.items.isNotEmpty())
        println("LIVE catalog items=${catalog.items.size}")
        val filters = source.filters()
        assertTrue(filters.isNotEmpty())
        println("LIVE filter groups=${filters.keys}")
        val schedule = source.schedule()
        assertTrue(schedule.days.isNotEmpty())
        println("LIVE schedule days=${schedule.days.size}")
        val card = catalog.items.first { it.id != null && it.kind == "anime" }
        val detail = source.anime(card.id!!)
        assertTrue(detail.title.isNotBlank())
        assertTrue(detail.episodes.isNotEmpty())
        println("LIVE detail episodes=${detail.totalEpisodes}")
        val query = detail.title.split(' ').take(2).joinToString(" ")
        val search = source.search(query)
        assertTrue(search.items.isNotEmpty())
        println("LIVE search items=${search.items.size}")
        val ep = detail.episodes.first { it.number?.toDoubleOrNull()?.let { n -> n <= 3 } == true }
        val episode = source.episode(ep.id!!)
        println("LIVE episodeId=${ep.id}")
        assertTrue(episode.title.isNotBlank())
        println(
            "LIVE episode native=${episode.servers.count{it.native}} iframe=${episode.servers.count{!it.native}}"
        )
        if (card.poster != null)
            client
                .newCall(
                    Request.Builder()
                        .url(card.poster)
                        .header("Referer", "https://v10.hidoristream.online/")
                        .build()
                )
                .execute()
                .use { r ->
                    assertTrue("Poster must load from its provider", r.isSuccessful)
                    assertTrue(r.header("Content-Type").orEmpty().startsWith("image/"))
                    println("LIVE poster=${r.code} ${r.header("Content-Type")}")
                }
        episode.servers
            .firstOrNull { it.native && it.url != null }
            ?.let { video ->
                val request = Request.Builder().url(video.url!!).header("Range", "bytes=0-1023")
                video.headers.forEach { (k, v) -> request.header(k, v) }
                client.newCall(request.build()).execute().use { r ->
                    assertTrue("Direct media must respond", r.isSuccessful)
                    println("LIVE media=${r.code} ${r.header("Content-Type")}")
                }
            }
        println("LIVE requested hosts=${hosts.joinToString()}")
    }

    @Test
    fun realNimegamiEpisodeSourcesAreParsedOnDeviceCode() = runBlocking {
        val hosts = linkedSetOf<String>()
        val client = liveClient(hosts)
        val source = NimegamiSource(SourceHttp(client))
        val detail = source.detail("nimegami-overlord", 1)
        assertTrue(detail.episodes.isNotEmpty())
        val first = detail.episodes.first { it.number?.toDoubleOrNull() == 1.0 }
        val episode = source.episode(first.id!!) { require(it == "1") }
        println(
            "NIMEGAMI detail=${detail.title} episodes=${detail.totalEpisodes} direct=${episode.servers.count { it.native }} iframe=${episode.servers.count { !it.native }}"
        )
        assertTrue(
            "Public episode must expose at least one available source",
            episode.servers.isNotEmpty(),
        )
        val direct = episode.servers.firstOrNull { it.native }
        if (direct != null) {
            val request = Request.Builder().url(direct.url!!).header("Range", "bytes=0-1023")
            direct.headers.forEach { (k, v) -> request.header(k, v) }
            client.newCall(request.build()).execute().use { r ->
                assertTrue("Provider media must respond", r.isSuccessful)
                println(
                    "NIMEGAMI native=${direct.name} media=${r.code} ${r.header("Content-Type")}"
                )
            }
        }
        println("NIMEGAMI hosts=${hosts.joinToString()}")
    }
}
