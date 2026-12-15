package com.aznime.app.data

import retrofit2.http.*

/** Trusted account operations only. Anime providers are implemented in data/sources. */
interface AccountApi {
    @GET("api/mobile/v1/config") suspend fun config(): AppConfig

    @POST("api/mobile/v1/auth/challenge") suspend fun challenge(): Challenge

    @POST("api/mobile/v1/auth/google") suspend fun login(@Body body: LoginBody): LoginResult

    @POST("api/mobile/v1/auth/logout") suspend fun logout(): Ok

    @GET("api/mobile/v1/me") suspend fun me(): Me

    @GET("api/mobile/v1/history") suspend fun history(): HistoryFeed

    @POST("api/mobile/v1/history") suspend fun record(@Body item: History): Map<String, History>

    @POST("api/mobile/v1/history/sync") suspend fun sync(@Body history: HistoryFeed): HistoryFeed

    @GET("api/mobile/v1/favorites") suspend fun favorites(): Favorites

    @POST("api/mobile/v1/favorites")
    suspend fun favorite(@Body item: Favorite): Map<String, Favorite>

    @HTTP(method = "DELETE", path = "api/mobile/v1/favorites", hasBody = true)
    suspend fun unfavorite(@Body body: Map<String, String>): Ok

    @GET("api/mobile/v1/notifications/preferences?inbox=1") suspend fun broadcasts(): List<InboxItem>

    @GET("api/mobile/v1/notifications/preferences") suspend fun preferences(): PushPreferences

    @POST("api/mobile/v1/notifications/preferences")
    suspend fun preferences(@Body prefs: PushPreferences): PushPreferences

    @POST("api/mobile/v1/notifications/device") suspend fun register(@Body device: Device): Ok

    @HTTP(method = "DELETE", path = "api/mobile/v1/notifications/device", hasBody = true)
    suspend fun unregister(@Body device: Map<String, String>): Ok

    @POST("api/mobile/v1/notifications/telegram-link") suspend fun telegramLink(): TelegramLink
}
