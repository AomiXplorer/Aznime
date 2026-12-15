package com.aznime.app.ui

import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val Accent = Color(0xFFE62E56)
val Canvas = Color(0xFF090909)
val Surface = Color(0xFF171719)
val Muted = Color(0xFFAAAAAF)

@Composable
fun AzNimeTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme =
            darkColorScheme(
                primary = Accent,
                onPrimary = Color.White,
                background = Canvas,
                surface = Surface,
                onSurface = Color(0xFFF4F4F5),
                surfaceVariant = Color(0xFF242427),
                secondary = Color(0xFFBBD9D0),
            ),
        typography =
            Typography(
                headlineLarge =
                    TextStyle(
                        fontSize = 29.sp,
                        lineHeight = 35.sp,
                        fontWeight = FontWeight.SemiBold,
                    ),
                headlineMedium =
                    TextStyle(
                        fontSize = 23.sp,
                        lineHeight = 29.sp,
                        fontWeight = FontWeight.SemiBold,
                    ),
                titleLarge =
                    TextStyle(
                        fontSize = 19.sp,
                        lineHeight = 25.sp,
                        fontWeight = FontWeight.SemiBold,
                    ),
                titleMedium =
                    TextStyle(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium),
                bodyLarge = TextStyle(fontSize = 15.sp, lineHeight = 24.sp),
                bodyMedium = TextStyle(fontSize = 13.sp, lineHeight = 21.sp),
                labelLarge = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
            ),
        content = { Surface(color = Canvas, contentColor = Color(0xFFF4F4F5)) { content() } },
    )
}
