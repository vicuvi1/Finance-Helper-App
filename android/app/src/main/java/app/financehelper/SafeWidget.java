package app.financehelper;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

/** Home-screen widget: Safe to spend today, where you're heading ("🎯 Next: …"), and ＋ to add an expense. */
public class SafeWidget extends AppWidgetProvider {
  @Override
  public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
    try { draw(ctx, m, ids); } catch (Throwable ignored) { /* drawn next time */ }
    PendingResult done = goAsync();
    new Thread(() -> {
      try {
        String line = Capture.safeLine(ctx);
        if (line != null) Widget.fromLine(ctx, line);
        Capture.send(ctx); // anything waiting from when the phone was offline
      } catch (Throwable ignored) {
        // Next update.
      } finally {
        done.finish();
      }
    }).start();
  }

  static void refresh(Context ctx) {
    AppWidgetManager m = AppWidgetManager.getInstance(ctx);
    if (m == null) return; // a phone without home-screen widgets
    draw(ctx, m, m.getAppWidgetIds(new ComponentName(ctx, SafeWidget.class)));
  }

  private static void draw(Context ctx, AppWidgetManager m, int[] ids) {
    Store s = new Store(ctx);
    for (int id : ids) {
      RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget);
      String amount = s.widgetAmount();
      v.setTextViewText(R.id.w_amount, amount.isEmpty() ? "Open the app once" : amount);
      String heading = s.widgetHeading();
      v.setTextViewText(R.id.w_heading, heading);
      v.setViewVisibility(R.id.w_heading, heading.isEmpty() ? View.GONE : View.VISIBLE);
      v.setTextViewText(R.id.w_note, s.widgetNote());
      v.setOnClickPendingIntent(R.id.w_root, open(ctx, "home", 10));
      // The number pad, without opening the app (it opens the app itself when this phone isn't linked yet).
      Intent add = new Intent(ctx, QuickAddActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      v.setOnClickPendingIntent(R.id.w_add, PendingIntent.getActivity(ctx, 11, add, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
      m.updateAppWidget(id, v);
    }
  }

  private static PendingIntent open(Context ctx, String where, int code) {
    Intent i = new Intent(ctx, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("fh://open/" + where));
    return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }
}
