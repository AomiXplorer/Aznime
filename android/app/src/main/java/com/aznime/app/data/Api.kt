package com.aznime.app.data

import retrofit2.http.*

interface AzNimeApi {
    @GET("api/mobile/v1/filters") suspend fun filters(): Map<String, List<FilterOption>>

    @GET("api/mobile/v1/config") suspend fun config(): AppConfig

    @GET("api/mobile/v1/home") suspend fun home(): HomeFeed

    @GET("api/mobile/v1/catalog")
    suspend fun catalog(
        @Query("page") page: Int = 1,
        @Query("status") status: String? = null,
        @Query("order") order: String? = null,
        @Query("genre") genre: String? = null,
        @Query("type") type: String? = null,
    ): CatalogPage

    @GET("api/mobile/v1/search")
    suspend fun search(@Query("q") query: String, @Query("page") page: Int = 1): CatalogPage

    @GET("api/mobile/v1/anime/{id}")
    suspend fun anime(@Path("id") id: String, @Query("page") page: Int = 1): AnimeDetail

    @GET("api/mobile/v1/episode/{id}") suspend fun episode(@Path("id") id: String): WatchEpisode

    @GET("api/mobile/v1/schedule") suspend fun schedule(): ScheduleFeed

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

    @GET("api/mobile/v1/notifications/preferences") suspend fun preferences(): PushPreferences

    @POST("api/mobile/v1/notifications/preferences")
    suspend fun preferences(@Body prefs: PushPreferences): PushPreferences

    @POST("api/mobile/v1/notifications/device") suspend fun register(@Body device: Device): Ok

    @HTTP(method = "DELETE", path = "api/mobile/v1/notifications/device", hasBody = true)
    suspend fun unregister(@Body device: Map<String, String>): Ok

    @POST("api/mobile/v1/notifications/telegram-link") suspend fun telegramLink(): TelegramLink
}
