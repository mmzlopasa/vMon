package dev.scyde.vmon.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.scyde.vmon.R
import dev.scyde.vmon.data.GatewayError
import dev.scyde.vmon.data.problemOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** One request at a time from one page, with its result. */
class Errand(private val scope: CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<GatewayError?>(null)
        private set

    fun run(done: () -> Unit = {}, block: suspend () -> Unit) {
        if (busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                problem = problemOf(block)
                if (problem == null) done()
            } finally {
                busy = false
            }
        }
    }
}

@Composable
fun rememberErrand(): Errand {
    val scope = rememberCoroutineScope()
    return remember { Errand(scope) }
}

@Composable
fun ErrandNote(errand: Errand) {
    errand.problem?.let { Problem(it) }
}

@Composable
fun Problem(error: GatewayError) {
    Text(
        text = when (error) {
            is GatewayError.Refused -> error.reason ?: stringResource(R.string.problem_refused)
            is GatewayError.Blocked -> stringResource(R.string.link_blocked)
            else -> stringResource(R.string.problem_unreachable)
        },
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.error,
        modifier = Modifier.padding(top = 12.dp).semantics { liveRegion = LiveRegionMode.Polite },
    )
}
