package com.aznime.app.ui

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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.aznime.app.R
import kotlinx.coroutines.launch

@Composable
fun SplashScreen() {
    var visible by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { visible = true }
    val alpha by animateFloatAsState(if (visible) 1f else 0f, tween(450), label = "logo")
    Box(Modifier.fillMaxSize().background(Canvas), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.graphicsLayer { this.alpha = alpha },
        ) {
            Image(painterResource(R.drawable.aznime_logo), "AzNime", Modifier.size(86.dp))
            Spacer(Modifier.height(18.dp))
            Brand()
        }
    }
}

@Composable
fun Disclaimer(onAccept: () -> Unit) {
    val activity = LocalActivity.current ?: return
    Column(
        Modifier.fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 26.dp, vertical = 36.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Column {
            Brand()
            Spacer(Modifier.height(56.dp))
            Text("Sebelum mulai", style = MaterialTheme.typography.headlineLarge)
            Spacer(Modifier.height(20.dp))
            Text("Kenali layanan yang kamu gunakan.", color = Muted)
            Spacer(Modifier.height(28.dp))
            Text(
                "AzNime adalah aplikasi pihak ketiga. Kami tidak berafiliasi dengan studio anime, pemegang lisensi, atau penyedia video.",
                style = MaterialTheme.typography.bodyLarge,
            )
            Spacer(Modifier.height(18.dp))
            Text(
                "Hak cipta seluruh judul, gambar, dan video tetap milik pemiliknya. Ketersediaan dan kualitas mengikuti sumber masing-masing. Gunakan layanan dengan mematuhi peraturan yang berlaku.",
                color = Muted,
                style = MaterialTheme.typography.bodyLarge,
            )
        }
        Column(Modifier.padding(top = 36.dp)) {
            Button(
                onClick = onAccept,
                modifier = Modifier.fillMaxWidth().height(50.dp),
                shape = RoundedCornerShape(10.dp),
            ) {
                Text("Accept · Saya mengerti")
            }
            TextButton(
                onClick = { activity.finishAffinity() },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Decline · Keluar", color = Muted)
            }
        }
    }
}

@Composable
fun Onboarding(onDone: () -> Unit) {
    val pager = rememberPagerState(pageCount = { 4 })
    val scope = rememberCoroutineScope()
    val titles =
        listOf(
            "Selamat datang\ndi AzNime.",
            "Tontonanmu,\nritmemu.",
            "Temukan cerita\nberikutnya.",
            "Lanjut dari\nterakhir kali.",
        )
    val descriptions =
        listOf(
            "Aomi akan menemanimu menjelajah koleksi anime subtitle Indonesia.",
            "Pilih episode, server, dan kualitas yang tersedia. Tonton lewat player native pada sumber yang mendukung.",
            "Cari judul favorit, jelajahi katalog, dan cek jadwal anime yang sedang tayang.",
            "Simpan favorit dan riwayat. Masuk dengan Google untuk menyelaraskan tontonan dengan akun AzNime.",
        )
    Column(Modifier.fillMaxSize().padding(horizontal = 24.dp).navigationBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(top = 18.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Brand()
            TextButton(onClick = onDone) { Text("Lewati", color = Muted) }
        }
        HorizontalPager(pager, modifier = Modifier.weight(1f)) { page ->
            Column(
                Modifier.fillMaxSize(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Image(
                    painterResource(
                        if (page % 2 == 0) R.drawable.aomi_mascot else R.drawable.aomi_white
                    ),
                    "Maskot Aomi",
                    modifier =
                        Modifier.fillMaxWidth()
                            .weight(1f)
                            .heightIn(max = 360.dp)
                            .padding(top = 20.dp),
                    contentScale = ContentScale.Fit,
                )
                Column(Modifier.fillMaxWidth().padding(top = 24.dp, bottom = 24.dp)) {
                    Text(titles[page], style = MaterialTheme.typography.headlineLarge)
                    Spacer(Modifier.height(12.dp))
                    Text(
                        descriptions[page],
                        color = Muted,
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(bottom = 24.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                repeat(4) { i ->
                    Box(
                        Modifier.size(if (i == pager.currentPage) 19.dp else 6.dp, 6.dp)
                            .background(
                                if (i == pager.currentPage) Accent else Color(0xFF444448),
                                RoundedCornerShape(3.dp),
                            )
                    )
                }
            }
            Button(
                onClick = {
                    if (pager.currentPage == 3) onDone()
                    else scope.launch { pager.animateScrollToPage(pager.currentPage + 1) }
                },
                shape = RoundedCornerShape(10.dp),
            ) {
                Text(if (pager.currentPage == 3) "Mulai" else "Lanjut")
            }
        }
    }
}

@Composable
fun LoginScreen(vm: MainViewModel, onGuest: (() -> Unit)? = null) {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val state by vm.loginState.collectAsState()
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(26.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Brand()
        Spacer(Modifier.height(26.dp))
        Image(
            painterResource(R.drawable.aomi_mascot),
            "Aomi",
            Modifier.fillMaxWidth().height(270.dp),
            contentScale = ContentScale.Fit,
        )
        Spacer(Modifier.height(20.dp))
        Text("Tontonanmu tersimpan.", style = MaterialTheme.typography.headlineMedium)
        Spacer(Modifier.height(12.dp))
        Text(
            "Masuk untuk menyimpan favorit, melanjutkan riwayat, dan membuka episode berikutnya.",
            style = MaterialTheme.typography.bodyLarge,
            color = Muted,
        )
        Spacer(Modifier.height(28.dp))
        Button(
            onClick = { activity?.let { vm.login(it) } },
            enabled = !state.loading && activity != null,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            colors =
                ButtonDefaults.buttonColors(
                    containerColor = Color.White,
                    contentColor = Color.Black,
                ),
            shape = RoundedCornerShape(10.dp),
        ) {
            if (state.loading)
                CircularProgressIndicator(
                    Modifier.size(20.dp),
                    strokeWidth = 2.dp,
                    color = Color.Black,
                )
            else Text("Lanjutkan dengan Google")
        }
        state.error?.let {
            Text(
                it,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(top = 14.dp),
            )
        }
        if (onGuest != null)
            TextButton(onClick = onGuest, modifier = Modifier.fillMaxWidth()) {
                Text("Jelajahi sebagai tamu", color = Muted)
            }
        TextButton(onClick = { openWeb(context, "https://aznime.com/privacy") }) {
            Text("Kebijakan privasi", color = Muted)
        }
    }
}
