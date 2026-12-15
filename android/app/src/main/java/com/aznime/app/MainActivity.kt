package com.aznime.app

import androidx.lifecycle.compose.collectAsStateWithLifecycle
import android.Manifest
import android.content.Intent
import android.os.Build
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.aznime.app.notifications.BroadcastJob
import com.aznime.app.notifications.PushRegistration
import android.net.Uri
import android.os.Bundle
import androidx.activity.*
import androidx.activity.compose.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.*
import com.aznime.app.data.AnimeCard
import com.aznime.app.player.NativePlayer
import com.aznime.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {
    private val path = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.BLACK),
        )
        path.value = intent.getStringExtra("path")
        setContent {
            AzNimeTheme {
                val vm: MainViewModel = viewModel()
                val pending by path.collectAsStateWithLifecycle()
                AzNimeApp(vm, pending) { path.value = null }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        path.value = intent.getStringExtra("path")
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AzNimeApp(vm: MainViewModel, pendingPath: String?, consumePath: () -> Unit) {
    val settings by vm.settings.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val notice by vm.notice.collectAsStateWithLifecycle()
    LaunchedEffect(notice) { notice?.let { snackbar.showSnackbar(it); vm.notice.value = null } }
    var splash by remember { mutableStateOf(true) }
    var player by remember { mutableStateOf<String?>(null) }
    var returnPath by remember { mutableStateOf<String?>(null) }
    var fullscreen by remember { mutableStateOf(false) }
    var extras by remember { mutableStateOf(false) }
    LaunchedEffect(settings.ready, settings.token) {
        if (settings.ready && settings.token == null) {
            player = null
            returnPath = null
            fullscreen = false
            extras = false
            consumePath()
        }
    }
    var maintenance by remember { mutableStateOf<com.aznime.app.data.AppMaintenance?>(null) }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // Kirim pengumuman yang tertunda sebagai notifikasi sistem saat aplikasi dibuka.
            runCatching {
                com.aznime.app.notifications.BroadcastJob.sync(vm.getApplication<AzNimeApplication>())
            }
            while (true) {
                try {
                    vm.repo.api.config().maintenance?.let { maintenance = it }
                } catch (cancelled: kotlinx.coroutines.CancellationException) {
                    throw cancelled
                } catch (_: Exception) { /* Retain the last confirmed state until the next check. */ }
                delay(if (maintenance?.enabled == true) 30_000L else 120_000L)
            }
        }
    }
    LaunchedEffect(Unit) { delay(650); splash = false }
    if (settings.accepted && settings.onboarded) AppUpdatePrompt(vm.repo.http)
    Box(Modifier.fillMaxSize().background(Canvas)) {
        when {
            splash || !settings.ready -> SplashScreen()
            maintenance?.enabled == true -> Box(
                Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), contentAlignment = Alignment.Center
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Brand()
                    Text("Pemeliharaan aplikasi", style = MaterialTheme.typography.titleLarge)
                    Text(maintenance?.message.orEmpty(), color = Muted)
                    Text("Status diperiksa kembali setiap 30 detik.", style = MaterialTheme.typography.bodySmall)
                }
            }
            !settings.accepted -> Box(Modifier.safeDrawingPadding()) { Disclaimer { vm.accept() } }
            !settings.onboarded -> Box(Modifier.safeDrawingPadding()) { Onboarding(settings.reduceMotion) { vm.onboardingDone() } }
            settings.token == null -> Box(Modifier.safeDrawingPadding()) { LoginScreen(vm) }
            else -> {
                NotificationSetup()
                if (player == null) com.aznime.app.web.SharedWebUi(vm, pendingPath ?: returnPath, { consumePath(); returnPath = null },
                    { returnPath = "/watch/$it"; player = it }, { extras = true })
                if (extras) {
                    BackHandler { extras = false }
                    Scaffold(containerColor = Canvas, modifier = Modifier.fillMaxSize().safeDrawingPadding(), topBar = {
                        TopAppBar(title = { Text("Notifikasi") },
                            navigationIcon = { IconButton(onClick = { extras = false }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Kembali") } })
                    }) { padding -> Box(Modifier.fillMaxSize().padding(padding)) {
                        InboxScreen(vm) { returnPath = it; extras = false }
                    } }
                }
                player?.let { id ->
                    val state by vm.watch.collectAsStateWithLifecycle()
                    LaunchedEffect(id) { vm.watch(id) }
                    BackHandler { if (fullscreen) fullscreen = false else player = null }
                    /* The last episode stays on screen while the next one resolves.
                       The player is never torn down between episodes, so switching
                       only swaps the media item. */
                    var shown by remember { mutableStateOf<com.aznime.app.data.WatchEpisode?>(null) }
                    LaunchedEffect(state.data) { state.data?.let { shown = it } }
                    val episode = state.data ?: shown
                    Box(Modifier.fillMaxSize().background(Canvas)) {
                        when {
                            episode != null -> NativePlayer(episode, vm, fullscreen, { fullscreen = it }, { player = it }) { fullscreen = false; player = null }
                            state.error != null -> ErrorPane(state.error!!, { vm.watch(id, true) })
                            else -> LoadingPane()
                        }
                    }
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).safeDrawingPadding().padding(bottom = 64.dp))
    }
}

private data class Tab(val route: String, val label: String, val icon: ImageVector)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AzNimeLegacyApp(vm: MainViewModel, pendingPath: String?, consumePath: () -> Unit) {
    val settings by vm.settings.collectAsStateWithLifecycle()
    if (settings.accepted && settings.onboarded) AppUpdatePrompt(vm.repo.http)
    var splash by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        delay(650)
        splash = false
    }
    Box(Modifier.fillMaxSize().background(Canvas)) {
        when {
            splash || !settings.ready -> SplashScreen()
            !settings.accepted -> Box(Modifier.safeDrawingPadding()) { Disclaimer { vm.accept() } }
            !settings.onboarded ->
                Box(Modifier.safeDrawingPadding()) { Onboarding(reduceMotion = settings.reduceMotion) { vm.onboardingDone() } }
            settings.token == null ->
                Box(Modifier.safeDrawingPadding()) { LoginScreen(vm) }
            else -> {
                val nav = rememberNavController()
                val entry by nav.currentBackStackEntryAsState()
                val route = entry?.destination?.route ?: "home"
                var fullscreen by remember { mutableStateOf(false) }
                val snackbar = remember { SnackbarHostState() }
                val notice by vm.notice.collectAsStateWithLifecycle()
                val tabs = remember {
                    listOf(
                        Tab("home", "Beranda", Icons.Default.Home),
                        Tab("catalog", "Katalog", Icons.Default.Search),
                        Tab("schedule", "Jadwal", Icons.Default.CalendarMonth),
                        Tab("history", "Riwayat", Icons.Default.History),
                        Tab("account", "Akun", Icons.Default.PersonOutline),
                    )
                }
                fun go(r: String) {
                    nav.navigate(r) { launchSingleTop = true }
                }
                fun watch(id: String) {
                    fullscreen = false
                    go("watch/${Uri.encode(id)}")
                }
                fun card(c: AnimeCard) {
                    c.id?.let {
                        if (c.kind == "episode") watch(it) else go("anime/${Uri.encode(it)}")
                    }
                }
                fun path(p: String) {
                    when {
                        Regex("^/anime/[a-zA-Z0-9._-]+$").matches(p) ->
                            go("anime/${Uri.encode(p.substringAfterLast('/'))}")
                        Regex("^/watch/[a-zA-Z0-9._-]+$").matches(p) ->
                            watch(p.substringAfterLast('/'))
                        else -> go("home")
                    }
                }
                LaunchedEffect(pendingPath) {
                    if (pendingPath != null) {
                        path(pendingPath)
                        consumePath()
                    }
                }
                LaunchedEffect(notice) {
                    notice?.let {
                        snackbar.showSnackbar(it)
                        vm.notice.value = null
                    }
                }
                LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { vm.refreshPush() }
                BackHandler(fullscreen) { fullscreen = false }
                val watching = route.startsWith("watch/")
                Scaffold(
                    containerColor = Canvas,
                    snackbarHost = { SnackbarHost(snackbar) },
                    topBar = {
                        if (!fullscreen && !watching)
                            TopAppBar(
                                title = { Brand() },
                                navigationIcon = {
                                    if (tabs.none { it.route == route })
                                        IconButton(onClick = { nav.popBackStack() }) {
                                            Icon(Icons.AutoMirrored.Filled.ArrowBack, "Kembali")
                                        }
                                },
                                actions = {
                                    IconButton(onClick = { go("inbox") }) {
                                        Icon(Icons.Default.NotificationsNone, "Notifikasi")
                                    }
                                },
                                colors = TopAppBarDefaults.topAppBarColors(containerColor = Canvas),
                            )
                    },
                    bottomBar = {
                        if (!fullscreen && !watching)
                            NavigationBar(containerColor = Canvas, tonalElevation = 0.dp) {
                                tabs.forEach { t ->
                                    NavigationBarItem(
                                        selected = route == t.route,
                                        onClick = {
                                            nav.navigate(t.route) {
                                                popUpTo("home") { saveState = true }
                                                launchSingleTop = true
                                                restoreState = true
                                            }
                                        },
                                        icon = { Icon(t.icon, t.label, Modifier.size(22.dp)) },
                                        label = { Text(t.label) },
                                        colors =
                                            NavigationBarItemDefaults.colors(
                                                indicatorColor = Surface,
                                                selectedIconColor = Accent,
                                                selectedTextColor = Accent,
                                            ),
                                    )
                                }
                            }
                    },
                ) { padding ->
                    NavHost(
                        nav,
                        startDestination = "home",
                        modifier =
                            if (fullscreen) Modifier.fillMaxSize()
                            else Modifier.fillMaxSize().padding(padding),
                    ) {
                        composable("home") {
                            HomeScreen(vm, ::card) { filter ->
                                vm.query("", filter)
                                go("catalog")
                            }
                        }
                        composable("catalog") { CatalogScreen(vm, ::card) }
                        composable("schedule") {
                            ScheduleScreen(vm) { go("anime/${Uri.encode(it)}") }
                        }
                        composable("history") { HistoryScreen(vm, ::watch) }
                        composable("account") {
                            AccountScreen(vm, { go("login") }, { go("favorites") }, { go("inbox") }, { go("settings") })
                        }
                        composable("settings") { SettingsScreen(vm) }
                        composable("favorites") {
                            FavoritesScreen(vm) { go("anime/${Uri.encode(it)}") }
                        }
                        composable("inbox") { InboxScreen(vm, ::path) }
                        composable("login") {
                            LaunchedEffect(settings.token) {
                                if (settings.token != null) nav.popBackStack()
                            }
                            LoginScreen(vm)
                        }
                        composable("anime/{id}") { back ->
                            val id = back.arguments?.getString("id") ?: return@composable
                            DetailScreen(id, vm, ::watch, ::card) { go("login") }
                        }
                        composable("watch/{id}") { back ->
                            val id = back.arguments?.getString("id") ?: return@composable
                            val s by vm.watch.collectAsStateWithLifecycle()
                            LaunchedEffect(id, settings.token, settings.adult) { vm.watch(id) }
                            when {
                                s.loading -> LoadingPane()
                                s.error != null ->
                                    Column {
                                        ErrorPane(s.error!!, { vm.watch(id) })
                                        if (settings.token == null)
                                            Button(
                                                onClick = { go("login") },
                                                modifier =
                                                    Modifier.align(Alignment.CenterHorizontally),
                                            ) {
                                                Text("Masuk dengan Google")
                                            }
                                        TextButton(onClick = { nav.popBackStack() }) {
                                            Text("Kembali")
                                        }
                                    }
                                s.data != null ->
                                    NativePlayer(
                                        s.data!!,
                                        vm,
                                        fullscreen,
                                        { fullscreen = it },
                                        ::watch,
                                    ) {
                                        fullscreen = false
                                        nav.popBackStack()
                                    }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NotificationSetup() {
    val context = androidx.compose.ui.platform.LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) {
        val app = context.applicationContext as AzNimeApplication
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED
        ) launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
        runCatching { PushRegistration.refresh(app) }
        runCatching { BroadcastJob.configure(app, true) }
    }
}
