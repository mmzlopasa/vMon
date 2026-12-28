package dev.scyde.vmon.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import dev.scyde.vmon.MainActivity
import dev.scyde.vmon.R

class Notifications(private val context: Context) {
    private val manager = NotificationManagerCompat.from(context)

    val allowed: Boolean get() = manager.areNotificationsEnabled()

    fun createChannels() {
        val channels = listOf(
            Triple(CRITICAL, R.string.channel_critical, NotificationManager.IMPORTANCE_HIGH),
            Triple(WARNING, R.string.channel_warning, NotificationManager.IMPORTANCE_DEFAULT),
            Triple(RESOLVED, R.string.channel_resolved, NotificationManager.IMPORTANCE_DEFAULT),
        )
        manager.createNotificationChannels(
            channels.map { (id, name, importance) ->
                NotificationChannel(id, context.getString(name), importance).apply {
                    enableVibration(id == CRITICAL)
                }
            },
        )
    }

    /** A message with the same key replaces the one on the screen. */
    fun show(message: PushMessage) {
        if (message.level == "cancel") {
            manager.cancel(message.key, ID)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val open = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val channel = when (message.level) {
            "critical" -> CRITICAL
            "resolved" -> RESOLVED
            else -> WARNING
        }
        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_servers)
            .setContentTitle(message.title)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setSilent(message.silent)
            // The lock screen says that something happened, not what.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
        if (message.body.isNotEmpty()) {
            builder.setContentText(message.body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(message.body))
        }
        message.sinceMillis?.let { builder.setWhen(it).setShowWhen(true) }
        manager.notify(message.key, ID, builder.build())
    }

    fun clear(key: String) = manager.cancel(key, ID)

    fun clearAll() = manager.cancelAll()

    private companion object {
        const val ID = 1
        const val CRITICAL = "critical"
        const val WARNING = "warning"
        const val RESOLVED = "resolved"
    }
}
