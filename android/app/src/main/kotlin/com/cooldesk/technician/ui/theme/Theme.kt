package com.cooldesk.technician.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.cooldesk.technician.R

// Same neutral palette as the CoolDesk web app. Colour is kept for meaning only: green, orange and amber
// say what kind of job it is or how it is going, red says something needs attention.
object Palette {
    val Ink = Color(0xFF0A0A0A)
    val Text = Color(0xFF171717)
    val TextSoft = Color(0xFF525252)
    val TextMuted = Color(0xFF737373)
    val Line = Color(0xFFE5E5E5)
    val LineStrong = Color(0xFFD4D4D4)
    val Paper = Color(0xFFFAFAFA)
    val Fill = Color(0xFFF5F5F5)
    val Card = Color(0xFFFFFFFF)

    val Red = Color(0xFFB91C1C)
    val RedBg = Color(0xFFFEF2F2)
    val RedLine = Color(0xFFFECACA)

    val Green = Color(0xFF16A34A)
    val GreenBg = Color(0xFFF0FDF4)
    val GreenLine = Color(0xFFBBF7D0)

    val Orange = Color(0xFFEA580C)
    val OrangeBg = Color(0xFFFFF7ED)
    val OrangeLine = Color(0xFFFED7AA)

    val Amber = Color(0xFF854D0E)
    val AmberBg = Color(0xFFFEFCE8)
    val AmberLine = Color(0xFFFEF08A)

    val Teal = Color(0xFF134E4A)
    val TealBg = Color(0xFFF0FDFA)
    val TealLine = Color(0xFFCCFBF1)
}

private fun inter(weight: Int) =
    Font(R.font.inter, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))

val Inter = FontFamily(inter(400), inter(500), inter(600), inter(700))

// Bigger than the web app on purpose: used outdoors, in sunlight, with one hand.
private fun style(size: Int, line: Int, weight: Int) =
    TextStyle(fontFamily = Inter, fontSize = size.sp, lineHeight = line.sp, fontWeight = FontWeight(weight), color = Palette.Text)

private val AppTypography = Typography(
    displaySmall = style(28, 34, 700),
    headlineSmall = style(24, 30, 700),
    titleLarge = style(22, 28, 600),
    titleMedium = style(18, 24, 600),
    titleSmall = style(16, 22, 600),
    bodyLarge = style(17, 24, 400),
    bodyMedium = style(15, 22, 400),
    bodySmall = style(13, 18, 400),
    labelLarge = style(18, 22, 600),
    labelMedium = style(14, 18, 500),
    labelSmall = style(12, 16, 500),
)

private val AppColors = lightColorScheme(
    primary = Palette.Ink,
    onPrimary = Color.White,
    secondary = Palette.TextSoft,
    onSecondary = Color.White,
    background = Palette.Paper,
    onBackground = Palette.Text,
    surface = Palette.Card,
    onSurface = Palette.Text,
    surfaceVariant = Palette.Fill,
    onSurfaceVariant = Palette.TextSoft,
    outline = Palette.Line,
    outlineVariant = Palette.Line,
    error = Palette.Red,
    onError = Color.White,
    errorContainer = Palette.RedBg,
    onErrorContainer = Palette.Red,
)

@Composable
fun CoolDeskTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = AppColors, typography = AppTypography, content = content)
}
