package com.aznime.app.ui

import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import androidx.compose.ui.platform.LocalContext
import com.aznime.app.data.AnimeCard

fun openWeb(context: Context, raw: String) {
    if (raw.startsWith("https://"))
        CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(raw))
}

@Composable
fun Brand(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Text("Az", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(
            "nime",
            color = Accent,
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
fun Poster(url: String?, title: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val model = androidx.compose.runtime.remember(url, context) {
        ImageRequest.Builder(context).data(url).size(420, 600).crossfade(false).build()
    }
    Box(modifier.clip(RoundedCornerShape(6.dp)).background(Surface)) {
        AsyncImage(model = model, contentDescription = title,
            modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}

@Composable
fun AnimeTile(card: AnimeCard, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.clickable(enabled = card.id != null, onClick = onClick)) {
        Box {
            Poster(card.poster, card.title, Modifier.fillMaxWidth().aspectRatio(.7f))
            card.episode?.let {
                Text(
                    it,
                    modifier =
                        Modifier.align(Alignment.BottomStart)
                            .padding(6.dp)
                            .background(Canvas.copy(alpha = .9f), RoundedCornerShape(4.dp))
                            .padding(horizontal = 6.dp, vertical = 3.dp),
                    style = MaterialTheme.typography.labelSmall,
                )
            }
        }
        Text(
            card.title,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(top = 8.dp),
        )
        Text(
            listOfNotNull(card.type, card.status).joinToString(" · "),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            color = Muted,
            style = MaterialTheme.typography.labelSmall,
        )
    }
}

@Composable
fun ErrorPane(message: String, onRetry: (() -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(Icons.Default.CloudOff, null, tint = Muted)
        Spacer(Modifier.height(12.dp))
        Text(message, style = MaterialTheme.typography.bodyMedium)
        if (onRetry != null) TextButton(onClick = onRetry) { Text("Coba lagi") }
    }
}

@Composable
fun LoadingPane() {
    Box(Modifier.fillMaxWidth().padding(36.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(26.dp), strokeWidth = 2.dp)
    }
}

@Composable
fun PageTitle(title: String, subtitle: String? = null) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 18.dp)) {
        Text(title, style = MaterialTheme.typography.headlineMedium)
        if (subtitle != null) {
            Spacer(Modifier.height(5.dp))
            Text(subtitle, color = Muted, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
