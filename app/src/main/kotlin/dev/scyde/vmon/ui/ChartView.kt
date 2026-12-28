package dev.scyde.vmon.ui

import android.text.format.DateUtils
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import dev.scyde.vmon.R
import kotlin.math.abs
import kotlin.math.roundToInt

/** One measurement over time, always from 0 to 100 percent, so pictures compare. */
@Composable
fun ChartView(title: String, points: List<List<Double>>) {
    if (points.size < 2) return
    var touched by remember(points) { mutableStateOf<Float?>(null) }
    val start = points.first()[0]
    val span = (points.last()[0] - start).coerceAtLeast(1.0)
    val chosen = touched?.let { x -> points.minBy { abs((it[0] - start) / span - x) } }
    val lowest = points.minOf { it[1] }.roundToInt()
    val highest = points.maxOf { it[1] }.roundToInt()
    val summary = stringResource(R.string.chart_summary, title, points.last()[1].roundToInt(), lowest, highest)

    val line = MaterialTheme.colorScheme.onSurface
    val grid = MaterialTheme.colorScheme.outlineVariant
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.labelMedium

    Column(
        Modifier
            .fillMaxWidth()
            .padding(16.dp)
            .clearAndSetSemantics { contentDescription = summary },
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
            Text(
                text = if (chosen == null) {
                    stringResource(R.string.chart_range, lowest, highest)
                } else {
                    stringResource(R.string.chart_point, chosen[1].roundToInt(), clock(chosen[0]))
                },
                style = MaterialTheme.typography.bodyMedium,
                color = quiet,
            )
        }
        Canvas(
            Modifier
                .fillMaxWidth()
                .padding(vertical = 8.dp)
                .height(88.dp)
                .pointerInput(points) {
                    // Only a sideways finger reads the chart, so the page still scrolls.
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        val drag = awaitHorizontalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() }
                        if (drag != null) {
                            touched = drag.position.x / size.width
                            horizontalDrag(drag.id) {
                                touched = it.position.x / size.width
                                it.consume()
                            }
                            touched = null
                        }
                    }
                },
        ) {
            fun place(point: List<Double>) = Offset(
                ((point[0] - start) / span * size.width).toFloat(),
                ((1 - point[1] / 100) * size.height).toFloat(),
            )
            for (level in listOf(0f, 0.5f, 1f)) {
                drawLine(grid, Offset(0f, size.height * level), Offset(size.width, size.height * level), 1.dp.toPx())
            }
            val path = Path()
            points.forEachIndexed { index, point ->
                val (x, y) = place(point)
                if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            drawPath(path, line, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            if (chosen != null) {
                val at = place(chosen)
                drawLine(quiet, Offset(at.x, 0f), Offset(at.x, size.height), 1.dp.toPx())
                drawCircle(line, 5.dp.toPx(), at)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(clock(points.first()[0]), style = small, color = quiet)
            Text(clock(points.last()[0]), style = small, color = quiet)
        }
    }
}

@Composable
private fun clock(millis: Double): String {
    val age = System.currentTimeMillis() - millis
    val day = if (age > DateUtils.DAY_IN_MILLIS) DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_ALL else 0
    return DateUtils.formatDateTime(LocalContext.current, millis.toLong(), DateUtils.FORMAT_SHOW_TIME or day)
}
