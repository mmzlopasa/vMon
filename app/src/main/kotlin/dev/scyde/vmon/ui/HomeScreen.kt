package dev.scyde.vmon.ui

import android.text.format.Formatter
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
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
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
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
import dev.scyde.vmon.model.VmonState
import kotlin.math.roundToInt

private val Gutter = 20.dp
private val Corner = 16.dp

@Composable
fun HomeScreen(state: VmonState?) {
    Scaffold(containerColor = MaterialTheme.colorScheme.background) { insets ->
        val direction = LocalLayoutDirection.current
        LazyColumn(
            contentPadding = PaddingValues(
                start = insets.calculateStartPadding(direction) + Gutter,
                end = insets.calculateEndPadding(direction) + Gutter,
                top = insets.calculateTopPadding() + 24.dp,
                bottom = insets.calculateBottomPadding() + 32.dp,
            ),
        ) {
            if (state == null) {
                item { Overall(Status.UNKNOWN, stringResource(R.string.load_failed)) }
                return@LazyColumn
            }
            if (state.demo) item { DemoBanner() }
            item { Overall(state.overall, overallDetail(state)) }
            section(R.string.section_alerts, state.alerts) { AlertRow(it) }
            section(R.string.section_servers, state.machines) { MachineRow(it) }
            section(R.string.section_sites, state.sites) { SiteRow(it) }
            section(R.string.section_storage, state.storages) { StorageRow(it) }
        }
    }
}

@Composable
private fun overallDetail(state: VmonState): String {
    val active = state.alerts.count { !it.acknowledged }
    return when {
        state.overall == Status.UNKNOWN -> stringResource(R.string.overall_unknown_detail)
        active == 0 -> stringResource(R.string.no_alerts)
        else -> pluralStringResource(R.plurals.active_alerts, active, active)
    }
}

@Composable
private fun DemoBanner() {
    Text(
        text = stringResource(R.string.demo_banner),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(bottom = 28.dp),
    )
}

@Composable
private fun Overall(status: Status, detail: String) {
    Column(Modifier.semantics(mergeDescendants = true) { heading() }) {
        StatusDot(status, size = 20)
        Spacer(Modifier.height(16.dp))
        Text(
            text = stringResource(overallTitle(status)),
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

private fun <T> LazyListScope.section(@StringRes title: Int, rows: List<T>, row: @Composable (T) -> Unit) {
    if (rows.isEmpty()) return
    item {
        Text(
            text = stringResource(title),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.padding(top = 32.dp, bottom = 12.dp).semantics { heading() },
        )
    }
    itemsIndexed(rows) { index, item ->
        Column(
            Modifier.background(MaterialTheme.colorScheme.surfaceContainer, groupShape(index, rows.lastIndex)),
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
private fun AlertRow(alert: Alert) {
    val status = when (alert.severity) {
        "critical" -> Status.CRITICAL
        "warning" -> Status.WARNING
        "info" -> Status.OFF
        else -> Status.UNKNOWN
    }
    val label = if (alert.severity == "info") R.string.severity_info else statusLabel(status)
    ItemRow(status, alert.title, alert.detail, titleLines = 3, label = label)
}

@Composable
private fun MachineRow(machine: Machine) {
    val metrics = listOfNotNull(
        machine.cpuPercent?.let { stringResource(R.string.metric_cpu, it.roundToInt()) },
        machine.memoryPercent?.let { stringResource(R.string.metric_memory, it.roundToInt()) },
        machine.diskPercent?.let { stringResource(R.string.metric_disk, it.roundToInt()) },
    )
    ItemRow(machine.status, machine.name, metrics.joinToString("  ").ifEmpty { null })
}

@Composable
private fun SiteRow(site: Site) {
    val facts = listOfNotNull(
        site.responseMs?.let { stringResource(R.string.site_response, it.roundToInt()) },
        site.certificateDaysLeft?.let { pluralStringResource(R.plurals.site_certificate, it, it) },
    )
    ItemRow(site.status, site.name, facts.joinToString(", ").ifEmpty { null })
}

@Composable
private fun StorageRow(storage: Storage) {
    val size = storage.totalBytes?.let { Formatter.formatShortFileSize(LocalContext.current, it) }
    val used = storage.usedPercent?.roundToInt()
    val space = when {
        used != null && size != null -> stringResource(R.string.storage_used_of, used, size)
        used != null -> stringResource(R.string.storage_used, used)
        else -> size
    }
    ItemRow(storage.status, storage.name, listOfNotNull(storage.detail, space).joinToString("\n").ifEmpty { null })
}

@Composable
private fun ItemRow(
    status: Status,
    title: String,
    detail: String?,
    titleLines: Int = 1,
    @StringRes label: Int = statusLabel(status),
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        modifier = Modifier
            .fillMaxWidth()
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
private fun statusLabel(status: Status): Int = when (status) {
    Status.OK -> R.string.status_ok
    Status.WARNING -> R.string.status_warning
    Status.CRITICAL -> R.string.status_critical
    Status.UNKNOWN -> R.string.status_unknown
    Status.OFF -> R.string.status_off
}

@StringRes
private fun overallTitle(status: Status): Int = when (status) {
    Status.OK -> R.string.overall_ok
    Status.WARNING -> R.string.overall_warning
    Status.CRITICAL -> R.string.overall_critical
    Status.UNKNOWN, Status.OFF -> R.string.overall_unknown
}
