package com.aznime.app.web

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.webkit.*
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.webkit.*
import com.aznime.app.BuildConfig
import com.aznime.app.data.History
import com.aznime.app.ui.MainViewModel
import com.google.gson.Gson
import com.google.gson.JsonObject
import java.io.ByteArrayInputStream
import java.util.UUID
import kotlinx.coroutines.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

private const val LOCAL = "https://appassets.androidplatform.net"

/** Local website assets, an origin-scoped main-frame bridge, and isolated public HTTP. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
private class SiteFrame(context: Context, private val vm: MainViewModel, private val scope: CoroutineScope,
    private val nativePlayer: (String) -> Unit, private val extras: () -> Unit,
    private val inAppBrowser: (String, String) -> Unit) : FrameLayout(context) {
    val browser = WebView(context)
    private val gson = Gson()
    private val public = PublicNetwork(PublicNetwork.posterCache(context.cacheDir))
    private val transport = UUID.randomUUID().toString()
    private var ready = false
    private var pendingRoute: String? = null
    private var fullscreen: View? = null
    private var fullCallback: WebChromeClient.CustomViewCallback? = null
    private val loader = WebViewAssetLoader.Builder()
        .addPathHandler("/", WebViewAssetLoader.PathHandler { path -> asset(path) }) .build()
    private fun asset(path: String): WebResourceResponse? {
        if (path.contains("..") || path.contains('\\') || path.isBlank()) return null
        val file = if (path == "index.html") path else path
        val mime = when (file.substringAfterLast('.')) { "js" -> "application/javascript"; "css" -> "text/css"; "html" -> "text/html"; "woff2" -> "font/woff2"; "svg" -> "image/svg+xml"; "webp" -> "image/webp"; "png" -> "image/png"; "jpg", "jpeg" -> "image/jpeg"; "gif" -> "image/gif"; "json" -> "application/json"; else -> "application/octet-stream" }
        val stream = runCatching { context.assets.open("site/$file") }.getOrElse { runCatching { context.assets.open("site/public/$file") }.getOrNull() } ?: return null
        return WebResourceResponse(mime, "UTF-8", stream)
    }
    private fun error(status: Int = 502): WebResourceResponse = WebResourceResponse("text/plain", "UTF-8", status, "Unavailable", mapOf("Cache-Control" to "no-store", "Content-Security-Policy" to "sandbox; default-src 'none'", "X-Content-Type-Options" to "nosniff"), ByteArrayInputStream("Sumber belum tersedia.".toByteArray()))
    init {
        setBackgroundColor(android.graphics.Color.BLACK); addView(browser, LayoutParams(-1, -1))
        browser.setBackgroundColor(android.graphics.Color.BLACK)
        browser.settings.apply {
            javaScriptEnabled = true; useWideViewPort = true; loadWithOverviewMode = false; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW; safeBrowsingEnabled = true
            javaScriptCanOpenWindowsAutomatically = false; setSupportMultipleWindows(true)
            mediaPlaybackRequiresUserGesture = true; setGeolocationEnabled(false)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
        WebViewCompat.addWebMessageListener(browser, "AznimeNative", setOf(LOCAL)) { _, message, origin, mainFrame, reply ->
            if (mainFrame && origin.toString().trimEnd('/') == LOCAL && browser.url?.substringBefore('#') == "$LOCAL/index.html") {
                val raw = message.data.orEmpty()
                if (raw.length <= 65536) scope.launch {
                    var id = 0
                    val answer = JsonObject()
                    try {
                        val request = gson.fromJson(raw, JsonObject::class.java); id = request["id"].asInt
                        val method = request["method"].asString
                        val data = request["data"]?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
                        val value = withContext(Dispatchers.IO) { call(method, data) }
                        answer.add("value", gson.toJsonTree(value))
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { answer.addProperty("error", "Permintaan belum bisa diselesaikan. Coba lagi.") }
                    answer.addProperty("id", id); if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) reply.postMessage(answer.toString())
                }
            }
        }
        }
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = request.isForMainFrame
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val uri = request.url
                /* Bingkai pemutar yang mengunci dirinya ke nimegami.id tetap
                   ditampilkan di dalam pemutar: balasannya diambil aplikasi
                   supaya header frame-ancestors tidak terbawa. */
                if (uri.scheme == "https" && public.frameable(uri.host.orEmpty()) && !request.isForMainFrame &&
                    request.requestHeaders.entries.any { it.key.equals("Sec-Fetch-Dest", true) && it.value in setOf("iframe", "frame", "embed", "object") }) {
                    return runCatching { public.embedFrame(uri.toString()) }.getOrNull()
                }
                if (uri.scheme != "https" || uri.host != "appassets.androidplatform.net") return null
                return try {
                    when (uri.path) {
                        "/native/source" -> {
                            if (request.requestHeaders["X-Aznime-Transport"] != transport) error(403)
                            else {
                                val text = Uri.decode(request.requestHeaders["X-Aznime-Headers"].orEmpty())
                                val headers = runCatching { gson.fromJson(text, JsonObject::class.java).entrySet().associate { it.key to it.value.asString } }.getOrDefault(emptyMap())
                                public.resource(uri.getQueryParameter("u").orEmpty(), uri.getQueryParameter("method") ?: "GET", headers, true, uri.getQueryParameter("redirect") != "manual")
                            }
                        }
                        "/api/img", "/api/video", "/api/manhwa-page" -> {
                            val target = uri.getQueryParameter("u") ?: uri.getQueryParameter("url")
                            if (target == null) error(404) else {
                                val headers = mutableMapOf<String, String>()
                                request.requestHeaders.entries.firstOrNull { it.key.equals("Range", true) }?.let { headers["Range"] = it.value }
                                (uri.getQueryParameter("referer") ?: uri.getQueryParameter("ref"))?.let { headers["Referer"] = PublicNetwork.url(it).toString() }
                                val image = uri.path == "/api/img"
                                val source = if (image) MediaPolicy.thumbnail(PublicNetwork.url(target),
                                    uri.getQueryParameter("w")?.toIntOrNull(), uri.getQueryParameter("h")?.toIntOrNull()).toString() else target
                                public.resource(source, request.method, headers, false, image = image)
                            }
                        }
                        else -> loader.shouldInterceptRequest(uri) ?: error(404)
                    }
                } catch (_: Exception) { error() }
            }
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(v: WebView?, dialog: Boolean, gesture: Boolean, m: android.os.Message?): Boolean = false
            override fun onPermissionRequest(request: PermissionRequest) { request.deny() }
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (fullscreen != null) { callback.onCustomViewHidden(); return }
                bars(true); fullscreen = view; fullCallback = callback; browser.visibility = View.INVISIBLE; addView(view, LayoutParams(-1, -1))
            }
            override fun onHideCustomView() { exitFullscreen() }
        }
        browser.setDownloadListener { _, _, _, _, _ -> /* Downloads require an explicit link through the main-frame bridge. */ }
        browser.loadUrl("$LOCAL/index.html")
    }
    private suspend fun call(method: String, data: JsonObject): Any? = when (method) {
        "ready" -> { withContext(Dispatchers.Main) { ready = true; pendingRoute?.let { navigate(it) }; pendingRoute = null }; true }
        "transport" -> transport
        "bootstrap" -> mapOf("preferences" to prefs())
        "preferences.get" -> prefs()
        "preferences.set" -> { for (key in listOf("adult", "saveHistory", "reduceMotion")) if (data[key]?.isJsonPrimitive == true && data[key].asJsonPrimitive.isBoolean) vm.store.preference(key, data[key].asBoolean); true }
        "account" -> account(data)
        "publicPost" -> {
            val headers = data["headers"]?.asJsonObject?.entrySet()?.associate { it.key to it.value.asString } ?: emptyMap()
            public.fetch(data["url"].asString, "POST", headers, data["body"]?.asString).use { r ->
                require((r.body?.contentLength() ?: 0) <= 10_000_000)
                val source = r.body?.source(); source?.request(10_000_001); require((source?.buffer?.size ?: 0) <= 10_000_000); val body = source?.readUtf8().orEmpty()
                mapOf("status" to r.code, "headers" to mapOf("Content-Type" to r.header("Content-Type")), "body" to body)
            }
        }
        "browser" -> {
            /* Sumber yang memasang frame-ancestors tidak bisa dibingkai, tetapi
               tetap boleh dibuka sebagai halaman penuh. Dibuka di dalam aplikasi
               supaya penonton tidak dilempar ke Chrome. */
            val target = Uri.parse(data["url"].asString)
            require(target.scheme == "https" && target.toString().length <= 4096)
            val label = data["title"]?.asString?.take(80).orEmpty()
            withContext(Dispatchers.Main) { pause(); inAppBrowser(target.toString(), label) }
            true
        }
        "external" -> { val u = Uri.parse(data["url"].asString); require(u.scheme in setOf("https", "mailto") && u.toString().length <= 4096); withContext(Dispatchers.Main) { context.startActivity(Intent(Intent.ACTION_VIEW, u)) }; true }
        "logout", "reauth" -> { vm.repo.logout(); true }
        "warmMedia" -> {
            /* Dipanggil halaman begitu tautan BerkasDrive didapat, jauh sebelum
               pemutar meminta ujung berkas. Tidak ditunggu. */
            val url = data["url"].asString
            require(url.length <= 2048)
            scope.launch(Dispatchers.IO) { public.warmTail(url) }
            true
        }
        "nativePlayer" -> { val id = data["episodeId"].asString; require(Regex("[a-zA-Z0-9._-]{1,300}").matches(id)); withContext(Dispatchers.Main) { nativePlayer(id) }; true }
        "extras" -> { withContext(Dispatchers.Main) { extras() }; true }
        else -> error("Operasi tidak diizinkan.")
    }
    private fun prefs() = vm.settings.value.let { mapOf("adult" to it.adult, "saveHistory" to it.saveHistory, "reduceMotion" to it.reduceMotion) }
    private suspend fun account(data: JsonObject): Map<String, Any> {
        val path = Uri.parse(data["path"].asString)
        require(path.scheme == null && path.authority == null && path.fragment == null)
        val route = mapOf("/api/auth/me" to "me", "/api/auth/logout" to "auth/logout", "/api/history" to "history", "/api/history/sync" to "history/sync", "/api/favorites" to "favorites")[path.path] ?: error("Operasi akun tidak dikenal.")
        val method = data["method"]?.asString ?: "GET"
        val permitted = when (route) { "me" -> setOf("GET"); "auth/logout", "history/sync" -> setOf("POST"); else -> setOf("GET", "POST", "DELETE") }
        require(method in permitted)
        if (route == "auth/logout") {
            vm.repo.logout()
            return mapOf("status" to 200, "body" to "{\"ok\":true}")
        }
        if (route == "history" && method == "GET") return mapOf("status" to 200, "body" to gson.toJson(mapOf("items" to vm.repo.history())))
        val base = BuildConfig.API_BASE_URL.trimEnd('/') + "/api/mobile/v1/" + route
        val query = path.getQueryParameter("animeId")?.takeIf { it.isNotBlank() && it.length <= 200 }
        val b = Request.Builder().url(base + if (query != null && route == "history" && method == "DELETE") "?animeId=" + Uri.encode(query) else "")
        val text = if (route == "favorites" && method == "DELETE" && query != null) gson.toJson(mapOf("animeId" to query)) else data["body"]?.takeUnless { it.isJsonNull }?.asString ?: "{}"; require(text.length <= 32768)
        if (method == "GET") b.get() else b.method(method, text.toRequestBody("application/json".toMediaType()))
        val result = vm.repo.http.newCall(b.build()).execute().use { r ->
            val body = r.body?.string().orEmpty(); require(body.length <= 2_000_000)
            mapOf("status" to r.code, "body" to body)
        }
        if (result["status"] == 401) vm.store.logout()
        if (result["status"] in listOf(200, 201)) {
            if (route == "favorites" && method in listOf("POST", "DELETE")) runCatching {
                val ids = vm.repo.api.favorites().items.map { it.animeId }
                val prefs = vm.repo.api.preferences()
                vm.store.push(vm.repo.api.preferences(prefs.copy(followed_anime_ids = ids)))
            }
            if (route == "history" && method == "POST") runCatching { vm.store.record(gson.fromJson(text, History::class.java)) }
            if (route == "history" && method == "DELETE" && query != null) vm.store.history(vm.store.history().filterNot { it.animeId == query })
        }
        return result
    }
    fun navigate(path: String) { if (!ready) { pendingRoute = path; return }; if (path.startsWith('/') && !path.startsWith("//")) browser.evaluateJavascript("window.__aznimeNavigate&&window.__aznimeNavigate(${gson.toJson(path)})", null) }
    fun back() { if (fullscreen != null) exitFullscreen() else if (browser.canGoBack()) browser.goBack() else navigate("/") }
    private var originalOrientation: Int? = null
    private fun bars(hidden: Boolean) {
        val activity = context as? android.app.Activity ?: return
        if (hidden) {
            originalOrientation = activity.requestedOrientation
            activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else {
            originalOrientation?.let { activity.requestedOrientation = it }
            originalOrientation = null
        }
        WindowCompat.getInsetsController(activity.window, this).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (hidden) hide(WindowInsetsCompat.Type.systemBars()) else show(WindowInsetsCompat.Type.systemBars())
        }
    }
    private fun exitFullscreen() { if (fullscreen == null) return; bars(false); fullscreen?.let { removeView(it) }; fullscreen = null; browser.visibility = View.VISIBLE; fullCallback?.onCustomViewHidden(); fullCallback = null }
    fun pause() { browser.evaluateJavascript("document.querySelectorAll('video,audio').forEach(v=>v.pause())", null); browser.onPause() }
    fun close() { exitFullscreen(); browser.stopLoading(); removeView(browser); browser.destroy() }
}

/**
 * Halaman pihak ketiga yang menolak dibingkai tetap boleh dibuka sebagai
 * dokumen penuh. Pemutarnya berjalan di WebView ini, di dalam aplikasi, dan
 * tombol tutup mengembalikan ke episode.
 */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
private class BrowserFrame(context: Context) : FrameLayout(context) {
    val web = WebView(context)
    private var custom: View? = null
    init {
        setBackgroundColor(android.graphics.Color.BLACK)
        web.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            loadWithOverviewMode = true
            useWideViewPort = true
            userAgentString = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (custom != null) { callback.onCustomViewHidden(); return }
                custom = view
                web.visibility = View.INVISIBLE
                addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            }
            override fun onHideCustomView() {
                custom?.let { removeView(it) }
                custom = null
                web.visibility = View.VISIBLE
            }
        }
        addView(web)
    }
    fun close() { web.stopLoading(); web.loadUrl("about:blank"); removeView(web); web.destroy() }
}

@Composable
private fun InAppBrowser(url: String, title: String, onClose: () -> Unit, onExternal: (String) -> Unit) {
    var frame by remember { mutableStateOf<BrowserFrame?>(null) }
    BackHandler { onClose() }
    DisposableEffect(Unit) { onDispose { frame?.close(); frame = null } }
    Column(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding()) {
        Row(
            Modifier.fillMaxWidth().background(Color(0xFF101014)).padding(horizontal = 6.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onClose) { Text("Tutup") }
            Text(
                title.ifBlank { "Sumber" },
                color = Color(0xFFE4E4E7),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { onExternal(url) }) { Text("Browser") }
        }
        AndroidView(
            factory = { BrowserFrame(it).also { f -> frame = f; f.web.loadUrl(url) } },
            modifier = Modifier.fillMaxSize(),
        )
    }
}

@Composable
fun SharedWebUi(vm: MainViewModel, pendingPath: String?, consumePath: () -> Unit, nativePlayer: (String) -> Unit, extras: () -> Unit) {
    val context = LocalContext.current
    val supported = remember { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && (WebView.getCurrentWebViewPackage()?.versionName?.substringBefore('.')?.toIntOrNull() ?: 0) >= 111 }
    if (!supported) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), verticalArrangement = Arrangement.Center) {
            Text("Perbarui Android System WebView atau Chrome untuk membuka antarmuka AzNime.")
            TextButton(onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=com.google.android.webview"))) }) { Text("Perbarui WebView") }
        }
        return
    }
    val scope = rememberCoroutineScope()
    var frame by remember { mutableStateOf<SiteFrame?>(null) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) frame?.pause() else if (event == Lifecycle.Event.ON_START) frame?.browser?.onResume() }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); frame?.close(); frame = null }
    }
    LaunchedEffect(pendingPath, frame) { if (pendingPath != null && frame != null) { frame?.navigate(pendingPath); consumePath() } }
    var sheet by remember { mutableStateOf<Pair<String, String>?>(null) }
    BackHandler(enabled = sheet == null) { frame?.back() }
    Box(Modifier.fillMaxSize()) {
        AndroidView(
            factory = { SiteFrame(it, vm, scope, nativePlayer, extras) { url, title -> sheet = url to title }.also { f -> frame = f } },
            modifier = Modifier.fillMaxSize().safeDrawingPadding(),
        )
        sheet?.let { (url, title) ->
            InAppBrowser(
                url = url,
                title = title,
                onClose = { sheet = null; frame?.browser?.onResume() },
                onExternal = { target ->
                    sheet = null
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target))) }
                },
            )
        }
    }
}
