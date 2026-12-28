package dev.scyde.vmon.data

import java.net.URLEncoder
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Points are the time in milliseconds and a percentage. */
@Serializable
data class Chart(val cpu: List<List<Double>>, val memory: List<List<Double>>, val disk: List<List<Double>>)

enum class ChartRange(val key: String) { HOUR("1h"), DAY("24h"), WEEK("7d") }

@Serializable
data class HistoryEvent(
    val id: Long,
    val at: String,
    val kind: String,
    val itemId: String,
    val name: String,
    val from: String?,
    val to: String?,
)

@Serializable
data class HistoryPage(val events: List<HistoryEvent>, val nextBefore: Long?)

@Serializable
data class MonitorInfo(
    val id: String,
    val name: String,
    val type: String,
    val target: String,
    val port: Int?,
    val intervalSeconds: Int,
    val active: Boolean,
    val editable: Boolean,
)

@Serializable
data class MonitorInput(
    val name: String,
    val type: String,
    val target: String,
    val port: Int?,
    val intervalSeconds: Int,
)

@Serializable
data class Update(val build: Long, val url: String)

/** Everything the owner can ask for besides the live state. Fails with [GatewayError]. */
interface OwnerApi {
    suspend fun chart(machineId: String, range: ChartRange): Chart

    suspend fun history(before: Long? = null): HistoryPage

    suspend fun act(machineId: String, action: String)

    suspend fun acknowledge(alertId: String)

    /** [key] is `all` or `site:<id>`. Zero minutes ends it. */
    suspend fun mute(key: String, minutes: Int)

    suspend fun monitors(): List<MonitorInfo>

    /** Adds a monitor when [id] is null. */
    suspend fun saveMonitor(id: String?, input: MonitorInput)

    /** [what] is pause, resume or delete. */
    suspend fun changeMonitor(monitor: MonitorInfo, what: String)

    suspend fun update(): Update?
}

/** Signs in when needed and keeps the session for the next question. */
class RemoteOwner(private val store: Store, gateway: () -> Gateway) : OwnerApi {
    private val gateway by lazy(gateway)
    private val json = Json { ignoreUnknownKeys = true }
    private var session: Pair<Paired, String>? = null

    override suspend fun chart(machineId: String, range: ChartRange): Chart =
        read("/api/v1/charts?machine=${encode(machineId)}&range=${range.key}")

    override suspend fun history(before: Long?): HistoryPage =
        read("/api/v1/events?limit=50" + if (before == null) "" else "&before=$before")

    override suspend fun act(machineId: String, action: String) =
        signedIn { paired, token -> gateway.act(paired, token, machineId, action) }

    override suspend fun acknowledge(alertId: String) =
        send("/api/v1/alerts/acknowledge", json.encodeToString(Id(alertId)))

    override suspend fun mute(key: String, minutes: Int) =
        send("/api/v1/mute", json.encodeToString(Mute(key, minutes)))

    override suspend fun monitors(): List<MonitorInfo> = read<Monitors>("/api/v1/monitors").monitors

    override suspend fun saveMonitor(id: String?, input: MonitorInput) =
        send("/api/v1/monitors" + if (id == null) "" else "/${encode(id)}", json.encodeToString(input))

    override suspend fun changeMonitor(monitor: MonitorInfo, what: String) =
        send("/api/v1/monitors/${encode(monitor.id)}/$what", json.encodeToString(Name(monitor.name)))

    override suspend fun update(): Update? = read<UpdateAnswer>("/api/v1/update").update

    private suspend inline fun <reified T> read(path: String): T {
        val text = signedIn { paired, token -> gateway.ask(paired, token, path) }
        return try {
            json.decodeFromString<T>(text)
        } catch (_: IllegalArgumentException) {
            // Another version of the gateway.
            throw GatewayError.Refused(null)
        }
    }

    private suspend fun send(path: String, body: String) {
        signedIn { paired, token -> gateway.ask(paired, token, path, body) }
    }

    private suspend fun <T> signedIn(block: suspend (Paired, String) -> T): T {
        val paired = store.paired ?: throw GatewayError.SessionEnded()
        session?.let { (owner, token) ->
            if (owner == paired) {
                try {
                    return block(paired, token)
                } catch (_: GatewayError.SessionEnded) {
                    session = null
                }
            }
        }
        val token = gateway.signIn(paired)
        session = paired to token
        return block(paired, token)
    }

    private fun encode(text: String) = URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    @Serializable
    private data class Id(val id: String)

    @Serializable
    private data class Name(val name: String)

    @Serializable
    private data class Mute(val key: String, val minutes: Int)

    @Serializable
    private data class Monitors(val monitors: List<MonitorInfo>)

    @Serializable
    private data class UpdateAnswer(val update: Update?)
}

/** Null when the gateway did what was asked. */
suspend fun problemOf(block: suspend () -> Unit): GatewayError? = try {
    block()
    null
} catch (error: CancellationException) {
    throw error
} catch (error: GatewayError) {
    error
}
