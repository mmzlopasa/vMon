package dev.scyde.vmon.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.text.format.DateUtils
import android.widget.RemoteViews
import androidx.core.content.edit
import dev.scyde.vmon.MainActivity
import dev.scyde.vmon.R
import dev.scyde.vmon.model.Status
import dev.scyde.vmon.model.VmonState
import dev.scyde.vmon.ui.overallTitle

/**
 * The overall status on the home screen, and when it was checked. No names, as
 * the home screen is visible without a fingerprint.
 */
class StatusWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) =
        manager.updateAppWidget(ids, views(context, System.currentTimeMillis()))

    companion object {
        private const val STATUS = "status"
        private const val CHECKED = "checked"

        /** The check runs every 15 minutes. After three misses the status is only history. */
        private const val TOO_OLD_MS = 45 * 60_000L

        fun remember(context: Context, state: VmonState, at: Long) {
            notes(context).edit {
                putString(STATUS, state.overall.name)
                putLong(CHECKED, at)
            }
            refresh(context)
        }

        fun forget(context: Context) {
            notes(context).edit { clear() }
            refresh(context)
        }

        fun refresh(context: Context) {
            AppWidgetManager.getInstance(context)
                ?.updateAppWidget(
                    ComponentName(context, StatusWidget::class.java),
                    views(context, System.currentTimeMillis()),
                )
        }

        private fun notes(context: Context) = context.getSharedPreferences("widget", Context.MODE_PRIVATE)

        fun views(context: Context, now: Long): RemoteViews {
            val checked = notes(context).getLong(CHECKED, 0)
            val old = now - checked > TOO_OLD_MS
            val status = Status.entries.find { it.name == notes(context).getString(STATUS, null) }
                ?.takeUnless { old } ?: Status.UNKNOWN
            val time = DateUtils.formatDateTime(
                context,
                checked,
                DateUtils.FORMAT_SHOW_TIME or if (old) DateUtils.FORMAT_SHOW_DATE else 0,
            )
            val color = when (status) {
                Status.OK -> R.color.status_ok
                Status.WARNING -> R.color.status_warning
                Status.CRITICAL -> R.color.status_critical
                Status.UNKNOWN, Status.OFF -> R.color.status_unknown
            }
            return RemoteViews(context.packageName, R.layout.widget_status).apply {
                setTextViewText(R.id.title, context.getString(overallTitle(status)))
                setTextViewText(
                    R.id.detail,
                    when {
                        checked == 0L -> context.getString(R.string.widget_never)
                        old -> context.getString(R.string.widget_old, time)
                        else -> context.getString(R.string.widget_checked, time)
                    },
                )
                setInt(R.id.dot, "setColorFilter", context.getColor(color))
                setOnClickPendingIntent(
                    R.id.widget,
                    PendingIntent.getActivity(
                        context,
                        1,
                        Intent(context, MainActivity::class.java),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                    ),
                )
            }
        }
    }
}
