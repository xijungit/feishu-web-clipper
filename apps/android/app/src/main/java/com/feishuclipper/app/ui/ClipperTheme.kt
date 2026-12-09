package com.feishuclipper.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val ClipperColorScheme = lightColorScheme(
    primary = Color(0xFF2563EB),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDBEAFE),
    onPrimaryContainer = Color(0xFF1E3A8A),
    secondary = Color(0xFF4F46E5),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFE0E7FF),
    onSecondaryContainer = Color(0xFF312E81),
    background = Color(0xFFF8FAFC),
    surface = Color.White,
    surfaceVariant = Color(0xFFF1F5F9),
    onSurface = Color(0xFF0F172A),
    onSurfaceVariant = Color(0xFF475569),
    outline = Color(0xFFCBD5E1),
    error = Color(0xFFDC2626),
)

@Composable
fun ClipperTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ClipperColorScheme,
        content = content,
    )
}

/** 平台徽章背景与文字配色 */
fun platformBadgeColors(platform: String): Pair<Color, Color> {
    return when (platform) {
        "抖音" -> Color(0xFF111827) to Color.White
        "小红书" -> Color(0xFFFFE4E6) to Color(0xFFBE123C)
        "X" -> Color(0xFF0F172A) to Color.White
        "公众号" -> Color(0xFFD1FAE5) to Color(0xFF047857)
        "GitHub" -> Color(0xFF27272A) to Color.White
        "网页" -> Color(0xFFDBEAFE) to Color(0xFF1D4ED8)
        else -> Color(0xFFF1F5F9) to Color(0xFF334155)
    }
}
