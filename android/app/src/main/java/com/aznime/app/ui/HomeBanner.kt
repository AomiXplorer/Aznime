package com.aznime.app.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import androidx.compose.ui.platform.LocalContext
import com.aznime.app.data.AnimeCard
import kotlinx.coroutines.delay

@Composable
fun HomeBanner(cards: List<AnimeCard>, active: Boolean, reduceMotion: Boolean, onCard: (AnimeCard) -> Unit) {
    if (cards.isEmpty()) return
    val context = LocalContext.current
    val reduced = reduceMotion || remember {
        android.provider.Settings.Global.getFloat(context.contentResolver,
            android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    val pager = rememberPagerState(pageCount = { cards.size })
    LaunchedEffect(active, reduced, pager.isScrollInProgress) {
        if (active && !reduced && !pager.isScrollInProgress && cards.size > 1) {
            while (true) { delay(6000); pager.animateScrollToPage((pager.currentPage + 1) % cards.size) }
        }
    }
    Column {
        HorizontalPager(pager, beyondViewportPageCount = 0) { page ->
            val card = cards[page]
            val context = LocalContext.current
            val image = remember(card.poster, context) { ImageRequest.Builder(context).data(card.poster)
                .size(960, 640).crossfade(false).build() }
            Box(Modifier.fillMaxWidth().height(300.dp).clickable { onCard(card) }) {
                AsyncImage(image, card.title, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Transparent, Canvas.copy(alpha = .55f), Canvas))))
                Column(Modifier.align(Alignment.BottomStart).padding(20.dp)) {
                    Text(listOfNotNull(card.type, card.status).joinToString(" · "), color = Color.LightGray,
                        style = MaterialTheme.typography.labelMedium)
                    Text(card.title, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.headlineSmall, modifier = Modifier.padding(vertical = 10.dp))
                    Button(onClick = { onCard(card) }) { Text(if (card.kind == "episode") "Tonton sekarang" else "Lihat anime") }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            repeat(cards.size) { index -> Box(Modifier.width(if (index == pager.currentPage) 24.dp else 8.dp)
                .height(3.dp).background(if (index == pager.currentPage) Accent else Color.DarkGray)) }
        }
    }
}
