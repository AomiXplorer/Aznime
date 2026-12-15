package com.aznime.app.player

import android.content.pm.ActivityInfo
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.annotation.OptIn
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.*
import androidx.lifecycle.*
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.*
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.*
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import com.aznime.app.AzNimeApplication
import com.aznime.app.data.*
import com.aznime.app.ui.*
import kotlinx.coroutines.*

@OptIn(UnstableApi::class)
@Composable
fun NativePlayer(
    e: WatchEpisode,
    vm: MainViewModel,
    fullscreen: Boolean,
    onFullscreen: (Boolean) -> Unit,
    onEpisode: (String) -> Unit,
    onBack: () -> Unit,
) {
    val activity = LocalActivity.current ?: return
    val owner = LocalLifecycleOwner.current
    val app = activity.application as AzNimeApplication
    var selected by
        remember(e.id) { mutableIntStateOf(e.servers.indexOfFirst { it.native }.coerceAtLeast(0)) }
    val source = e.servers.getOrNull(selected)
    var failed by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var menu by remember { mutableStateOf(false) }
    var ready by remember { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    var heights by remember { mutableStateOf<List<Int>>(emptyList()) }
    var resume by remember(e.id) { mutableStateOf<Pair<Long, Boolean>?>(null) }
    /* One player for the whole screen: moving to the next episode replaces the
       media item instead of building a new player and surface, which is what
       made episode switching feel like a reload. */
    val sourceFactory =
        remember { OkHttpDataSource.Factory(vm.repo.mediaHttp).setUserAgent("AzNime-Android") }
    val player =
        remember {
            ExoPlayer.Builder(activity.applicationContext)
                .setMediaSourceFactory(DefaultMediaSourceFactory(sourceFactory))
                .setLoadControl(
                    DefaultLoadControl.Builder()
                        .setBufferDurationsMs(15000, 45000, 1500, 3000)
                        .setTargetBufferBytes(24 * 1024 * 1024)
                        .build()
                )
                .build()
        }
    /* The listener and the lifecycle observer outlive a single episode, so they
       read the current one through a holder instead of capturing a stale value. */
    val current = rememberUpdatedState(e)
    fun save() {
        if (ready) {
            val time = player.currentPosition / 1000
            app.scope.launch { vm.repo.record(current.value, time) }
        }
    }
    DisposableEffect(player, owner) {
        val listener =
            object : Player.Listener {
                override fun onPlaybackStateChanged(s: Int) {
                    loading = s == Player.STATE_BUFFERING
                    if (s == Player.STATE_READY) {
                        ready = true
                        failed = null
                    }
                }

                override fun onPlayerError(error: PlaybackException) {
                    loading = false
                    failed = "Video belum bisa diputar. Coba muat ulang atau pilih server lain."
                }

                override fun onTracksChanged(t: Tracks) {
                    heights =
                        t.groups
                            .filter { it.type == C.TRACK_TYPE_VIDEO }
                            .flatMap { g ->
                                (0 until g.length)
                                    .map { g.getTrackFormat(it).height }
                                    .filter { it > 0 }
                            }
                            .distinct()
                            .sortedDescending()
                }
            }
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                save()
                player.pause()
            }
        }
        player.addListener(listener)
        owner.lifecycle.addObserver(observer)
        onDispose {
            save()
            player.removeListener(listener)
            owner.lifecycle.removeObserver(observer)
            player.release()
        }
    }
    DisposableEffect(fullscreen) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val insets = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        if (fullscreen) {
            activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            insets.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            insets.show(WindowInsetsCompat.Type.systemBars())
        }
        onDispose {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            insets.show(WindowInsetsCompat.Type.systemBars())
        }
    }
    LaunchedEffect(source?.url, retry, player) {
        failed = null
        ready = false
        if (source?.native == true && source.url != null) {
            sourceFactory.setDefaultRequestProperties(source.headers)
            val position = resume ?: (vm.store.position(e.id) * 1000 to true)
            resume = null
            loading = true
            val item = MediaItem.Builder().setUri(source.url)
            if (source.type == "hls") item.setMimeType(MimeTypes.APPLICATION_M3U8)
            if (source.type == "dash" || source.url.substringBefore('?').endsWith(".mpd"))
                item.setMimeType(MimeTypes.APPLICATION_MPD)
            player.setMediaItem(item.build(), position.first)
            player.prepare()
            player.playWhenReady = position.second
        } else {
            player.pause()
            loading = false
            if (source?.url != null) vm.repo.record(e, vm.store.position(e.id))
        }
    }
    LaunchedEffect(player, e.id) {
        while (true) {
            delay(10000)
            if (ready) vm.repo.record(current.value, player.currentPosition / 1000)
        }
    }
    Column(Modifier.fillMaxSize().background(Canvas)) {
        if (!fullscreen)
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Kembali")
                }
                Text(
                    e.seriesTitle,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 2,
                    modifier = Modifier.weight(1f),
                )
            }
        Box(
            if (fullscreen) Modifier.weight(1f).fillMaxWidth()
            else Modifier.fillMaxWidth().aspectRatio(16f / 9f),
            contentAlignment = Alignment.Center,
        ) {
            if (source?.native == true) {
                AndroidView(
                    factory = {
                        PlayerView(it).apply {
                            this.player = player
                            setShowSubtitleButton(true)
                            setFullscreenButtonClickListener { onFullscreen(it) }
                        }
                    },
                    update = { it.player = player },
                    modifier = Modifier.fillMaxSize(),
                )
                if (loading) CircularProgressIndicator(Modifier.size(28.dp))
                if (failed != null)
                    Column(
                        Modifier.fillMaxSize().background(Canvas.copy(alpha = .9f)).padding(20.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Text(failed!!)
                        TextButton(
                            onClick = {
                                failed = null
                                loading = true
                                retry++
                                /* A refused stream is usually an expired media URL,
                                   so the cached episode is dropped and refetched. */
                                vm.watch(e.id, true)
                            }
                        ) {
                            Text("Coba lagi")
                        }
                    }
            } else if (source?.url != null) {
                EmbeddedPlayer(source, fullscreen, onFullscreen)
            } else {
                Column(Modifier.padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Belum ada server yang tersedia untuk episode ini.")
                    TextButton(onClick = { vm.watch(e.id) }) { Text("Muat ulang episode") }
                }
            }
            if (source?.url != null && failed == null) {
                Row(Modifier.align(Alignment.TopEnd).padding(6.dp)) {
                    e.prev?.id?.let { id ->
                        IconButton(onClick = { save(); onEpisode(id) },
                            modifier = Modifier.background(Canvas.copy(alpha = .65f), androidx.compose.foundation.shape.CircleShape)) {
                            Icon(Icons.Default.SkipPrevious, "Episode sebelumnya")
                        }
                    }
                    e.next?.id?.let { id ->
                        IconButton(onClick = { save(); onEpisode(id) },
                            modifier = Modifier.background(Canvas.copy(alpha = .65f), androidx.compose.foundation.shape.CircleShape)) {
                            Icon(Icons.Default.SkipNext, "Episode berikutnya")
                        }
                    }
                }
            }
            if (fullscreen)
                IconButton(
                    onClick = { onFullscreen(false) },
                    modifier = Modifier.align(Alignment.TopStart),
                ) {
                    Icon(Icons.Default.FullscreenExit, "Keluar layar penuh")
                }
        }
        if (!fullscreen)
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(18.dp)) {
                Text(e.title, style = MaterialTheme.typography.titleMedium)
                Text(source?.name ?: "Server tidak tersedia", color = Muted)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(onClick = { menu = !menu }, enabled = e.servers.isNotEmpty()) {
                        Icon(Icons.Default.Settings, null, Modifier.size(17.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Kualitas & server")
                    }
                    IconButton(onClick = { onFullscreen(true) }, enabled = source?.url != null) {
                        Icon(Icons.Default.Fullscreen, "Layar penuh")
                    }
                }
                if (menu) {
                    Text("Server dan resolusi", style = MaterialTheme.typography.labelLarge)
                    Row(
                        Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        e.servers.forEachIndexed { i, s ->
                            FilterChip(
                                selected == i,
                                {
                                    if (selected != i) {
                                        save()
                                        resume = if (source?.native == true) player.currentPosition to player.playWhenReady else null
                                        selected = i
                                    }
                                },
                                label = { Text(s.name) },
                            )
                        }
                    }
                    if (heights.size > 1 && source?.type == "hls")
                        Row(Modifier.horizontalScroll(rememberScrollState())) {
                            TextButton(
                                onClick = {
                                    player.trackSelectionParameters =
                                        player.trackSelectionParameters
                                            .buildUpon()
                                            .clearVideoSizeConstraints()
                                            .build()
                                }
                            ) {
                                Text("Otomatis")
                            }
                            heights.forEach { h ->
                                TextButton(
                                    onClick = {
                                        player.trackSelectionParameters =
                                            player.trackSelectionParameters
                                                .buildUpon()
                                                .setMaxVideoSize(Int.MAX_VALUE, h)
                                                .build()
                                    }
                                ) {
                                    Text("${h}p")
                                }
                            }
                        }
                    if (source?.native == true) {
                    Text("Kecepatan", style = MaterialTheme.typography.labelLarge)
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        listOf(.75f, 1f, 1.25f, 1.5f, 2f).forEach { s ->
                            TextButton(onClick = { player.setPlaybackSpeed(s) }) { Text("${s}×") }
                        }
                    }
                    } else Text("Kualitas dan kecepatan tersedia di pengaturan pemutar.", color = Muted)
                }
                HorizontalDivider(Modifier.padding(vertical = 12.dp), color = Surface)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(
                        onClick = {
                            e.prev?.id?.let {
                                save()
                                onEpisode(it)
                            }
                        },
                        enabled = e.prev?.id != null,
                    ) {
                        Text("← Sebelumnya")
                    }
                    TextButton(
                        onClick = {
                            e.next?.id?.let {
                                save()
                                onEpisode(it)
                            }
                        },
                        enabled = e.next?.id != null,
                    ) {
                        Text("Berikutnya →")
                    }
                }
            }
    }
}
