package dev.scyde.vmon.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.scyde.vmon.R
import dev.scyde.vmon.data.GatewayError
import dev.scyde.vmon.data.MonitorInfo
import dev.scyde.vmon.data.MonitorInput
import dev.scyde.vmon.data.OwnerApi
import dev.scyde.vmon.data.problemOf
import dev.scyde.vmon.model.Status

private val types = listOf(
    "http" to R.string.monitor_http,
    "ping" to R.string.monitor_ping,
    "port" to R.string.monitor_port,
)

/** All monitors, also the paused ones, which are not in the list of sites. */
@Composable
fun MonitorsPage(owner: OwnerApi, insets: PaddingValues, onOpen: (Place) -> Unit, onBack: () -> Unit) {
    var monitors by remember { mutableStateOf<List<MonitorInfo>?>(null) }
    var problem by remember { mutableStateOf<GatewayError?>(null) }
    LaunchedEffect(Unit) { problem = problemOf { monitors = owner.monitors().sortedBy { it.name.lowercase() } } }

    Page(insets) {
        item { PlaceTitle(stringResource(R.string.monitors), onBack) }
        item {
            Button(
                onClick = { onOpen(Place(Kind.MONITOR)) },
                modifier = Modifier.fillMaxWidth().padding(top = 16.dp),
            ) { Text(stringResource(R.string.monitor_add)) }
        }
        if (monitors == null) {
            item {
                problem?.let { Problem(it) } ?: Note(stringResource(R.string.loading), Modifier.padding(top = 12.dp))
            }
        }
        section(null, monitors.orEmpty()) { monitor ->
            ItemRow(
                status = Status.OFF,
                title = monitor.name,
                detail = monitor.port?.let { "${monitor.target}:$it" } ?: monitor.target,
                label = if (monitor.active) R.string.monitor_active else R.string.monitor_paused,
                onClick = { onOpen(Place(Kind.MONITOR, monitor.id)) },
            )
        }
    }
}

@Composable
fun MonitorPage(id: String?, owner: OwnerApi, insets: PaddingValues, onBack: () -> Unit) {
    var monitor by remember(id) { mutableStateOf<MonitorInfo?>(null) }
    var loaded by remember(id) { mutableStateOf(id == null) }
    var problem by remember(id) { mutableStateOf<GatewayError?>(null) }
    LaunchedEffect(id) {
        if (id != null) {
            problem = problemOf {
                monitor = owner.monitors().find { it.id == id }
                loaded = true
            }
        }
    }
    val current = monitor
    if (loaded && (id == null || current != null)) {
        MonitorForm(current, owner, insets, onBack)
        return
    }
    Page(insets) {
        item { PlaceTitle(stringResource(R.string.monitor_edit), onBack) }
        item {
            val text = if (loaded) R.string.gone else R.string.loading
            problem?.let { Problem(it) } ?: Note(stringResource(text), Modifier.padding(top = 12.dp))
        }
    }
}

@Composable
private fun MonitorForm(monitor: MonitorInfo?, owner: OwnerApi, insets: PaddingValues, onBack: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(monitor?.name.orEmpty()) }
    var type by rememberSaveable { mutableStateOf(monitor?.type ?: "http") }
    var target by rememberSaveable { mutableStateOf(monitor?.target ?: "https://") }
    var port by rememberSaveable { mutableStateOf(monitor?.port?.toString().orEmpty()) }
    var interval by rememberSaveable { mutableStateOf((monitor?.intervalSeconds ?: 60).toString()) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val errand = rememberErrand()
    val seconds = interval.toIntOrNull()?.takeIf { it in 20..86_400 }
    val number = port.toIntOrNull()?.takeIf { it in 1..65_535 }
    val complete = name.isNotBlank() && target.isNotBlank() && target != "https://" && seconds != null &&
        (type != "port" || number != null)

    Page(insets) {
        item {
            val title = if (monitor == null) R.string.monitor_new else R.string.monitor_edit
            PlaceTitle(stringResource(title), onBack)
        }
        item {
            if (monitor != null && !monitor.editable) {
                Note(stringResource(R.string.monitor_not_editable), Modifier.padding(top = 16.dp))
                return@item
            }
            Column(
                Modifier.padding(top = 16.dp).imePadding(),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (monitor == null) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        types.forEach { (key, label) ->
                            FilterChip(
                                selected = type == key,
                                onClick = {
                                    if (key != "http") target = target.removePrefix("https://")
                                    if (key == "http" && target.isEmpty()) target = "https://"
                                    type = key
                                },
                                label = { Text(stringResource(label)) },
                            )
                        }
                    }
                }
                Field(R.string.monitor_name, name) { name = it }
                val address = if (type == "http") R.string.monitor_url else R.string.monitor_host
                Field(address, target, KeyboardType.Uri) { target = it.trim() }
                if (type == "port") Field(R.string.monitor_port_number, port, KeyboardType.Number) { port = it }
                Field(R.string.monitor_interval, interval, KeyboardType.Number, wrong = seconds == null) {
                    interval = it
                }
                Button(
                    onClick = {
                        val input = MonitorInput(
                            name.trim(),
                            type,
                            target,
                            number.takeIf { type == "port" },
                            seconds ?: return@Button,
                        )
                        errand.run(done = onBack) { owner.saveMonitor(monitor?.id, input) }
                    },
                    enabled = complete && !errand.busy,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(stringResource(if (errand.busy) R.string.saving else R.string.save)) }
            }
        }
        item { ErrandNote(errand) }
        if (monitor != null) {
            item {
                Row(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedButton(
                        onClick = {
                            val what = if (monitor.active) "pause" else "resume"
                            errand.run(done = onBack) { owner.changeMonitor(monitor, what) }
                        },
                        enabled = !errand.busy,
                    ) { Text(stringResource(if (monitor.active) R.string.monitor_pause else R.string.monitor_resume)) }
                    TextButton(onClick = { deleting = true }, enabled = !errand.busy) {
                        Text(stringResource(R.string.monitor_delete), color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
    }
    if (deleting && monitor != null) {
        Confirm(
            title = stringResource(R.string.monitor_delete_question, monitor.name),
            detail = stringResource(R.string.monitor_delete_detail),
            confirm = R.string.monitor_delete,
            onConfirm = {
                deleting = false
                errand.run(done = onBack) { owner.changeMonitor(monitor, "delete") }
            },
            onCancel = { deleting = false },
        )
    }
}

@Composable
private fun Field(
    @StringRes label: Int,
    value: String,
    keyboard: KeyboardType = KeyboardType.Text,
    wrong: Boolean = false,
    onChange: (String) -> Unit,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(stringResource(label)) },
        singleLine = true,
        isError = wrong,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard),
        modifier = Modifier.fillMaxWidth(),
    )
}
