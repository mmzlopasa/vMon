package dev.scyde.vmon.model

import java.time.Instant
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Mirror of gateway/src/model.ts. Both sides test against contract/examples. */
@Serializable
data class VmonState(
    val schemaVersion: Int,
    val demo: Boolean,
    val generatedAt: String,
    val overall: Status = Status.UNKNOWN,
    val sources: List<SourceHealth>,
    val machines: List<Machine>,
    val sites: List<Site>,
    val storages: List<Storage> = emptyList(),
    val alerts: List<Alert>,
    val hosting: Hosting? = null,
    val outage: Outage? = null,
    val mutedUntil: String? = null,
    val features: Features = Features(),
) {
    /** The same lists without any claim about how things are now. */
    fun withoutStatus(): VmonState = copy(
        overall = Status.UNKNOWN,
        machines = machines.map {
            it.copy(
                status = Status.UNKNOWN,
                cpuPercent = null,
                memoryPercent = null,
                diskPercent = null,
                uptimeSeconds = null,
                actions = emptyList(),
            )
        },
        sites = sites.map { it.copy(status = Status.UNKNOWN, responseMs = null) },
        storages = storages.map { it.copy(status = Status.UNKNOWN) },
        hosting = hosting?.let { hosting ->
            hosting.copy(services = hosting.services.map { it.copy(status = Status.UNKNOWN) })
        },
        outage = null,
    )

    /** Age of the oldest measurement when this state was made. Uses only the gateway's clock. */
    fun measuredAgeMillis(): Long? {
        val oldest = sources.mapNotNull { it.measuredAt }.minOfOrNull { Instant.parse(it).toEpochMilli() }
        return oldest?.let { (Instant.parse(generatedAt).toEpochMilli() - it).coerceAtLeast(0) }
    }

    companion object {
        private const val SUPPORTED_SCHEMA = 1

        // Unknown fields are allowed so an older app survives a newer gateway.
        // Unknown statuses become UNKNOWN, never OK.
        private val json = Json {
            ignoreUnknownKeys = true
            coerceInputValues = true
        }

        fun parse(text: String): VmonState {
            val state = json.decodeFromString<VmonState>(text)
            require(state.schemaVersion == SUPPORTED_SCHEMA) { "Unsupported schema ${state.schemaVersion}" }
            return state
        }
    }
}

@Serializable
enum class Status {
    @SerialName("ok")
    OK,

    @SerialName("warning")
    WARNING,

    @SerialName("critical")
    CRITICAL,

    @SerialName("unknown")
    UNKNOWN,

    @SerialName("off")
    OFF,
}

@Serializable
data class SourceHealth(
    val id: String,
    val status: Status = Status.UNKNOWN,
    val checkedAt: String,
    val message: String?,
    val measuredAt: String? = null,
)

@Serializable
data class Machine(
    val id: String,
    val name: String,
    val kind: String,
    val status: Status = Status.UNKNOWN,
    val cpuPercent: Double?,
    val memoryPercent: Double?,
    val diskPercent: Double?,
    val uptimeSeconds: Long?,
    val lastBackupAt: String? = null,
    /** Names from the gateway. Ones this version does not know are not offered. */
    val actions: List<String> = emptyList(),
)

@Serializable
data class Site(
    val id: String,
    val name: String,
    val status: Status = Status.UNKNOWN,
    val responseMs: Double?,
    val certificateDaysLeft: Int?,
    val mutedUntil: String? = null,
)

@Serializable
data class Storage(
    val id: String,
    val name: String,
    val status: Status = Status.UNKNOWN,
    val usedPercent: Double?,
    val totalBytes: Long?,
    val detail: String?,
    val pool: Pool? = null,
)

@Serializable
data class Pool(val name: String, val state: String, val devices: List<PoolDevice>)

@Serializable
data class PoolDevice(val name: String, val state: String, val errors: Long)

@Serializable
data class Hosting(val services: List<HostingService>, val accounts: Int, val suspended: Int)

@Serializable
data class HostingService(val name: String, val status: Status = Status.UNKNOWN)

@Serializable
data class Outage(val startedAt: String, val acknowledged: Boolean)

/** Parts that the gateway has been given access for. */
@Serializable
data class Features(val charts: Boolean = false, val monitors: Boolean = false)

@Serializable
data class Alert(
    val id: String,
    val severity: String,
    val title: String,
    val detail: String?,
    val startedAt: String,
    val acknowledged: Boolean,
)
