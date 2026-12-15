package com.aznime.app.ui

import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.*
import androidx.compose.ui.unit.*
import com.aznime.app.R
import kotlinx.coroutines.launch
import kotlin.math.abs

@Composable
fun SplashScreen() {
    Box(Modifier.fillMaxSize().background(Canvas), contentAlignment = Alignment.Center) { Brand() }
}

@Composable
fun Disclaimer(onAccept: () -> Unit) {
    val activity = LocalActivity.current
    Box(Modifier.fillMaxSize().background(Canvas), contentAlignment = Alignment.Center) { Brand() }
    AlertDialog(
        onDismissRequest = {},
        title = { Text("Sebelum mulai") },
        text = { Text("AzNime adalah aplikasi pihak ketiga dan tidak berafiliasi dengan studio atau pemegang lisensi. Hak cipta gambar dan video tetap milik pemiliknya. Ketersediaan mengikuti penyedia sumber. Gunakan layanan sesuai peraturan yang berlaku.") },
        confirmButton = { TextButton(onClick = onAccept) { Text("OK, saya mengerti") } },
        dismissButton = { TextButton(onClick = { activity?.finishAffinity() }) { Text("Keluar") } },
        containerColor = Surface,
    )
}

@Composable
fun Onboarding(reduceMotion: Boolean = false, onDone: () -> Unit) {
    val pager = rememberPagerState(pageCount = { 4 })
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val reduced = reduceMotion || remember {
        android.provider.Settings.Global.getFloat(context.contentResolver,
            android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    val art = ImageBitmap.imageResource(R.drawable.onboarding_scenes)
    val titles = listOf("Selamat datang\ndi AzNime.", "Tonton dengan\ncaramu.", "Cerita berikutnya\nmenunggumu.", "Tersimpan,\nsiap dilanjutkan.")
    val descriptions = listOf(
        "Aomi menyambutmu. Anime subtitle Indonesia, dalam satu tempat.",
        "Pilih episode dan kualitas yang tersedia, lalu nikmati pemutar native AzNime.",
        "Jelajahi katalog, cari judul favorit, dan ikuti jadwal tayang.",
        "Masuk dengan Google untuk menyimpan favorit dan menyelaraskan riwayat tontonan.")
    Column(Modifier.fillMaxSize().padding(horizontal = 24.dp).navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(top = 18.dp), horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically) {
            Brand()
            TextButton(onClick = onDone) { Text("Lewati", color = Muted) }
        }
        val entrance = remember { Animatable(if (reduced) 1f else 0f) }
        LaunchedEffect(reduced) {
            if (reduced) entrance.snapTo(1f) else entrance.animateTo(1f, tween(620, easing = FastOutSlowInEasing))
        }
        HorizontalPager(pager, beyondViewportPageCount = 0, modifier = Modifier.weight(1f)) { page ->
            Column(Modifier.fillMaxSize().graphicsLayer {
                if (!reduced) {
                    val distance = ((pager.currentPage - page) + pager.currentPageOffsetFraction).coerceIn(-1f, 1f)
                    alpha = 1f - abs(distance) * .45f
                    translationX = distance * 24.dp.toPx()
                    scaleX = 1f - abs(distance) * .06f
                    scaleY = scaleX
                    rotationZ = distance * 1.5f
                }
            }, verticalArrangement = Arrangement.Center) {
                val artwork = Modifier.fillMaxWidth().weight(1f).heightIn(max = 320.dp).graphicsLayer {
                    if (!reduced) {
                        val offset = (page - pager.currentPage - pager.currentPageOffsetFraction).coerceIn(-1f, 1f)
                        val intro = 1f - entrance.value
                        cameraDistance = 16f * density
                        rotationY = -24f * offset - 16f * intro
                        rotationX = 9f * intro
                        translationY = (intro * 24f + abs(offset) * 12f).dp.toPx()
                        translationX = offset * 28.dp.toPx()
                        alpha = entrance.value
                    }
                }
                if (page == 0) Image(painterResource(R.drawable.aomi_mascot), "Maskot Aomi",
                    artwork, contentScale = ContentScale.Fit)
                else {
                    val width = art.width / 3
                    val painter = remember(art, page) { BitmapPainter(art,
                        srcOffset = IntOffset((page - 1) * width, 0), srcSize = IntSize(width, art.height)) }
                    Image(painter, descriptions[page], artwork
                        .padding(top = 16.dp), contentScale = ContentScale.Fit)
                }
                Text(titles[page], style = MaterialTheme.typography.headlineMedium,
                    modifier = Modifier.padding(top = 22.dp))
                Text(descriptions[page], color = Muted, style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.padding(top = 12.dp, bottom = 24.dp))
            }
        }
        Row(Modifier.fillMaxWidth().padding(bottom = 24.dp), horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                repeat(4) { i -> Box(Modifier.size(if (i == pager.currentPage) 20.dp else 6.dp, 6.dp)
                    .background(if (i == pager.currentPage) Accent else Color.DarkGray, RoundedCornerShape(3.dp))) }
            }
            Button(onClick = {
                if (pager.currentPage == 3) onDone()
                else scope.launch { pager.animateScrollToPage(pager.currentPage + 1,
                    animationSpec = tween(if (reduced) 0 else 280)) }
            }, shape = RoundedCornerShape(8.dp)) { Text(if (pager.currentPage == 3) "Masuk" else "Lanjut") }
        }
    }
}

@Composable
fun LoginScreen(vm: MainViewModel) {
    val activity = LocalActivity.current
    val context = LocalContext.current
    val state by vm.loginState.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(26.dp),
        verticalArrangement = Arrangement.Center) {
        Brand()
        Text("Satu akun.\nSemua tontonanmu.", style = MaterialTheme.typography.headlineMedium,
            modifier = Modifier.padding(top = 36.dp, bottom = 16.dp))
        Text("Masuk dengan Google untuk melanjutkan ke AzNime. Riwayat dan favorit terhubung ke akunmu.", color = Muted)
        Button(onClick = { activity?.let { vm.login(it) } }, enabled = !state.loading && activity != null,
            modifier = Modifier.fillMaxWidth().padding(top = 28.dp).height(52.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Color.Black),
            shape = RoundedCornerShape(8.dp)) {
            if (state.loading) CircularProgressIndicator(Modifier.size(20.dp), color = Color.Black, strokeWidth = 2.dp)
            else {
                Image(painterResource(R.drawable.ic_google), null, Modifier.size(22.dp))
                Spacer(Modifier.width(12.dp))
                Text("Lanjutkan dengan Google")
            }
        }
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 16.dp)) }
        TextButton(onClick = { openWeb(context, "https://aznime.com/privacy") }) { Text("Kebijakan privasi", color = Muted) }
    }
}
