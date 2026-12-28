package dev.scyde.vmon.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.scyde.vmon.R
import dev.scyde.vmon.data.Chart
import dev.scyde.vmon.data.ChartRange
import dev.scyde.vmon.data.GatewayError
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.OwnerApi
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.data.problemOf
import dev.scyde.vmon.model.Machine
import dev.scyde.vmon.model.Site
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.Storage
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

@Composable
fun PlacePage(
    place: Place,
    screen: Screen.Overview,
    owner: OwnerApi,
    insets: PaddingValues,
    onOpen: (Place) -> Unit,
    onBack: () -> Unit,
) {
    val state = screen.state
    val live = screen.link == Link.LIVE
    when (place.kind) {
        Kind.MONITORS -> MonitorsPage(owner, insets, onOpen, onBack)
        Kind.MONITOR -> MonitorPage(place.id, owner, insets, onBack)
        Kind.MACHINE -> state?.machines?.find { it.id == place.id }?.let {
            MachinePage(it, screen, owner, insets, onBack)
        } ?: GonePage(insets, onBack)
        Kind.STORAGE -> state?.storages?.find { it.id == place.id }?.let {
            StoragePage(it, insets, onBack)
        } ?: GonePage(insets, onBack)
        Kind.SITE -> state?.sites?.find { it.id == place.id }?.let {
            SitePage(it, live, state.features.monitors, owner, insets, onOpen, onBack)
        } ?: GonePage(insets, onBack)
    }
}

@Composable
private fun GonePage(insets: PaddingValues, onBack: () -> Unit) {
    Page(insets) {
        item { PlaceTitle(stringResource(R.string.gone), onBack) }
    }
}

@Composable
fun PlaceTitle(text: String, onBack: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        IconButton(onClick = onBack) {
            Icon(
                painterResource(R.drawable.ic_back),
                contentDescription = stringResource(R.string.back),
                tint = MaterialTheme.colorScheme.onBackground,
            )
        }
        PageTitle(text)
    }
}

private data class Fact(@param:StringRes val name: Int, val value: String)

/** Rows of a name and a value. */
private fun LazyListScope.facts(@StringRes title: Int?, facts: List<Fact>) =
    section(title, facts) { fact ->
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(
                stringResource(fact.name),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            Text(fact.value, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
        }
    }

@Composable
private fun uptime(seconds: Long): String {
    val minutes = seconds / 60
    return when {
        minutes < 60 -> stringResource(R.string.minutes, minutes)
        minutes < 48 * 60 -> stringResource(R.string.hours, minutes / 60)
        else -> stringResource(R.string.days, minutes / 60 / 24)
    }
}

private data class MachineAction(
    val key: String,
    @param:StringRes val label: Int,
    @param:StringRes val question: Int,
    @param:StringRes val detail: Int,
)

private val machineActions = listOf(
    MachineAction("start", R.string.action_start, R.string.action_start_question, R.string.action_start_detail),
    MachineAction("reboot", R.string.action_reboot, R.string.action_reboot_question, R.string.action_reboot_detail),
    MachineAction(
        "shutdown",
        R.string.action_shutdown,
        R.string.action_shutdown_question,
        R.string.action_shutdown_detail,
    ),
    MachineAction("backup", R.string.action_backup, R.string.action_backup_question, R.string.action_backup_detail),
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MachinePage(
    machine: Machine,
    screen: Screen.Overview,
    owner: OwnerApi,
    insets: PaddingValues,
    onBack: () -> Unit,
) {
    val live = screen.link == Link.LIVE
    val charts = live && screen.state?.features?.charts == true
    var range by rememberSaveable { mutableStateOf(ChartRange.DAY) }
    var chart by remember(machine.id) { mutableStateOf<Chart?>(null) }
    var problem by remember(machine.id) { mutableStateOf<GatewayError?>(null) }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    var requested by remember(machine.id) { mutableStateOf<Int?>(null) }
    val errand = rememberErrand()

    LaunchedEffect(machine.id, range, charts) {
        while (charts) {
            problem = problemOf { chart = owner.chart(machine.id, range) }
            delay(CHART_REFRESH_MS)
        }
    }

    val unknown = stringResource(R.string.status_unknown)
    val now = listOfNotNull(
        Fact(R.string.fact_status, stringResource(statusLabel(machine.status))),
        machine.cpuPercent?.let { Fact(R.string.chart_cpu, stringResource(R.string.percent, it.roundToInt())) },
        machine.memoryPercent?.let { Fact(R.string.chart_memory, stringResource(R.string.percent, it.roundToInt())) },
        machine.diskPercent?.let { Fact(R.string.chart_disk, stringResource(R.string.percent, it.roundToInt())) },
        machine.uptimeSeconds?.let { Fact(R.string.fact_uptime, uptime(it)) },
        if (machine.kind == "host") {
            null
        } else {
            Fact(R.string.fact_backup, machine.lastBackupAt?.let { moment(it) } ?: unknown)
        },
    )
    val possible = machineActions.filter { it.key in machine.actions }

    Page(insets) {
        item { PlaceTitle(machine.name, onBack) }
        if (!live) item { Note(lastUpdate(screen.receivedAt), Modifier.padding(top = 12.dp)) }
        facts(null, now)
        if (charts) {
            item {
                Row(Modifier.padding(top = 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ChartRange.entries.forEach {
                        FilterChip(
                            selected = it == range,
                            onClick = {
                                if (it != range) chart = null
                                range = it
                            },
                            label = { Text(stringResource(rangeLabel(it))) },
                        )
                    }
                }
            }
            val series = chart?.let {
                listOf(
                    R.string.chart_cpu to it.cpu,
                    R.string.chart_memory to it.memory,
                    R.string.chart_disk to it.disk,
                ).filter { (_, points) -> points.size > 1 }
            }
            when {
                series == null -> item {
                    problem?.let { Problem(it) }
                        ?: Note(stringResource(R.string.loading), Modifier.padding(top = 12.dp))
                }
                series.isEmpty() -> item { Note(stringResource(R.string.chart_empty), Modifier.padding(top = 12.dp)) }
                else -> section(null, series) { (title, points) -> ChartView(stringResource(title), points) }
            }
        }
        if (possible.isNotEmpty()) {
            item {
                FlowRow(Modifier.padding(top = 24.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    possible.forEach { action ->
                        OutlinedButton(onClick = { asking = action.key }, enabled = !errand.busy) {
                            Text(stringResource(action.label))
                        }
                    }
                }
            }
        }
        item {
            ErrandNote(errand)
            requested?.let { Note(stringResource(it), Modifier.padding(top = 12.dp)) }
        }
    }

    possible.find { it.key == asking }?.let { action ->
        Confirm(
            title = stringResource(action.question, machine.name),
            detail = stringResource(action.detail),
            confirm = action.label,
            onConfirm = {
                asking = null
                requested = null
                errand.run(done = { requested = R.string.action_requested }) { owner.act(machine.id, action.key) }
            },
            onCancel = { asking = null },
        )
    }
}

private const val CHART_REFRESH_MS = 30_000L

@StringRes
private fun rangeLabel(range: ChartRange) = when (range) {
    ChartRange.HOUR -> R.string.range_hour
    ChartRange.DAY -> R.string.range_day
    ChartRange.WEEK -> R.string.range_week
}

@Composable
fun Confirm(
    title: String,
    detail: String,
    @StringRes confirm: Int,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text(title) },
        text = { Text(detail) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(stringResource(confirm)) } },
        dismissButton = { TextButton(onClick = onCancel) { Text(stringResource(R.string.cancel)) } },
    )
}

@Composable
private fun StoragePage(storage: Storage, insets: PaddingValues, onBack: () -> Unit) {
    val rows = listOfNotNull(
        Fact(R.string.fact_status, stringResource(statusLabel(storage.status))),
        storageSpace(storage)?.let { Fact(R.string.fact_space, it) },
        storage.pool?.let { Fact(R.string.fact_pool, "${it.name}, ${it.state}") },
    )
    Page(insets) {
        item { PlaceTitle(storage.name, onBack) }
        storage.detail?.let { item { Note(it, Modifier.padding(top = 12.dp)) } }
        facts(null, rows)
        section(R.string.section_disks, storage.pool?.devices.orEmpty()) { disk ->
            ItemRow(
                // Only the state that ZFS calls healthy is shown as such.
                status = when {
                    disk.state != "ONLINE" -> Status.CRITICAL
                    disk.errors > 0 -> Status.WARNING
                    else -> Status.OK
                },
                title = disk.name,
                detail = stringResource(R.string.disk_detail, disk.state, disk.errors),
                titleLines = 2,
            )
        }
    }
}

@Composable
private fun SitePage(
    site: Site,
    live: Boolean,
    monitors: Boolean,
    owner: OwnerApi,
    insets: PaddingValues,
    onOpen: (Place) -> Unit,
    onBack: () -> Unit,
) {
    val errand = rememberErrand()
    val rows = listOfNotNull(
        Fact(R.string.fact_status, stringResource(statusLabel(site.status))),
        site.responseMs?.let { Fact(R.string.fact_response, stringResource(R.string.site_response, it.roundToInt())) },
        site.certificateDaysLeft?.let { Fact(R.string.fact_certificate, stringResource(R.string.days, it.toLong())) },
    )
    Page(insets) {
        item { PlaceTitle(site.name, onBack) }
        facts(null, rows)
        if (live) {
            item {
                MuteChoice(site.mutedUntil, errand.busy) { minutes ->
                    errand.run { owner.mute("site:${site.id}", minutes) }
                }
                ErrandNote(errand)
            }
        }
        if (live && monitors) {
            item {
                OutlinedButton(
                    onClick = { onOpen(Place(Kind.MONITOR, site.id)) },
                    modifier = Modifier.fillMaxWidth().padding(top = 24.dp),
                ) { Text(stringResource(R.string.monitor_edit)) }
            }
        }
    }
}

/** Silence for a while. It always ends by itself. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MuteChoice(mutedUntil: String?, busy: Boolean, onMute: (Int) -> Unit) {
    Note(
        if (mutedUntil == null) {
            stringResource(R.string.mute_for)
        } else {
            stringResource(R.string.muted_until, moment(mutedUntil))
        },
        Modifier.padding(top = 24.dp, bottom = 4.dp),
    )
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (mutedUntil != null) {
            OutlinedButton(onClick = { onMute(0) }, enabled = !busy) { Text(stringResource(R.string.unmute)) }
        } else {
            for (hours in listOf(1, 8, 24)) {
                OutlinedButton(onClick = { onMute(hours * 60) }, enabled = !busy) {
                    Text(stringResource(R.string.hours, hours.toLong()))
                }
            }
        }
    }
}

/** For lists that are grouped by day. */
fun sameDay(first: Long, second: Long): Boolean =
    java.time.Instant.ofEpochMilli(first).atZone(java.time.ZoneId.systemDefault()).toLocalDate() ==
        java.time.Instant.ofEpochMilli(second).atZone(java.time.ZoneId.systemDefault()).toLocalDate()
