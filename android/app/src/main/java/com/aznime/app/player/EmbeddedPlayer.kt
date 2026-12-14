package com.aznime.app.player

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.view.View
import android.view.ViewGroup
import android.webkit.*
import android.widget.FrameLayout
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.aznime.app.data.VideoServer

/** Public embeds have no JS bridge, account headers, file access or external navigation. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
private class PlayerFrame(
    context: Context,
    private val source: VideoServer,
    private val onLoading: (Boolean) -> Unit,
    private val onError: (String?) -> Unit,
    private val onFullscreen: (Boolean) -> Unit,
) : FrameLayout(context) {
    val browser = WebView(context)
    private var custom: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null

    init {
        setBackgroundColor(android.graphics.Color.BLACK)
        addView(browser, LayoutParams(-1, -1))
        browser.setBackgroundColor(android.graphics.Color.BLACK)
        browser.settings.apply {
            javaScriptEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = false
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(true)
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
            builtInZoomControls = false
            displayZoomControls = false
        }
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.isForMainFrame && !EmbedPolicy.navigation(source.url.orEmpty(), request.url.toString())

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                onError(null)
                onLoading(true)
            }

            override fun onPageFinished(view: WebView, url: String?) { onLoading(false) }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    onLoading(false)
                    onError("Pemutar belum bisa dimuat. Muat ulang atau pilih server lain.")
                }
            }
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(view: WebView?, dialog: Boolean, gesture: Boolean, message: android.os.Message?): Boolean = false
            override fun onPermissionRequest(request: PermissionRequest) { request.deny() }
            override fun onShowCustomView(view: View, callback: WebChromeClient.CustomViewCallback) {
                if (custom != null) { callback.onCustomViewHidden(); return }
                custom = view
                customCallback = callback
                browser.visibility = View.INVISIBLE
                addView(view, LayoutParams(-1, -1))
                onFullscreen(true)
            }
            override fun onHideCustomView() { exitCustomView() }
        }
        val target = EmbedPolicy.url(source.url)
        if (target == null) onError("Alamat pemutar tidak valid.")
        else {
            // The referrer is public provider metadata. Never pass the account bearer token.
            val referer = source.headers.entries.firstOrNull { it.key.equals("Referer", true) }?.value
                ?.takeIf { EmbedPolicy.url(it) != null }
            browser.loadUrl(target.toString(), referer?.let { mapOf("Referer" to it) } ?: emptyMap())
        }
    }

    fun exitCustomView() {
        custom?.let { removeView(it) }
        val hadCustom = custom != null
        custom = null
        browser.visibility = View.VISIBLE
        customCallback?.onCustomViewHidden()
        customCallback = null
        if (hadCustom) onFullscreen(false)
    }

    fun pause() {
        browser.evaluateJavascript("document.querySelectorAll('video,audio').forEach(function(v){v.pause()})", null)
        browser.onPause()
    }

    fun close() {
        custom?.let { removeView(it) }
        custom = null
        customCallback?.onCustomViewHidden()
        customCallback = null
        browser.stopLoading()
        browser.onPause()
        (browser.parent as? ViewGroup)?.removeView(browser)
        browser.removeAllViews()
        browser.destroy()
    }
}

@Composable
fun EmbeddedPlayer(source: VideoServer, fullscreen: Boolean, onFullscreen: (Boolean) -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val currentFullscreen by rememberUpdatedState(onFullscreen)
    var frame by remember(source.url) { mutableStateOf<PlayerFrame?>(null) }
    var loading by remember(source.url) { mutableStateOf(true) }
    var error by remember(source.url) { mutableStateOf<String?>(null) }
    DisposableEffect(lifecycle, source.url) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) frame?.pause()
            if (event == Lifecycle.Event.ON_START) frame?.browser?.onResume()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); frame?.close(); frame = null }
    }
    LaunchedEffect(fullscreen) { if (!fullscreen) frame?.exitCustomView() }
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        key(source.url) {
            AndroidView(factory = { context ->
                PlayerFrame(context, source, { loading = it }, { error = it }, { currentFullscreen(it) })
                    .also { frame = it }
            }, modifier = Modifier.fillMaxSize())
        }
        if (loading && error == null) CircularProgressIndicator(Modifier.size(26.dp))
        error?.let {
            Column(Modifier.fillMaxSize().background(Color.Black).padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Text(it)
                TextButton(onClick = { error = null; loading = true; frame?.browser?.reload() }) { Text("Muat ulang pemutar") }
            }
        }
    }
}
