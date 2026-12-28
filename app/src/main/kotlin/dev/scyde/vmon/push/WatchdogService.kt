package dev.scyde.vmon.push

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import dev.scyde.vmon.R
import dev.scyde.vmon.data.FileStore
import dev.scyde.vmon.data.Gateway
import dev.scyde.vmon.data.GatewayError
import dev.scyde.vmon.data.KeystoreDeviceKey
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.widget.StatusWidget
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * A gateway that is down cannot say so. Every quarter of an hour the phone asks
 * whether it is still there, and speaks up after two misses in a row.
 */
class WatchdogService : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onStartJob(params: JobParameters): Boolean {
        scope.launch {
            try {
                check()
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean = true

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private suspend fun check() {
        val paired = FileStore(this).paired ?: return
        val notes = getSharedPreferences("watchdog", Context.MODE_PRIVATE)
        val gateway = Gateway(KeystoreDeviceKey())
        val reached = try {
            val token = gateway.signIn(paired)
            updateWidget(gateway.ask(paired, token, "/api/v1/state"))
            true
        } catch (_: GatewayError.DeviceRefused) {
            true
        } catch (_: IOException) {
            false
        }
        if (!reached) StatusWidget.refresh(this)
        val misses = if (reached) 0 else notes.getInt(MISSES, 0) + 1
        notes.edit().putInt(MISSES, misses).apply()
        val notifications = Notifications(this)
        when {
            reached -> notifications.clear(KEY)
            misses == MISSES_BEFORE_ALARM -> notifications.show(
                PushMessage(
                    key = KEY,
                    level = "critical",
                    title = getString(R.string.gateway_silent),
                    body = getString(R.string.gateway_silent_detail),
                    since = Instant.now().toString(),
                ),
            )
        }
    }

    private fun updateWidget(text: String) = try {
        StatusWidget.remember(this, VmonState.parse(text), System.currentTimeMillis())
    } catch (_: IllegalArgumentException) {
        // A newer gateway than this app. It still answers, which is what counts here.
        StatusWidget.refresh(this)
    }

    companion object {
        private const val JOB = 1
        private const val KEY = "gateway"
        private const val MISSES = "misses"
        private const val MISSES_BEFORE_ALARM = 2
        private const val PERIOD_MS = 15 * 60_000L

        fun schedule(context: Context) {
            val scheduler = context.getSystemService(JobScheduler::class.java)
            // Scheduling again would start the wait from the beginning.
            if (scheduler.getPendingJob(JOB) != null) return
            scheduler.schedule(
                JobInfo.Builder(JOB, ComponentName(context, WatchdogService::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(PERIOD_MS)
                    .setPersisted(true)
                    .build(),
            )
        }

        fun cancel(context: Context) = context.getSystemService(JobScheduler::class.java).cancel(JOB)
    }
}
