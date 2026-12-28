package dev.scyde.vmon.data

import dev.scyde.vmon.model.VmonState
import java.io.IOException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.timeout
import kotlinx.coroutines.withContext
import kotlin.time.Duration.Companion.seconds

enum class Link { CONNECTING, LIVE, OFFLINE, BLOCKED }

enum class PairProblem { NOT_A_CODE, CODE_REFUSED, UNREACHABLE, BLOCKED, REVOKED, SCANNER }

sealed interface Screen {
    data class Unpaired(val busy: Boolean = false, val problem: PairProblem? = null) : Screen

    /** Unless [link] is LIVE, [state] says nothing about how things are now. */
    data class Overview(val state: VmonState?, val link: Link, val receivedAt: Long?) : Screen
}

/** Keeps the overview up to date for as long as [run] is running. */
class Connection(
    private val api: GatewayApi,
    private val store: Store,
    private val now: () -> Long = System::currentTimeMillis,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    private val mutableScreen = MutableStateFlow(start())
    val screen: StateFlow<Screen> = mutableScreen.asStateFlow()

    private fun start(): Screen {
        if (store.paired == null) return Screen.Unpaired()
        val saved = store.loadState()
        return Screen.Overview(saved?.state?.withoutStatus(), Link.CONNECTING, saved?.receivedAt)
    }

    suspend fun pair(text: String, deviceName: String): Boolean {
        val pairing = Pairing.parse(text)
        if (pairing == null) {
            mutableScreen.value = Screen.Unpaired(problem = PairProblem.NOT_A_CODE)
            return false
        }
        mutableScreen.value = Screen.Unpaired(busy = true)
        return try {
            val paired = api.pair(pairing, deviceName)
            withContext(io) { store.paired = paired }
            mutableScreen.value = start()
            true
        } catch (error: IOException) {
            mutableScreen.value = Screen.Unpaired(
                problem = when (error) {
                    is GatewayError.CodeRefused -> PairProblem.CODE_REFUSED
                    is GatewayError.Blocked -> PairProblem.BLOCKED
                    else -> PairProblem.UNREACHABLE
                },
            )
            false
        }
    }

    fun scannerFailed() {
        if (mutableScreen.value is Screen.Unpaired) {
            mutableScreen.value = Screen.Unpaired(problem = PairProblem.SCANNER)
        }
    }

    suspend fun forget(problem: PairProblem? = null) {
        withContext(io) { store.clear() }
        mutableScreen.value = Screen.Unpaired(problem = problem)
    }

    /** Runs until cancelled, or until this phone is no longer paired. */
    @OptIn(FlowPreview::class)
    suspend fun run() {
        var failures = 0
        while (true) {
            val paired = withContext(io) { store.paired } ?: return
            if (failures == 0) lose(Link.CONNECTING)
            try {
                val token = api.signIn(paired)
                // The gateway sends at least every 5 seconds. A longer silence is a dead line.
                api.stream(paired, token).timeout(SILENCE).collect { received ->
                    failures = 0
                    val at = now()
                    mutableScreen.value = Screen.Overview(received.state, Link.LIVE, at)
                    withContext(io) { store.saveState(received.text, at) }
                }
                lose(Link.OFFLINE)
            } catch (_: GatewayError.DeviceRefused) {
                forget(PairProblem.REVOKED)
                return
            } catch (_: GatewayError.SessionEnded) {
                lose(Link.CONNECTING)
            } catch (_: GatewayError.Refused) {
                lose(Link.OFFLINE)
            } catch (_: GatewayError.Blocked) {
                lose(Link.BLOCKED)
            } catch (_: TimeoutCancellationException) {
                lose(Link.OFFLINE)
            } catch (_: IOException) {
                lose(Link.OFFLINE)
            } catch (_: IllegalArgumentException) {
                // The gateway answers in a format this version cannot read.
                lose(Link.OFFLINE)
            }
            delay(RETRY[failures.coerceAtMost(RETRY.lastIndex)])
            failures++
        }
    }

    private fun lose(link: Link) {
        val current = mutableScreen.value as? Screen.Overview ?: return
        mutableScreen.value = current.copy(state = current.state?.withoutStatus(), link = link)
    }

    private companion object {
        val SILENCE = 20.seconds
        val RETRY = listOf(1.seconds, 2.seconds, 5.seconds)
    }
}
