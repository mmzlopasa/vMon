package dev.scyde.vmon.ui

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import dev.scyde.vmon.data.OwnerApi
import dev.scyde.vmon.data.PairProblem
import dev.scyde.vmon.data.Screen
import dev.scyde.vmon.push.PushStatus

enum class Tab(@param:StringRes val title: Int, @param:DrawableRes val icon: Int) {
    HOME(R.string.tab_home, R.drawable.ic_home),
    SERVERS(R.string.tab_servers, R.drawable.ic_servers),
    SITES(R.string.tab_sites, R.drawable.ic_sites),
    HISTORY(R.string.tab_history, R.drawable.ic_history),
    MORE(R.string.tab_more, R.drawable.ic_more),
}

enum class Kind { MACHINE, STORAGE, SITE, MONITORS, MONITOR }

/** A page above the tabs. A monitor without an [id] is a new one. */
data class Place(val kind: Kind, val id: String? = null) : java.io.Serializable

@Composable
fun VmonApp(
    screen: Screen,
    owner: OwnerApi,
    push: PushStatus = PushStatus.CHECKING,
    onScan: () -> Unit = {},
    onPairText: (String) -> Unit = {},
    onPush: () -> Unit = {},
    onForget: () -> Unit = {},
    firstTab: Tab = Tab.HOME,
    firstPlace: Place? = null,
) {
    when (screen) {
        is Screen.Unpaired -> PairScreen(screen, onScan, onPairText)
        is Screen.Overview -> {
            var tab by rememberSaveable { mutableStateOf(firstTab) }
            var places by rememberSaveable { mutableStateOf(ArrayList(listOfNotNull(firstPlace))) }
            val open = { place: Place -> places = ArrayList(places + place) }
            val back = { places = ArrayList(places.dropLast(1)) }
            BackHandler(enabled = tab != Tab.HOME) { tab = Tab.HOME }
            BackHandler(enabled = places.isNotEmpty()) { back() }
            Scaffold(
                containerColor = MaterialTheme.colorScheme.background,
                bottomBar = {
                    NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
                        Tab.entries.forEach {
                            NavigationBarItem(
                                selected = it == tab,
                                onClick = {
                                    places = ArrayList()
                                    tab = it
                                },
                                icon = { Icon(painterResource(it.icon), contentDescription = null) },
                                label = { Text(stringResource(it.title)) },
                            )
                        }
                    }
                },
            ) { insets ->
                val place = places.lastOrNull()
                if (place != null) {
                    PlacePage(place, screen, owner, insets, onOpen = open, onBack = back)
                    return@Scaffold
                }
                when (tab) {
                    Tab.HOME -> HomeTab(screen, owner, insets, onTab = { tab = it }, onOpen = open)
                    Tab.SERVERS -> ServersTab(screen, insets, open)
                    Tab.SITES -> SitesTab(screen, insets, open)
                    Tab.HISTORY -> HistoryTab(screen, owner, insets)
                    Tab.MORE -> MoreTab(screen, owner, push, insets, onPush = onPush, onForget = onForget)
                }
            }
        }
    }
}

@Composable
fun LockScreen(onUnlock: () -> Unit) {
    Scaffold(containerColor = MaterialTheme.colorScheme.background) { insets ->
        Column(
            modifier = Modifier.fillMaxSize().padding(insets).padding(Gutter),
            verticalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            PageTitle(stringResource(R.string.app_name))
            Button(onClick = onUnlock) { Text(stringResource(R.string.unlock)) }
        }
    }
}

@Composable
private fun PairScreen(screen: Screen.Unpaired, onScan: () -> Unit, onPairText: (String) -> Unit) {
    var typing by rememberSaveable { mutableStateOf(false) }
    // Not saved with the activity: the text holds a secret.
    var text by remember { mutableStateOf("") }

    Scaffold(containerColor = MaterialTheme.colorScheme.background) { insets ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(insets)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Gutter, vertical = 48.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            PageTitle(stringResource(R.string.pair_title))
            Text(
                text = stringResource(R.string.pair_intro),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            screen.problem?.let {
                Text(
                    text = stringResource(problemText(it)),
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.error,
                )
            }
            Button(onClick = onScan, enabled = !screen.busy, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(if (screen.busy) R.string.pair_busy else R.string.pair_scan))
            }
            if (typing) {
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    label = { Text(stringResource(R.string.pair_field)) },
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth(),
                )
                TextButton(onClick = { onPairText(text) }, enabled = !screen.busy && text.isNotBlank()) {
                    Text(stringResource(R.string.pair_connect))
                }
            } else {
                TextButton(onClick = { typing = true }) { Text(stringResource(R.string.pair_type)) }
            }
        }
    }
}

@StringRes
private fun problemText(problem: PairProblem): Int = when (problem) {
    PairProblem.NOT_A_CODE -> R.string.pair_not_a_code
    PairProblem.CODE_REFUSED -> R.string.pair_code_refused
    PairProblem.UNREACHABLE -> R.string.pair_unreachable
    PairProblem.BLOCKED -> R.string.pair_blocked
    PairProblem.REVOKED -> R.string.pair_revoked
    PairProblem.SCANNER -> R.string.pair_scanner
}
