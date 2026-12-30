package local.hvostik.trial;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

public final class NextWidget extends AppWidgetProvider {
    static final String OPEN = "local.hvostik.trial.OPEN_NEXT";
    private static final String EXPIRE = "local.hvostik.trial.HIDE";
    private static final DateTimeFormatter CLOCK =
        DateTimeFormatter.ofPattern("HH:mm", Locale.forLanguageTag("ru"));

    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NextWidget.class));
        render(context, manager, ids);
    }

    private static PendingIntent expire(Context context) {
        return PendingIntent.getBroadcast(context, 1, new Intent(context, NextWidget.class).setAction(EXPIRE),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static void render(Context context, AppWidgetManager manager, int[] ids) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(expire(context));
        if (ids.length == 0) return;
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.next_task);
        Intent open = new Intent(context, MainActivity.class).setAction(OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        view.setOnClickPendingIntent(R.id.card, PendingIntent.getActivity(context, 0, open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        view.setTextViewText(R.id.title, context.getString(R.string.neutral));
        view.setTextViewText(R.id.when, "");
        view.setViewVisibility(R.id.when, View.GONE);
        if (alarms != null && Trial.visible(ZonedDateTime.now())) {
            // Inexact refresh is only a demonstration. The launcher can keep a previous
            // rendering while the OS delays this alarm. Never populate with real data.
            alarms.setAndAllowWhileIdle(AlarmManager.RTC, Trial.expiry().toInstant().toEpochMilli(), expire(context));
            view.setTextViewText(R.id.title, "Тоша · " + Trial.title());
            view.setTextViewText(R.id.when, Trial.due() + "\nОбновлено " + CLOCK.format(Trial.checked));
            view.setViewVisibility(R.id.when, View.VISIBLE);
        }
        manager.updateAppWidget(ids, view);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    @Override public void onDisabled(Context context) {
        Trial.clear();
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(expire(context));
    }

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (EXPIRE.equals(action) || Intent.ACTION_DATE_CHANGED.equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            Trial.clear();
            refresh(context);
            return;
        }
        super.onReceive(context, intent);
    }
}
