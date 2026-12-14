package com.aznime.app.ui

import androidx.lifecycle.compose.collectAsStateWithLifecycle
import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aznime.app.*
import com.aznime.app.data.*
import com.aznime.app.notifications.PushRegistration

@Composable
fun HomeScreen(vm: MainViewModel, onCard: (AnimeCard) -> Unit, onCatalog: (String) -> Unit) {
    val state by vm.home.collectAsStateWithLifecycle()
    val prefs by vm.settings.collectAsStateWithLifecycle()
    val heroes = remember(state.data, prefs.adult) {
        val feed = state.data
        (feed?.featured?.ifEmpty { feed.latest } ?: emptyList())
            .filter { ContentPolicy.visible(it, prefs.adult) }.take(6)
    }
    val listState = rememberLazyListState()
    val heroVisible by remember { derivedStateOf { listState.layoutInfo.visibleItemsInfo.any { it.key == "hero" } } }
    LaunchedEffect(Unit) { vm.home() }
    LazyColumn(
        state = listState,
        contentPadding = PaddingValues(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {

        if (state.loading && state.data == null) item { LoadingPane() }
        state.error?.let { item { ErrorPane(it, { vm.home(true) }) } }
        state.data?.let { feed ->
            if (heroes.isNotEmpty()) item(key = "hero", contentType = "banner") {
                HomeBanner(heroes, heroVisible && !listState.isScrollInProgress, prefs.reduceMotion, onCard)
            }
            listOf(
                    Triple("Episode terbaru", feed.latest, ""),
                    Triple("Sedang tayang", feed.ongoing, "ongoing"),
                    Triple("Populer", feed.popular, "popular"),
                    Triple("Baru tamat", feed.completed, "completed"),
                )
                .forEach { (title, items, filter) ->
                    if (items.isNotEmpty())
                        item {
                            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                Row(
                                    Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(title, style = MaterialTheme.typography.titleLarge)
                                    TextButton(onClick = { onCatalog(filter) }) { Text("Semua") }
                                }
                                val visible = remember(items, prefs.adult) { items.filter { ContentPolicy.visible(it, prefs.adult) } }
                                LazyRow(
                                    contentPadding = PaddingValues(horizontal = 20.dp),
                                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                                ) {
                                    items(visible, key = { it.id ?: it.title }, contentType = { "poster" }) { card ->
                                        AnimeTile(card, { onCard(card) }, Modifier.width(122.dp))
                                    }
                                }
                            }
                        }
                }
        }
    }
}

@Composable
fun CatalogScreen(vm: MainViewModel, onCard: (AnimeCard) -> Unit) {
    val s by vm.catalog.collectAsStateWithLifecycle()
    val prefs by vm.settings.collectAsStateWithLifecycle()
    val visibleItems = remember(s.items, prefs.adult) { s.items.filter { ContentPolicy.visible(it, prefs.adult) } }
    val filters by vm.filters.collectAsStateWithLifecycle()
    val grid = rememberLazyGridState()
    LaunchedEffect(Unit) {
        vm.loadFilters()
        if (s.items.isEmpty() && !s.loading) vm.query(s.query)
    }
    val more by remember {
        derivedStateOf {
            grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.let {
                it >= grid.layoutInfo.totalItemsCount - 6
            } ?: false
        }
    }
    LaunchedEffect(more, s.nextPage, s.loading) {
        if (more && !s.loading && s.error == null && s.nextPage != null) vm.moreCatalog()
    }
    Column {
        PageTitle("Jelajahi anime")
        OutlinedTextField(
            s.query,
            { vm.query(it.take(100)) },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            singleLine = true,
            leadingIcon = { Icon(Icons.Default.Search, null) },
            placeholder = { Text("Cari judul anime…") },
            shape = RoundedCornerShape(10.dp),
        )
        Row(
            Modifier.fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            listOf(
                    "" to "Semua",
                    "ongoing" to "Ongoing",
                    "completed" to "Completed",
                    "popular" to "Populer",
                )
                .forEach { (v, l) ->
                    FilterChip(s.filter == v, { vm.query("", v) }, label = { Text(l) })
                }
        }
        if (s.query.isBlank())
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                CatalogFilter("Genre", filters["genre"].orEmpty(), s.genre) {
                    vm.query("", genre = it)
                }
                CatalogFilter("Tipe", (filters["type"] ?: filters["tipe"]).orEmpty(), s.type) {
                    vm.query("", type = it)
                }
            }
        LazyVerticalGrid(
            GridCells.Adaptive(118.dp),
            state = grid,
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            items(visibleItems, key = { it.id ?: it.title }, contentType = { "poster" }) { c -> AnimeTile(c, { onCard(c) }) }
            if (s.loading) item(span = { GridItemSpan(maxLineSpan) }) { LoadingPane() }
            s.error?.let {
                item(span = { GridItemSpan(maxLineSpan) }) { ErrorPane(it, { vm.moreCatalog() }) }
            }
            if (!s.loading && s.error == null && s.items.isEmpty())
                item(span = { GridItemSpan(maxLineSpan) }) {
                    ErrorPane("Belum ada anime yang sesuai.")
                }
        }
    }
}

@Composable
private fun CatalogFilter(
    label: String,
    options: List<FilterOption>,
    selected: String,
    choose: (String) -> Unit,
) {
    if (options.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { open = true }) {
            Text(options.firstOrNull { it.value == selected }?.label ?: label)
            Icon(Icons.Default.ExpandMore, null, Modifier.size(18.dp))
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                text = { Text("Semua $label") },
                onClick = {
                    open = false
                    choose("")
                },
            )
            options
                .filter { it.value.isNotBlank() }
                .distinctBy { it.value }
                .forEach { item ->
                    DropdownMenuItem(
                        text = { Text(item.label) },
                        onClick = {
                            open = false
                            choose(item.value)
                        },
                    )
                }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DetailScreen(
    id: String,
    vm: MainViewModel,
    onWatch: (String) -> Unit,
    onCard: (AnimeCard) -> Unit,
    onLogin: () -> Unit,
) {
    val s by vm.detail.collectAsStateWithLifecycle()
    val f by vm.favorites.collectAsStateWithLifecycle()
    val settings by vm.settings.collectAsStateWithLifecycle()
    LaunchedEffect(id, settings.adult) {
        vm.detail(id)
        if (settings.token != null) vm.favorites()
    }
    if (s.data == null) {
        if (s.loading) LoadingPane()
        else ErrorPane(s.error ?: "Anime tidak ditemukan.", { vm.detail(id) })
        return
    }
    val d = s.data!!
    LazyColumn(
        contentPadding = PaddingValues(bottom = 30.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        item {
            Row(
                Modifier.fillMaxWidth().padding(20.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                Poster(d.poster, d.title, Modifier.width(112.dp).aspectRatio(.7f))
                Column(Modifier.weight(1f)) {
                    Text(d.title, style = MaterialTheme.typography.headlineMedium)
                    Spacer(Modifier.height(10.dp))
                    Text(
                        listOfNotNull(d.type, d.status, d.year)
                            .filter { it.isNotBlank() }
                            .joinToString(" · "),
                        color = Muted,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    OutlinedButton(
                        onClick = {
                            if (settings.token == null) onLogin() else vm.toggleFavorite(d)
                        }
                    ) {
                        Icon(
                            if (f.data?.any { it.animeId == d.id } == true) Icons.Default.Bookmark
                            else Icons.Default.BookmarkBorder,
                            null,
                            Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(6.dp))
                        Text("Favorit")
                    }
                }
            }
        }
        if (d.genres.isNotEmpty())
            item {
                FlowRow(
                    Modifier.padding(horizontal = 20.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    d.genres.forEach {
                        Text(
                            it,
                            color = Muted,
                            style = MaterialTheme.typography.labelMedium,
                            modifier =
                                Modifier.background(Surface, RoundedCornerShape(5.dp))
                                    .padding(horizontal = 9.dp, vertical = 5.dp),
                        )
                    }
                }
            }
        if (!d.synopsis.isNullOrBlank())
            item {
                Text(
                    d.synopsis,
                    color = Muted,
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
            }
        item {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("Episode", style = MaterialTheme.typography.titleLarge)
                Text("${d.totalEpisodes} episode", color = Muted)
            }
        }
        items(d.episodes, key = { it.id ?: it.title }) { e ->
            Row(
                Modifier.fillMaxWidth()
                    .clickable(enabled = e.id != null) { e.id?.let(onWatch) }
                    .padding(horizontal = 20.dp, vertical = 13.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(e.number ?: "▶", color = Accent, modifier = Modifier.width(32.dp))
                Text(
                    e.title,
                    Modifier.weight(1f),
                    maxLines = 2,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Icon(Icons.Default.PlayArrow, null, tint = Muted, modifier = Modifier.size(19.dp))
            }
            HorizontalDivider(Modifier.padding(horizontal = 20.dp), color = Surface)
        }
        if (s.loading) item { LoadingPane() }
        s.error?.let { item { ErrorPane(it, { vm.moreEpisodes() }) } }
        if (d.nextPage != null && !s.loading)
            item {
                TextButton(onClick = { vm.moreEpisodes() }, modifier = Modifier.fillMaxWidth()) {
                    Text("Muat episode lainnya")
                }
            }
        if (d.recommendations.isNotEmpty())
            item {
                Column {
                    PageTitle("Mungkin kamu suka")
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 20.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        items(d.recommendations.filter { ContentPolicy.visible(it, settings.adult) }, key = { it.id ?: it.title }) { c ->
                            AnimeTile(c, { onCard(c) }, Modifier.width(122.dp))
                        }
                    }
                }
            }
    }
}

@Composable
fun ScheduleScreen(vm: MainViewModel, onAnime: (String) -> Unit) {
    val s by vm.schedule.collectAsStateWithLifecycle()
    val prefs by vm.settings.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.schedule() }
    LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
        item { PageTitle("Jadwal tayang", "Jam rilis mengikuti informasi dari sumber.") }
        if (s.loading && s.data == null) item { LoadingPane() }
        s.error?.let { item { ErrorPane(it, { vm.schedule() }) } }
        s.data?.days?.forEach { day ->
            if (day.items.isNotEmpty()) {
                item {
                    Text(
                        day.day,
                        style = MaterialTheme.typography.titleLarge,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 18.dp),
                    )
                }
                items(day.items.filter { prefs.adult || !ContentPolicy.adult(it.id.orEmpty(), it.title) }, key = { day.day + (it.id ?: it.title) }) { e ->
                    Row(
                        Modifier.fillMaxWidth()
                            .clickable(enabled = e.id != null) { e.id?.let(onAnime) }
                            .padding(horizontal = 20.dp, vertical = 9.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Poster(e.poster, e.title, Modifier.size(48.dp, 67.dp))
                        Column(Modifier.weight(1f)) {
                            Text(e.title, maxLines = 2, style = MaterialTheme.typography.bodyLarge)
                            Text(
                                listOfNotNull(e.time, e.episode).joinToString(" · "),
                                color = Muted,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun HistoryScreen(vm: MainViewModel, onWatch: (String) -> Unit) {
    val prefs by vm.settings.collectAsStateWithLifecycle()
    val s by vm.history.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.history() }
    LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
        item { PageTitle("Lanjut menonton", "Riwayat tontonanmu, di satu tempat.") }
        if (s.loading) item { LoadingPane() }
        s.error?.let { item { ErrorPane(it, { vm.history() }) } }
        if (!s.loading && s.data?.isEmpty() == true)
            item { ErrorPane("Belum ada tontonan yang disimpan.") }
        items((s.data ?: emptyList()).filter { prefs.adult || !ContentPolicy.adult(it.animeId, it.title) }, key = { it.animeId }) { e ->
            Row(
                Modifier.fillMaxWidth()
                    .clickable(enabled = e.episodeSlug != null) { e.episodeSlug?.let(onWatch) }
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(15.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Poster(e.poster, e.title, Modifier.size(65.dp, 90.dp))
                Column(Modifier.weight(1f)) {
                    Text(e.title, style = MaterialTheme.typography.titleMedium, maxLines = 2)
                    Text(
                        "Episode ${e.episodeNumber?:"—"} · ${e.position/60}:${(e.position%60).toString().padStart(2,'0')}",
                        color = Muted,
                    )
                    Text("Lanjut menonton →", color = Accent)
                }
            }
        }
    }
}

@Composable
fun FavoritesScreen(vm: MainViewModel, onAnime: (String) -> Unit) {
    val prefs by vm.settings.collectAsStateWithLifecycle()
    val s by vm.favorites.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.favorites() }
    LazyVerticalGrid(
        GridCells.Adaptive(118.dp),
        contentPadding = PaddingValues(20.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Text("Favorit", style = MaterialTheme.typography.headlineMedium)
        }
        if (s.loading) item(span = { GridItemSpan(maxLineSpan) }) { LoadingPane() }
        s.error?.let {
            item(span = { GridItemSpan(maxLineSpan) }) { ErrorPane(it, { vm.favorites() }) }
        }
        if (!s.loading && s.data?.isEmpty() == true)
            item(span = { GridItemSpan(maxLineSpan) }) {
                ErrorPane("Anime favoritmu akan muncul di sini.")
            }
        items((s.data ?: emptyList()).filter { prefs.adult || !ContentPolicy.adult(it.animeId, it.title) }, key = { it.animeId }) { e ->
            AnimeTile(AnimeCard(e.animeId, e.title, e.poster), { onAnime(e.animeId) })
        }
    }
}

@Composable
fun AccountScreen(
    vm: MainViewModel,
    onLogin: () -> Unit,
    onFavorites: () -> Unit,
    onInbox: () -> Unit,
    onSettings: () -> Unit,
) {
    val s by vm.settings.collectAsStateWithLifecycle()
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 28.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { PageTitle("Profil", s.user?.username ?: "Akun AzNime") }
            IconButton(onClick = onSettings, modifier = Modifier.padding(end = 12.dp)) {
                Icon(Icons.Default.Settings, "Pengaturan")
            }
        }
        ListItem(headlineContent = { Text("Pengaturan") },
            supportingContent = { Text("NSFW, riwayat, animasi, dan Credit") },
            leadingContent = { Icon(Icons.Default.Settings, null) }, modifier = Modifier.clickable(onClick = onSettings))
        if (s.user != null)
            Text(s.user!!.email, color = Muted, modifier = Modifier.padding(horizontal = 20.dp))
        else
            Button(onClick = onLogin, modifier = Modifier.padding(horizontal = 20.dp)) {
                Text("Masuk dengan Google")
            }
        Spacer(Modifier.height(22.dp))
        ListItem(
            headlineContent = { Text("Anime favorit") },
            leadingContent = { Icon(Icons.Default.BookmarkBorder, null) },
            modifier = Modifier.clickable(onClick = onFavorites),
        )
        ListItem(
            headlineContent = { Text("Kotak notifikasi") },
            leadingContent = { Icon(Icons.Default.NotificationsNone, null) },
            modifier = Modifier.clickable(onClick = onInbox),
        )
        HorizontalDivider(Modifier.padding(20.dp), color = Surface)
        NotificationControls(vm)
        HorizontalDivider(Modifier.padding(20.dp), color = Surface)
        TextButton(
            onClick = { openWeb(context, "https://aznime.com/privacy") },
            modifier = Modifier.padding(horizontal = 8.dp),
        ) {
            Text("Kebijakan privasi")
        }
        TextButton(
            onClick = { openWeb(context, "https://aznime.com/credit") },
            modifier = Modifier.padding(horizontal = 8.dp),
        ) {
            Text("Tim di balik AzNime")
        }
        TextButton(
            onClick = { openWeb(context, "https://aznime.com") },
            modifier = Modifier.padding(horizontal = 8.dp),
        ) {
            Text("Buka situs AzNime")
        }
        if (s.user != null)
            TextButton(onClick = { vm.logout() }, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text("Keluar dari akun", color = MaterialTheme.colorScheme.error)
            }
        Text(
            "AzNime ${BuildConfig.VERSION_NAME}",
            color = Muted,
            modifier = Modifier.padding(20.dp),
        )
    }
}

@Composable
fun InboxScreen(vm: MainViewModel, onOpen: (String) -> Unit) {
    val entries by vm.inbox.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.inbox() }
    LazyColumn {
        item { PageTitle("Notifikasi") }
        if (entries.isEmpty())
            item { ErrorPane("Notifikasi yang diterima akan tersimpan di sini.") }
        items(entries, key = { it.id }) { e ->
            ListItem(
                headlineContent = { Text(e.title) },
                supportingContent = { Text(e.body) },
                modifier = Modifier.clickable { onOpen(e.path) },
            )
            HorizontalDivider(color = Surface)
        }
    }
}

@Composable
private fun NotificationControls(vm: MainViewModel) {
    val s by vm.settings.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var ready by remember { mutableStateOf<Boolean?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val permission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
            if (allowed) vm.savePush(s.preferences.copy(enabled = true))
            else
                message =
                    "Izin notifikasi belum diberikan. Ubah melalui pengaturan Android jika diperlukan."
        }
    LaunchedEffect(s.user?.id) {
        if (s.token != null) {
            vm.refreshPush()
            try {
                ready = PushRegistration.refresh(context.applicationContext as AzNimeApplication)
            } catch (_: Exception) {
                ready = false
            }
        }
    }
    Column(Modifier.padding(vertical = 16.dp)) {
        Text(
            "Notifikasi",
            style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.padding(horizontal = 20.dp),
        )
        if (s.user == null)
            Text(
                "Masuk untuk mengatur notifikasi akun.",
                color = Muted,
                modifier = Modifier.padding(20.dp),
            )
        else {
            if (ready == false)
                Text(
                    "Pengumuman dan pembaruan masuk secara berkala. Notifikasi episode instan memerlukan Firebase.",
                    color = Muted,
                    modifier = Modifier.padding(20.dp),
                )
            val p = s.preferences
            ListItem(
                headlineContent = { Text("Aktifkan notifikasi") },
                trailingContent = {
                    Switch(
                        p.enabled,
                        { enabled ->
                            if (enabled && Build.VERSION.SDK_INT >= 33)
                                permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                            else vm.savePush(p.copy(enabled = enabled))
                        },
                        enabled = ready != null,
                    )
                },
            )
            listOf(
                    Triple("Episode terbaru", p.episodes, "episodes"),
                    Triple("Anime yang diikuti", p.following, "following"),
                    Triple("Pengumuman", p.announcements, "announcements"),
                    Triple("Pembaruan aplikasi", p.updates, "updates"),
                )
                .forEach { (label, value, key) ->
                    ListItem(
                        headlineContent = { Text(label) },
                        trailingContent = {
                            Switch(
                                value,
                                { v ->
                                    vm.savePush(
                                        when (key) {
                                            "episodes" -> p.copy(episodes = v)
                                            "following" -> p.copy(following = v)
                                            "announcements" -> p.copy(announcements = v)
                                            else -> p.copy(updates = v)
                                        }
                                    )
                                },
                            )
                        },
                    )
                }
            message?.let { Text(it, color = Muted, modifier = Modifier.padding(20.dp)) }
            TextButton(
                onClick = { vm.linkTelegram { openWeb(context, it) } },
                modifier = Modifier.padding(horizontal = 8.dp),
            ) {
                Text("Hubungkan Telegram →")
            }
            Text(
                "Anime yang diikuti berasal dari favorit di aplikasi.",
                color = Muted,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
            )
        }
    }
}

@Composable
fun NotificationSettings(vm: MainViewModel) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) { NotificationControls(vm) }
}
