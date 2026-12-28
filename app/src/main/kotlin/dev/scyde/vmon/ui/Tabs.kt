package dev.scyde.vmon.ui

import android.os.SystemClock
import android.text.format.DateUtils
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.scyde.vmon.R
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.OwnerApi
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.model.Alert
import dev.scyde.vmon.model.Machine
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.push.PushStatus
import kotlinx.coroutines.delay

private val needsAttention = setOf(Status.CRITICAL, Status.WARNING, Status.UNKNOWN)

@Composable
fun HomeTab(
    screen: Screen.Overview,
    owner: OwnerApi,
    insets: PaddingValues,
    onTab: (Tab) -> Unit,
    onOpen: (Place) -> Unit,
) {
    val errand = rememberErrand()
    var alertId by rememberSaveable { mutableStateOf<String?>(null) }
    var showAcknowledged by rememberSaveable { mutableStateOf(false) }
    val state = screen.state
    val live = screen.link == Link.LIVE

    Page(insets) {
        if (state?.demo == true) {
            item { Note(stringResource(R.string.demo_banner), Modifier.padding(bottom = 28.dp)) }
        }
        item { Headline(screen) }
        if (live && state?.mutedUntil != null) {
            item { Note(stringResource(R.string.muted_until, moment(state.mutedUntil)), Modifier.padding(top = 8.dp)) }
        }
        item { ErrandNote(errand) }
        if (state != null) {
            val open = state.alerts.filter { !it.acknowledged }
            val acknowledged = state.alerts.filter { it.acknowledged }
            if (live) {
                section(R.string.section_sources, state.sources.filter { it.status != Status.OK }) {
                    ItemRow(Status.UNKNOWN, it.id, it.message, titleLines = 2)
                }
            }
            state.outage?.let { outage ->
                section(R.string.section_outage, listOf(outage)) {
                    ItemRow(
                        status = Status.CRITICAL,
                        title = stringResource(R.string.outage_since, moment(it.startedAt)),
                        detail = stringResource(if (it.acknowledged) R.string.outage_known else R.string.outage_reminds),
                        titleLines = 2,
                        label = if (it.acknowledged) R.string.acknowledged else R.string.acknowledge,
                        onClick = if (it.acknowledged) null else ({ errand.run { owner.acknowledge("outage") } }),
                    )
                }
            }
            section(R.string.section_alerts, open) { AlertRow(it, onClick = { alertId = it.id }) }
            // Without a connection everything is unknown, so a list says nothing.
            if (live) attention(state, onOpen)
            summary(state, onTab)
            if (acknowledged.isNotEmpty()) {
                section(R.string.section_acknowledged, listOf(acknowledged.size)) { count ->
                    ItemRow(
                        status = Status.OFF,
                        title = pluralStringResource(R.plurals.acknowledged_alerts, count, count),
                        detail = null,
                        label = if (showAcknowledged) R.string.hide else R.string.show,
                        onClick = { showAcknowledged = !showAcknowledged },
                    )
                }
                if (showAcknowledged) section(null, acknowledged) { AlertRow(it, onClick = { alertId = it.id }) }
            }
        }
    }

    state?.alerts?.find { it.id == alertId }?.let { alert ->
        AlertDetails(
            alert,
            canAcknowledge = live && !alert.acknowledged,
            onAcknowledge = {
                alertId = null
                errand.run { owner.acknowledge(alert.id) }
            },
            onClose = { alertId = null },
        )
    }
}

@Composable
private fun AlertDetails(alert: Alert, canAcknowledge: Boolean, onAcknowledge: () -> Unit, onClose: () -> Unit) {
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(alert.title) },
        text = {
            Text(
                listOfNotNull(
                    alert.detail,
                    stringResource(R.string.alert_since, moment(alert.startedAt)),
                    if (canAcknowledge) stringResource(R.string.acknowledge_detail) else null,
                ).joinToString("\n\n"),
            )
        },
        confirmButton = {
            if (canAcknowledge) TextButton(onClick = onAcknowledge) { Text(stringResource(R.string.acknowledge)) }
        },
        dismissButton = { TextButton(onClick = onClose) { Text(stringResource(R.string.close)) } },
    )
}

@Composable
fun PushRow(status: PushStatus, onClick: () -> Unit) {
    val (color, title, detail) = when (status) {
        PushStatus.CHECKING -> Triple(Status.OFF, R.string.push_checking, null)
        PushStatus.ON -> Triple(Status.OK, R.string.push_on, null)
        PushStatus.TEST_SENT -> Triple(Status.OK, R.string.push_on, R.string.push_test_sent)
        PushStatus.NOT_ALLOWED -> Triple(Status.WARNING, R.string.push_off, R.string.push_not_allowed)
        PushStatus.NOT_SET_UP -> Triple(Status.WARNING, R.string.push_off, R.string.push_not_set_up)
        PushStatus.FAILED -> Triple(Status.WARNING, R.string.push_off, R.string.push_failed)
    }
    val action = when (status) {
        PushStatus.CHECKING -> R.string.push_wait
        PushStatus.ON, PushStatus.TEST_SENT -> R.string.push_test
        PushStatus.NOT_ALLOWED -> R.string.push_allow
        else -> R.string.push_retry
    }
    ItemRow(
        status = color,
        title = stringResource(title),
        detail = detail?.let { stringResource(it) },
        label = action,
        onClick = if (status == PushStatus.CHECKING) null else onClick,
    )
}

private fun LazyListScope.attention(state: VmonState, onOpen: (Place) -> Unit) {
    val rows = buildList<@Composable () -> Unit> {
        state.machines.filter { it.status in needsAttention }.forEach {
            add { MachineRow(it, onClick = { onOpen(Place(Kind.MACHINE, it.id)) }) }
        }
        state.sites.filter { it.status in needsAttention }.forEach {
            add { SiteRow(it, onClick = { onOpen(Place(Kind.SITE, it.id)) }) }
        }
        state.storages.filter { it.status in needsAttention }.forEach {
            add { StorageRow(it, onClick = { onOpen(Place(Kind.STORAGE, it.id)) }) }
        }
    }
    section(R.string.section_attention, rows) { row -> row() }
}

private data class Group(val title: Int, val tab: Tab, val statuses: List<Status>)

private fun LazyListScope.summary(state: VmonState, onTab: (Tab) -> Unit) {
    val groups = listOf(
        Group(R.string.tab_servers, Tab.SERVERS, state.machines.map { it.status }),
        Group(R.string.tab_sites, Tab.SITES, state.sites.map { it.status }),
        Group(R.string.section_storage, Tab.SERVERS, state.storages.map { it.status }),
        Group(R.string.section_hosting, Tab.SERVERS, state.hosting?.services.orEmpty().map { it.status }),
    ).filter { it.statuses.isNotEmpty() }
    section(R.string.section_summary, groups) { group ->
        val ok = group.statuses.count { it == Status.OK }
        val off = group.statuses.count { it == Status.OFF }
        ItemRow(
            status = worst(group.statuses),
            title = stringResource(group.title),
            detail = when {
                // "0 of 5 OK" would sound like an outage.
                group.statuses.all { it == Status.UNKNOWN } ->
                    stringResource(R.string.summary_unknown, group.statuses.size)
                off == 0 -> stringResource(R.string.summary_ok, ok, group.statuses.size)
                else -> stringResource(R.string.summary_ok_off, ok, group.statuses.size, off)
            },
            label = R.string.open,
            onClick = { onTab(group.tab) },
        )
    }
}

private fun worst(statuses: List<Status>): Status =
    listOf(Status.CRITICAL, Status.UNKNOWN, Status.WARNING, Status.OK).firstOrNull { it in statuses } ?: Status.OFF

@Composable
private fun Headline(screen: Screen.Overview) {
    val state = screen.state
    if (screen.link == Link.LIVE && state != null) {
        val active = state.alerts.count { !it.acknowledged }
        val detail = when {
            state.overall == Status.UNKNOWN -> stringResource(R.string.overall_unknown_detail)
            active == 0 -> stringResource(R.string.no_alerts)
            else -> pluralStringResource(R.plurals.active_alerts, active, active)
        }
        Overall(state.overall, stringResource(overallTitle(state.overall)), detail)
        LiveNote(state)
        return
    }
    val updated = lastUpdate(screen.receivedAt)
    when (screen.link) {
        Link.OFFLINE -> Overall(Status.UNKNOWN, stringResource(R.string.link_offline), updated)
        Link.BLOCKED -> Overall(
            Status.UNKNOWN,
            stringResource(R.string.overall_unknown),
            stringResource(R.string.link_blocked) + "\n" + updated,
        )
        else -> Overall(Status.UNKNOWN, stringResource(R.string.link_connecting), updated)
    }
}

/** How old the numbers really are, counted from when they were measured. */
@Composable
private fun LiveNote(state: VmonState) {
    val age = remember(state) { state.measuredAgeMillis() }
    val arrived = remember(state) { SystemClock.elapsedRealtime() }
    var now by remember(state) { mutableLongStateOf(arrived) }
    LaunchedEffect(state) {
        while (true) {
            delay(1_000)
            now = SystemClock.elapsedRealtime()
        }
    }
    val text = if (age == null) {
        stringResource(R.string.live)
    } else {
        stringResource(R.string.live_measured, ((age + now - arrived) / 1_000).toInt())
    }
    Note(text, Modifier.padding(top = 8.dp))
}

@Composable
fun lastUpdate(receivedAt: Long?): String {
    if (receivedAt == null) return stringResource(R.string.never_updated)
    val flags = DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_MONTH
    return stringResource(R.string.last_update, DateUtils.formatDateTime(LocalContext.current, receivedAt, flags))
}

@Composable
fun Forget(onForget: () -> Unit) {
    var asking by rememberSaveable { mutableStateOf(false) }
    TextButton(onClick = { asking = true }, modifier = Modifier.padding(top = 32.dp)) {
        Text(stringResource(R.string.forget), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (asking) {
        AlertDialog(
            onDismissRequest = { asking = false },
            title = { Text(stringResource(R.string.forget_question)) },
            text = { Text(stringResource(R.string.forget_detail)) },
            confirmButton = {
                TextButton(onClick = {
                    asking = false
                    onForget()
                }) { Text(stringResource(R.string.forget_confirm)) }
            },
            dismissButton = {
                TextButton(onClick = { asking = false }) { Text(stringResource(R.string.cancel)) }
            },
        )
    }
}

@Composable
fun ServersTab(screen: Screen.Overview, insets: PaddingValues, onOpen: (Place) -> Unit) {
    val machines = screen.state?.machines.orEmpty()
    val storages = screen.state?.storages.orEmpty()
    val hosting = screen.state?.hosting
    val row: @Composable (Machine) -> Unit = { machine ->
        MachineRow(machine, onClick = { onOpen(Place(Kind.MACHINE, machine.id)) })
    }
    ListTab(R.string.tab_servers, screen, insets, empty = machines.isEmpty() && storages.isEmpty()) {
        section(R.string.section_hosts, machines.filter { it.kind == "host" }, row)
        section(R.string.section_vms, machines.filter { it.kind != "host" && it.kind != "container" }, row)
        section(R.string.section_containers, machines.filter { it.kind == "container" }, row)
        section(R.string.section_storage, storages) {
            StorageRow(it, onClick = { onOpen(Place(Kind.STORAGE, it.id)) })
        }
        if (hosting != null) {
            section(R.string.section_hosting, hosting.services) { ItemRow(it.status, it.name, null) }
            item {
                val accounts = pluralStringResource(R.plurals.hosting_accounts, hosting.accounts, hosting.accounts)
                val suspended = stringResource(R.string.hosting_suspended, hosting.suspended)
                Note("$accounts, $suspended", Modifier.padding(top = 12.dp))
            }
        }
    }
}

@Composable
fun SitesTab(screen: Screen.Overview, insets: PaddingValues, onOpen: (Place) -> Unit) {
    val sites = screen.state?.sites.orEmpty()
    ListTab(R.string.tab_sites, screen, insets, empty = sites.isEmpty()) {
        section(null, sites) { SiteRow(it, onClick = { onOpen(Place(Kind.SITE, it.id)) }) }
        if (screen.link == Link.LIVE && screen.state?.features?.monitors == true) {
            item {
                OutlinedButton(
                    onClick = { onOpen(Place(Kind.MONITORS)) },
                    modifier = Modifier.fillMaxWidth().padding(top = 24.dp),
                ) { Text(stringResource(R.string.manage_monitors)) }
            }
        }
    }
}

@Composable
private fun ListTab(
    title: Int,
    screen: Screen.Overview,
    insets: PaddingValues,
    empty: Boolean,
    content: LazyListScope.() -> Unit,
) {
    Page(insets) {
        item { PageTitle(stringResource(title)) }
        if (screen.link != Link.LIVE) {
            item { Note(lastUpdate(screen.receivedAt), Modifier.padding(top = 8.dp)) }
        } else if (empty) {
            item { Note(stringResource(R.string.nothing_here), Modifier.padding(top = 8.dp)) }
        }
        content()
    }
}
