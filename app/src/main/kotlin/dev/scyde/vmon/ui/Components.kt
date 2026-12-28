package dev.scyde.vmon.ui

import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.scyde.vmon.R
import dev.scyde.vmon.model.Alert
import dev.scyde.vmon.model.Machine
import dev.scyde.vmon.model.Site
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.Storage
import java.time.Instant
import kotlin.math.roundToInt

val Gutter = 20.dp
private val Corner = 16.dp

/** The scrolling page every tab uses. */
@Composable
fun Page(insets: PaddingValues, content: LazyListScope.() -> Unit) {
    val direction = LocalLayoutDirection.current
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = insets.calculateStartPadding(direction) + Gutter,
            end = insets.calculateEndPadding(direction) + Gutter,
            top = insets.calculateTopPadding() + 24.dp,
            bottom = insets.calculateBottomPadding() + 32.dp,
        ),
        content = content,
    )
}

@Composable
fun PageTitle(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.headlineMedium,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onBackground,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
fun Note(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier,
    )
}

@Composable
fun Overall(status: Status, title: String, detail: String) {
    Column(Modifier.semantics(mergeDescendants = true) { heading() }) {
        StatusDot(status, size = 20)
        Spacer(Modifier.height(16.dp))
        Text(
            text = title,
            style = MaterialTheme.typography.headlineLarge,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = detail,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

fun <T> LazyListScope.section(@StringRes title: Int?, rows: List<T>, row: @Composable (T) -> Unit) {
    if (rows.isEmpty()) return
    item {
        if (title == null) {
            Spacer(Modifier.height(16.dp))
        } else {
            Text(
                text = stringResource(title),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.padding(top = 32.dp, bottom = 12.dp).semantics { heading() },
            )
        }
    }
    itemsIndexed(rows) { index, item ->
        Column(
            Modifier
                .clip(groupShape(index, rows.lastIndex))
                .background(MaterialTheme.colorScheme.surfaceContainer),
        ) {
            if (index > 0) {
                HorizontalDivider(Modifier.padding(start = 42.dp), color = MaterialTheme.colorScheme.outlineVariant)
            }
            row(item)
        }
    }
}

private fun groupShape(index: Int, last: Int): Shape {
    val top = if (index == 0) Corner else 0.dp
    val bottom = if (index == last) Corner else 0.dp
    return RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom)
}

@Composable
fun AlertRow(alert: Alert, onClick: (() -> Unit)? = null) {
    val status = when (alert.severity) {
        "critical" -> Status.CRITICAL
        "warning" -> Status.WARNING
        "info" -> Status.OFF
        else -> Status.UNKNOWN
    }
    val label = if (alert.severity == "info") R.string.severity_info else statusLabel(status)
    ItemRow(status, alert.title, alert.detail, titleLines = 3, label = label, onClick = onClick)
}

@Composable
fun MachineRow(machine: Machine, onClick: (() -> Unit)? = null) {
    val metrics = listOfNotNull(
        machine.cpuPercent?.let { stringResource(R.string.metric_cpu, it.roundToInt()) },
        machine.memoryPercent?.let { stringResource(R.string.metric_memory, it.roundToInt()) },
        machine.diskPercent?.let { stringResource(R.string.metric_disk, it.roundToInt()) },
    )
    ItemRow(machine.status, machine.name, metrics.joinToString("  ").ifEmpty { null }, onClick = onClick)
}

@Composable
fun SiteRow(site: Site, onClick: (() -> Unit)? = null) {
    val facts = listOfNotNull(
        site.responseMs?.let { stringResource(R.string.site_response, it.roundToInt()) },
        site.certificateDaysLeft?.let { pluralStringResource(R.plurals.site_certificate, it, it) },
        site.mutedUntil?.let { stringResource(R.string.muted) },
    )
    ItemRow(site.status, site.name, facts.joinToString(", ").ifEmpty { null }, onClick = onClick)
}

@Composable
fun StorageRow(storage: Storage, onClick: (() -> Unit)? = null) {
    val detail = listOfNotNull(storage.detail, storageSpace(storage)).joinToString("\n").ifEmpty { null }
    ItemRow(storage.status, storage.name, detail, onClick = onClick)
}

@Composable
fun storageSpace(storage: Storage): String? {
    val size = storage.totalBytes?.let { Formatter.formatShortFileSize(LocalContext.current, it) }
    val used = storage.usedPercent?.roundToInt()
    return when {
        used != null && size != null -> stringResource(R.string.storage_used_of, used, size)
        used != null -> stringResource(R.string.storage_used, used)
        else -> size
    }
}

@Composable
fun ItemRow(
    status: Status,
    title: String,
    detail: String?,
    titleLines: Int = 1,
    @StringRes label: Int = statusLabel(status),
    onClick: (() -> Unit)? = null,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        modifier = Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        StatusDot(status, size = 10)
        Column(Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = titleLines,
                overflow = TextOverflow.Ellipsis,
            )
            if (detail != null) {
                Text(
                    text = detail,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        // Words as well as colour, so status never depends on seeing the hue.
        Text(
            text = stringResource(label),
            style = MaterialTheme.typography.labelLarge,
            color = statusColor(status),
        )
    }
}

@Composable
private fun StatusDot(status: Status, size: Int) {
    Box(Modifier.size(size.dp).background(statusColor(status), CircleShape))
}

@Composable
private fun statusColor(status: Status): Color {
    val colors = LocalStatusColors.current
    return when (status) {
        Status.OK -> colors.ok
        Status.WARNING -> colors.warning
        Status.CRITICAL -> colors.critical
        Status.UNKNOWN -> colors.unknown
        Status.OFF -> colors.off
    }
}

@StringRes
fun statusLabel(status: Status): Int = when (status) {
    Status.OK -> R.string.status_ok
    Status.WARNING -> R.string.status_warning
    Status.CRITICAL -> R.string.status_critical
    Status.UNKNOWN -> R.string.status_unknown
    Status.OFF -> R.string.status_off
}

@StringRes
fun overallTitle(status: Status): Int = when (status) {
    Status.OK -> R.string.overall_ok
    Status.WARNING -> R.string.overall_warning
    Status.CRITICAL -> R.string.overall_critical
    Status.UNKNOWN, Status.OFF -> R.string.overall_unknown
}

/** A time of the gateway, in the words and time zone of this phone. */
@Composable
fun moment(instant: String): String {
    val millis = remember(instant) { runCatching { Instant.parse(instant).toEpochMilli() }.getOrNull() }
        ?: return stringResource(R.string.status_unknown)
    val flags = DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_ALL
    return DateUtils.formatDateTime(LocalContext.current, millis, flags)
}
