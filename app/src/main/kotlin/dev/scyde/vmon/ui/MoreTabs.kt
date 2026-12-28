package dev.scyde.vmon.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.text.format.DateUtils
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import dev.scyde.vmon.BuildConfig
import dev.scyde.vmon.R
import dev.scyde.vmon.data.GatewayError
import dev.scyde.vmon.data.HistoryEvent
import dev.scyde.vmon.data.Link
import dev.scyde.vmon.data.OwnerApi
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.data.Update
import dev.scyde.vmon.data.problemOf
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.push.PushStatus
import java.time.Instant

@Composable
fun HistoryTab(screen: Screen.Overview, owner: OwnerApi, insets: PaddingValues) {
    var events by remember { mutableStateOf<List<HistoryEvent>?>(null) }
    var next by remember { mutableStateOf<Long?>(null) }
    var problem by remember { mutableStateOf<GatewayError?>(null) }
    val errand = rememberErrand()
    val live = screen.link == Link.LIVE
    LaunchedEffect(live) {
        if (live) {
            problem = problemOf {
                val page = owner.history()
                events = page.events
                next = page.nextBefore
            }
        }
    }
    val days = remember(events) { byDay(events.orEmpty()) }

    Page(insets) {
        item { PageTitle(stringResource(R.string.tab_history)) }
        when {
            problem != null -> item { problem?.let { Problem(it) } }
            events == null -> item { Note(stringResource(R.string.loading), Modifier.padding(top = 8.dp)) }
            events?.isEmpty() == true -> item {
                Note(stringResource(R.string.history_empty), Modifier.padding(top = 8.dp))
            }
        }
        for ((day, rows) in days) {
            item {
                Text(
                    text = DateUtils.formatDateTime(
                        LocalContext.current,
                        day,
                        DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_SHOW_DATE,
                    ),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.padding(top = 24.dp),
                )
            }
            section(null, rows) { EventRow(it) }
        }
        next?.let { before ->
            item {
                OutlinedButton(
                    onClick = {
                        errand.run {
                            val page = owner.history(before)
                            events = events.orEmpty() + page.events
                            next = page.nextBefore
                        }
                    },
                    enabled = !errand.busy,
                    modifier = Modifier.fillMaxWidth().padding(top = 16.dp),
                ) { Text(stringResource(R.string.history_older)) }
                ErrandNote(errand)
            }
        }
    }
}

private fun millis(event: HistoryEvent): Long = Instant.parse(event.at).toEpochMilli()

private fun byDay(events: List<HistoryEvent>): List<Pair<Long, List<HistoryEvent>>> {
    val days = mutableListOf<Pair<Long, MutableList<HistoryEvent>>>()
    for (event in events) {
        val last = days.lastOrNull()
        if (last != null && sameDay(last.first, millis(event))) {
            last.second += event
        } else {
            days += millis(event) to mutableListOf(event)
        }
    }
    return days
}

@Composable
private fun EventRow(event: HistoryEvent) {
    val time = DateUtils.formatDateTime(LocalContext.current, millis(event), DateUtils.FORMAT_SHOW_TIME)
    if (event.kind == "action") {
        // The gateway writes these as short sentences, such as "reboot requested".
        val text = event.to.orEmpty().replaceFirstChar { it.uppercase() }
        val by = stringResource(R.string.history_by, event.from.orEmpty())
        ItemRow(Status.OFF, event.name, "$time  $text\n$by", titleLines = 2, label = R.string.history_you)
        return
    }
    val change = when {
        event.from == null -> stringResource(R.string.history_new)
        event.to == null -> stringResource(R.string.history_gone)
        else -> stringResource(R.string.history_before, stringResource(statusLabel(status(event.from))))
    }
    val now = if (event.to == null) Status.OFF else status(event.to)
    val label = when {
        event.to == null && event.kind == "alert" -> R.string.history_resolved
        event.to == null -> R.string.history_removed
        event.to == "info" -> R.string.severity_info
        else -> statusLabel(now)
    }
    ItemRow(now, event.name, "$time  $change", titleLines = 3, label = label)
}

private fun status(text: String): Status = when (text) {
    "ok" -> Status.OK
    "warning" -> Status.WARNING
    "critical" -> Status.CRITICAL
    "off", "info" -> Status.OFF
    else -> Status.UNKNOWN
}

@Composable
fun MoreTab(
    screen: Screen.Overview,
    owner: OwnerApi,
    push: PushStatus,
    insets: PaddingValues,
    onPush: () -> Unit,
    onForget: () -> Unit,
) {
    val live = screen.link == Link.LIVE
    val state = screen.state
    val errand = rememberErrand()
    var update by remember { mutableStateOf<Update?>(null) }
    LaunchedEffect(live) { if (live) problemOf { update = owner.update() } }

    Page(insets) {
        item { PageTitle(stringResource(R.string.tab_more)) }
        if (live && state != null) {
            section(R.string.section_notifications, listOf(push)) { PushRow(it, onPush) }
            item {
                MuteChoice(state.mutedUntil, errand.busy) { minutes -> errand.run { owner.mute("all", minutes) } }
                ErrandNote(errand)
            }
            section(
                R.string.section_features,
                listOf(
                    R.string.feature_charts to state.features.charts,
                    R.string.feature_monitors to state.features.monitors,
                    R.string.feature_actions to state.machines.any { it.actions.isNotEmpty() },
                    R.string.feature_hosting to (state.hosting != null),
                ),
            ) { (name, on) -> FeatureRow(name, on) }
        } else {
            item { Note(lastUpdate(screen.receivedAt), Modifier.padding(top = 8.dp)) }
        }
        section(R.string.section_app, listOf(update)) { UpdateRow(it) }
        if (state?.demo != true) item { Forget(onForget) }
    }
}

@Composable
private fun FeatureRow(@StringRes name: Int, on: Boolean) = ItemRow(
    status = if (on) Status.OK else Status.OFF,
    title = stringResource(name),
    detail = if (on) null else stringResource(R.string.feature_off),
    label = if (on) R.string.push_on else R.string.push_off,
)

@Composable
private fun UpdateRow(update: Update?) {
    val context = LocalContext.current
    val newer = update?.takeIf { it.build > BuildConfig.VERSION_CODE }
    ItemRow(
        status = if (newer == null) Status.OFF else Status.WARNING,
        title = stringResource(R.string.version, BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE),
        detail = when {
            newer != null -> stringResource(R.string.update_available, newer.build)
            update != null -> stringResource(R.string.update_none)
            else -> null
        },
        titleLines = 2,
        label = if (newer == null) R.string.installed else R.string.update_download,
        // The browser downloads it, and Android checks the signature before installing.
        onClick = newer?.let {
            {
                try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, it.url.toUri()))
                } catch (_: ActivityNotFoundException) {
                    // A phone without a browser has nothing to open it with.
                }
            }
        },
    )
}
