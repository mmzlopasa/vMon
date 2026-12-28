package dev.scyde.vmon.data

import kotlin.math.sin

/** Invented answers for the demo app and the tests. Nothing here connects to anything. */
class DemoOwner(private val now: () -> Long = System::currentTimeMillis) : OwnerApi {
    private val monitors = mutableListOf(
        MonitorInfo("s1", "Demo shop", "http", "https://shop.example.com", null, 60, active = true, editable = true),
        MonitorInfo("s2", "Demo mail", "port", "mail.example.com", 25, 60, active = true, editable = true),
        MonitorInfo("s3", "Demo printer", "ping", "printer.example.com", null, 120, active = false, editable = true),
    )

    override suspend fun chart(machineId: String, range: ChartRange): Chart {
        val step = when (range) {
            ChartRange.HOUR -> 30_000L
            ChartRange.DAY -> 720_000L
            ChartRange.WEEK -> 5_040_000L
        }
        fun wave(base: Double, height: Double, speed: Double) = (0 until 120).map {
            listOf((now() - (119 - it) * step).toDouble(), base + height * sin(it / speed) * sin(it / 2.3))
        }
        return Chart(wave(14.0, 9.0, 9.0), wave(63.0, 3.0, 20.0), wave(91.0, 0.4, 40.0))
    }

    override suspend fun history(before: Long?) = HistoryPage(
        listOf(
            HistoryEvent(5, "2026-01-01T11:42:00.000Z", "machine", "vm-102", "demo-database", "ok", "warning"),
            HistoryEvent(4, "2026-01-01T09:05:00.000Z", "action", "vm-101", "demo-web", "Demo phone", "reboot requested"),
            HistoryEvent(3, "2025-12-31T21:16:00.000Z", "site", "s1", "Demo shop", "critical", "ok"),
            HistoryEvent(2, "2025-12-31T21:10:00.000Z", "site", "s1", "Demo shop", "ok", "critical"),
            HistoryEvent(1, "2025-12-31T18:00:00.000Z", "alert", "a", "Disk at 91%", null, "warning"),
        ),
        nextBefore = null,
    )

    override suspend fun act(machineId: String, action: String) = Unit

    override suspend fun acknowledge(alertId: String) = Unit

    override suspend fun mute(key: String, minutes: Int) = Unit

    override suspend fun monitors() = monitors.toList()

    override suspend fun saveMonitor(id: String?, input: MonitorInput) {
        val next = MonitorInfo(
            id ?: "new-${monitors.size}",
            input.name,
            input.type,
            input.target,
            input.port,
            input.intervalSeconds,
            active = true,
            editable = true,
        )
        monitors.removeAll { it.id == id }
        monitors += next
    }

    override suspend fun changeMonitor(monitor: MonitorInfo, what: String) {
        monitors.remove(monitor)
        if (what != "delete") monitors += monitor.copy(active = what == "resume")
    }

    override suspend fun update(): Update? = null
}
