package com.aznime.app.ui

import android.app.*
import androidx.credentials.*
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.*
import com.aznime.app.AzNimeApplication
import com.aznime.app.data.*
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

data class Loadable<T>(
    val data: T? = null,
    val loading: Boolean = false,
    val error: String? = null,
)

data class CatalogState(
    val items: List<AnimeCard> = emptyList(),
    val query: String = "",
    val filter: String = "",
    val genre: String = "",
    val type: String = "",
    val nextPage: Int? = 1,
    val loading: Boolean = false,
    val error: String? = null,
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as AzNimeApplication
    val repo = app.repository
    val store = app.store
    val settings = store.settings
    val home = MutableStateFlow(Loadable<HomeFeed>())
    val catalog = MutableStateFlow(CatalogState())
    val filters = MutableStateFlow<Map<String, List<FilterOption>>>(emptyMap())
    val detail = MutableStateFlow(Loadable<AnimeDetail>())
    val watch = MutableStateFlow(Loadable<WatchEpisode>())
    val schedule = MutableStateFlow(Loadable<ScheduleFeed>())
    val history = MutableStateFlow(Loadable<List<History>>())
    val favorites = MutableStateFlow(Loadable<List<Favorite>>())
    val inbox = MutableStateFlow<List<InboxItem>>(emptyList())
    val loginState = MutableStateFlow(Loadable<Unit>())
    val notice = MutableStateFlow<String?>(null)
    init {
        settings.map { it.user?.id }.distinctUntilChanged().onEach {
            history.value = Loadable()
            favorites.value = Loadable()
            inbox.value = emptyList()
        }.launchIn(viewModelScope)
    }

    private var searchJob: Job? = null
    private var catalogJob: Job? = null
    private var detailJob: Job? = null
    private var watchJob: Job? = null

    private suspend fun <T> load(state: MutableStateFlow<Loadable<T>>, call: suspend () -> T) {
        state.value = state.value.copy(loading = true, error = null)
        try {
            state.value = Loadable(withContext(Dispatchers.Default) { call() })
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            state.value = state.value.copy(loading = false, error = errorMessage(e))
        }
    }

    fun home(force: Boolean = false) =
        viewModelScope.launch {
            if (force) repo.invalidate("home")
            load(home) { repo.cached("home") { repo.anime.home() } }
        }

    fun schedule() =
        viewModelScope.launch {
            load(schedule) { repo.cached("schedule") { repo.anime.schedule() } }
        }

    fun detail(id: String) {
        detailJob?.cancel()
        detail.value = Loadable(loading = true)
        detailJob =
            viewModelScope.launch {
                load(detail) { repo.cached("anime:$id") { repo.anime.anime(id) }.also {
                    require(store.settings.value.adult || !ContentPolicy.adult(it.id, it.title, it.genres.joinToString())) { "Konten dewasa disembunyikan di Pengaturan." }
                } }
            }
    }

    fun moreEpisodes() =
        viewModelScope.launch {
            val old = detail.value.data ?: return@launch
            val page = old.nextPage ?: return@launch
            if (detail.value.loading) return@launch
            detail.value = detail.value.copy(loading = true, error = null)
            try {
                val n = withContext(Dispatchers.Default) { repo.anime.anime(old.id, page) }
                detail.value =
                    Loadable(
                        old.copy(
                            episodes = (old.episodes + n.episodes).distinctBy { it.id },
                            nextPage = n.nextPage,
                        )
                    )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                detail.value = Loadable(old, error = errorMessage(e))
            }
        }

    /* Episodes are cached briefly and their neighbours are fetched in the
       background, so tapping next/previous starts from memory instead of a
       provider round trip. The window stays short because media URLs expire. */
    private val prefetching = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<String, Boolean>())

    private fun prefetchEpisode(id: String) {
        if (!prefetching.add(id)) return
        viewModelScope.launch {
            try {
                repo.cached("episode:$id", EPISODE_TTL) { repo.anime.episode(id) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                /* A neighbour that cannot be prefetched is simply loaded on demand. */
            } finally {
                prefetching.remove(id)
            }
        }
    }

    fun watch(id: String, force: Boolean = false) {
        watchJob?.cancel()
        if (force) repo.invalidate("episode:$id")
        watch.value = Loadable(loading = true)
        watchJob = viewModelScope.launch { load(watch) {
            require(store.settings.value.adult || !ContentPolicy.adult(id)) { "Konten dewasa disembunyikan di Pengaturan." }
            repo.cached("episode:$id", EPISODE_TTL) { repo.anime.episode(id) }.also {
                require(store.settings.value.adult || !ContentPolicy.adult(it.seriesId.orEmpty(), it.seriesTitle)) { "Konten dewasa disembunyikan di Pengaturan." }
                it.prev?.id?.takeIf { previous -> previous != id }?.let(::prefetchEpisode)
                it.next?.id?.takeIf { following -> following != id }?.let(::prefetchEpisode)
            }
        } }
    }

    companion object {
        /** Media URLs are short lived; keep a warm neighbour only for this long. */
        private const val EPISODE_TTL = 120_000L
    }

    fun loadFilters() =
        viewModelScope.launch {
            try {
                filters.value = repo.cached("filters") { repo.anime.filters() }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                /* Catalog remains usable if the provider's filter page is down. */
            }
        }

    fun query(
        value: String,
        filter: String = catalog.value.filter,
        genre: String = catalog.value.genre,
        type: String = catalog.value.type,
    ) {
        searchJob?.cancel()
        catalogJob?.cancel()
        catalog.value =
            CatalogState(query = value, filter = filter, genre = genre, type = type, loading = true)
        searchJob =
            viewModelScope.launch {
                delay(if (value.isNotBlank()) 400 else 0)
                loadCatalog(1)
            }
    }

    fun moreCatalog() {
        if (catalog.value.loading) return
        val next = catalog.value.nextPage ?: return
        catalogJob = viewModelScope.launch { loadCatalog(next) }
    }

    private suspend fun loadCatalog(page: Int) {
        val old = catalog.value
        catalog.value = old.copy(loading = true, error = null)
        try {
            val r = withContext(Dispatchers.Default) {
                if (old.query.isNotBlank()) repo.anime.search(old.query, page)
                else
                    repo.anime.catalog(
                        page,
                        old.filter.takeIf { it == "ongoing" || it == "completed" },
                        if (old.filter == "popular") "popular" else null,
                        old.genre.takeIf { it.isNotBlank() },
                        old.type.takeIf { it.isNotBlank() },
                    )
            }
            catalog.value =
                old.copy(
                    items =
                        ((if (page == 1) emptyList() else old.items) + r.items)
                            .filter { it.id != null }
                            .distinctBy { it.id },
                    nextPage = r.nextPage,
                    loading = false,
                )
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            catalog.value = old.copy(loading = false, error = errorMessage(e))
        }
    }

    fun history() =
        viewModelScope.launch {
            history.value = Loadable(store.history())
            load(history) { repo.history() }
        }

    fun favorites() =
        viewModelScope.launch {
            if (store.token == null)
                favorites.value = Loadable(error = "Masuk untuk menyimpan favorit.")
            else load(favorites) { repo.api.favorites().items }
        }

    fun toggleFavorite(d: AnimeDetail) =
        viewModelScope.launch {
            if (store.token == null) {
                notice.value = "Masuk untuk menyimpan favorit."
                return@launch
            }
            try {
                val old = repo.api.favorites().items
                if (old.any { it.animeId == d.id }) repo.api.unfavorite(mapOf("animeId" to d.id))
                else repo.api.favorite(Favorite(d.id, d.title, d.poster))
                val updated = repo.api.favorites().items
                favorites.value = Loadable(updated)
                try {
                    val p = repo.api.preferences()
                    store.push(
                        repo.api.preferences(
                            p.copy(followed_anime_ids = updated.map { it.animeId })
                        )
                    )
                } catch (_: Exception) {}
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notice.value = errorMessage(e)
            }
        }

    fun accept() = viewModelScope.launch { store.accept() }

    fun onboardingDone() = viewModelScope.launch { store.onboardingDone() }

    fun preference(name: String, value: Boolean) = viewModelScope.launch { store.preference(name, value) }

    fun login(activity: Activity) =
        viewModelScope.launch {
            loginState.value = Loadable(loading = true)
            try {
                val challenge = repo.api.challenge()
                val option =
                    GetSignInWithGoogleOption.Builder(challenge.clientId)
                        .setNonce(challenge.nonce)
                        .build()
                val r =
                    CredentialManager.create(activity)
                        .getCredential(
                            activity,
                            GetCredentialRequest.Builder().addCredentialOption(option).build(),
                        )
                val credential = r.credential
                if (
                    credential !is CustomCredential ||
                        credential.type !in
                            setOf(
                                GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL,
                                GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_SIWG_CREDENTIAL,
                            )
                ) {
                    error("Unsupported credential type")
                }
                val token = GoogleIdTokenCredential.createFrom(credential.data).idToken
                val guest = store.history()
                val s = repo.api.login(LoginBody(challenge.challengeId, token))
                store.session(s)
                settings.first { it.user?.id == s.user.id }
                try {
                    val pending = (guest + store.history(s.user.id)).sortedByDescending { it.updatedAt }.distinctBy { it.animeId }.take(100)
                    // Keep unsynced records under the verified owner before trying the network.
                    store.history(pending, s.user.id)
                    store.history(repo.syncHistory(pending, s.user.id), s.user.id)
                } catch (_: Exception) {
                    notice.value = "Sudah masuk. Sinkronisasi riwayat akan dicoba lagi."
                }
                loginState.value = Loadable(Unit)
            } catch (e: CancellationException) {
                throw e
            } catch (_: GetCredentialCancellationException) {
                loginState.value = Loadable(error = "Login dibatalkan.")
            } catch (_: NoCredentialException) {
                loginState.value =
                    Loadable(
                        error =
                            "Tidak ada akun Google yang tersedia. Tambahkan akun Google di perangkat lalu coba lagi."
                    )
            } catch (e: Exception) {
                loginState.value = Loadable(error = errorMessage(e))
            }
        }

    fun refreshPush() =
        viewModelScope.launch {
            if (store.token != null)
                try {
                    store.push(repo.api.preferences())
                } catch (_: Exception) {}
        }

    fun savePush(p: PushPreferences) =
        viewModelScope.launch {
            try {
                store.push(repo.api.preferences(p))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notice.value = errorMessage(e)
            }
        }

    fun linkTelegram(open: (String) -> Unit) =
        viewModelScope.launch {
            try {
                open(repo.api.telegramLink().url)
            } catch (e: Exception) {
                notice.value = errorMessage(e)
            }
        }

    fun inbox() = viewModelScope.launch {
        inbox.value = store.inbox()
        runCatching { com.aznime.app.notifications.BroadcastJob.sync(getApplication()) }
        inbox.value = store.inbox()
    }

    fun logout() =
        viewModelScope.launch {
            try {
                repo.logout()
                favorites.value = Loadable()
                history.value = Loadable()
            } catch (e: Exception) {
                notice.value = errorMessage(e)
            }
        }
}
