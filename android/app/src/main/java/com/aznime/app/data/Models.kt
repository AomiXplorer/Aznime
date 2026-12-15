package com.aznime.app.data

import androidx.compose.runtime.Immutable

@Immutable
data class AnimeCard(
    val id: String? = null,
    val title: String = "",
    val poster: String? = null,
    val type: String? = null,
    val status: String? = null,
    val episode: String? = null,
    val kind: String = "anime",
)

data class HomeFeed(
    val featured: List<AnimeCard> = emptyList(),
    val latest: List<AnimeCard> = emptyList(),
    val ongoing: List<AnimeCard> = emptyList(),
    val completed: List<AnimeCard> = emptyList(),
    val popular: List<AnimeCard> = emptyList(),
)

data class CatalogPage(val items: List<AnimeCard> = emptyList(), val nextPage: Int? = null)

data class FilterOption(val value: String = "", val label: String = "")

@Immutable
data class Episode(val id: String? = null, val title: String = "", val number: String? = null)

data class AnimeDetail(
    val id: String = "",
    val title: String = "",
    val poster: String? = null,
    val synopsis: String? = null,
    val year: String? = null,
    val status: String? = null,
    val type: String? = null,
    val rating: String? = null,
    val genres: List<String> = emptyList(),
    val totalEpisodes: Int = 0,
    val episodes: List<Episode> = emptyList(),
    val nextPage: Int? = null,
    val recommendations: List<AnimeCard> = emptyList(),
)

data class VideoServer(
    val name: String = "",
    val type: String = "",
    val url: String? = null,
    val native: Boolean = false,
    val provider: String? = null,
    val headers: Map<String, String> = emptyMap(),
)

data class WatchEpisode(
    val id: String = "",
    val title: String = "",
    val number: String? = null,
    val seriesId: String? = null,
    val seriesTitle: String = "",
    val poster: String? = null,
    val servers: List<VideoServer> = emptyList(),
    val prev: Episode? = null,
    val next: Episode? = null,
    val webUrl: String = "",
)

data class ScheduleAnime(
    val id: String? = null,
    val title: String = "",
    val poster: String? = null,
    val time: String? = null,
    val episode: String? = null,
)

data class ScheduleDay(val day: String = "", val items: List<ScheduleAnime> = emptyList())

data class ScheduleFeed(val days: List<ScheduleDay> = emptyList())

data class User(
    val id: String = "",
    val username: String = "",
    val email: String = "",
    val avatar: String? = null,
)

data class Me(val user: User = User())

data class Challenge(
    val challengeId: String = "",
    val nonce: String = "",
    val clientId: String = "",
)

data class LoginBody(val challengeId: String, val idToken: String)

data class LoginResult(val token: String = "", val expiresAt: Long = 0, val user: User = User())

data class FirebaseConfig(
    val apiKey: String = "",
    val appId: String = "",
    val projectId: String = "",
    val senderId: String = "",
)

data class AppMaintenance(val enabled: Boolean = false, val message: String = "")

data class AppConfig(
    val maintenance: AppMaintenance? = null,
    val apiVersion: Int = 1,
    val googleClientId: String? = null,
    val firebase: FirebaseConfig? = null,
    val pushConfigured: Boolean = false,
    val privacyUrl: String = "https://aznime.com/privacy",
    val minimumVersionCode: Int = 1,
)

data class Favorite(
    val animeId: String = "",
    val title: String = "",
    val poster: String? = null,
    val addedAt: Long = 0,
)

data class Favorites(val items: List<Favorite> = emptyList())

data class History(
    val animeId: String = "",
    val title: String = "",
    val poster: String? = null,
    val episodeNumber: String? = null,
    val episodeSlug: String? = null,
    val episodeTitle: String? = null,
    val updatedAt: Long = 0,
    val position: Long = 0,
)

data class HistoryFeed(val items: List<History> = emptyList())

data class PushPreferences(
    val enabled: Boolean = true,
    val episodes: Boolean = true,
    val following: Boolean = true,
    val announcements: Boolean = true,
    val updates: Boolean = true,
    val followed_anime_ids: List<String> = emptyList(),
)

data class Device(val installationId: String, val token: String)

data class TelegramLink(val url: String = "", val expiresIn: Int = 300)

data class InboxItem(
    val id: String,
    val title: String,
    val body: String,
    val path: String,
    val category: String,
    val receivedAt: Long,
    val image: String? = null,
)

data class Ok(val ok: Boolean = true)
