package dev.scyde.vmon.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** Colour only ever means status. Everything else stays neutral. */
@Immutable
data class StatusColors(
    val ok: Color,
    val warning: Color,
    val critical: Color,
    val unknown: Color,
    val off: Color,
)

private val DarkStatus = StatusColors(
    ok = Color(0xFF3DDC97),
    warning = Color(0xFFFFB84D),
    critical = Color(0xFFFF6B6B),
    unknown = Color(0xFFB39DFF),
    off = Color(0xFF8A97A6),
)

private val LightStatus = StatusColors(
    ok = Color(0xFF0B7A4B),
    warning = Color(0xFF8F5200),
    critical = Color(0xFFB3261E),
    unknown = Color(0xFF5B3FC4),
    off = Color(0xFF5A6673),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFDCE4EC),
    onPrimary = Color(0xFF10161D),
    secondaryContainer = Color(0xFF25303B),
    onSecondaryContainer = Color(0xFFEEF2F6),
    error = Color(0xFFFF6B6B),
    background = Color(0xFF0B0F14),
    onBackground = Color(0xFFEEF2F6),
    surface = Color(0xFF0B0F14),
    onSurface = Color(0xFFEEF2F6),
    surfaceContainer = Color(0xFF131A22),
    surfaceContainerHigh = Color(0xFF1A232D),
    outline = Color(0xFF6B7885),
    onSurfaceVariant = Color(0xFFA3AFBC),
    outlineVariant = Color(0xFF25303B),
)

private val Light = lightColorScheme(
    primary = Color(0xFF1B242E),
    onPrimary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFDDE3E9),
    onSecondaryContainer = Color(0xFF10161D),
    error = Color(0xFFB3261E),
    background = Color(0xFFF4F6F8),
    onBackground = Color(0xFF10161D),
    surface = Color(0xFFF4F6F8),
    onSurface = Color(0xFF10161D),
    surfaceContainer = Color(0xFFFFFFFF),
    surfaceContainerHigh = Color(0xFFFFFFFF),
    outline = Color(0xFF75818D),
    onSurfaceVariant = Color(0xFF55616E),
    outlineVariant = Color(0xFFDDE3E9),
)

val LocalStatusColors = staticCompositionLocalOf { DarkStatus }

@Composable
fun VmonTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalStatusColors provides if (dark) DarkStatus else LightStatus) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, content = content)
    }
}
