package app.financehelper;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.service.notification.StatusBarNotification;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What your server says is worth knowing (js/phonealerts.js), each shown once. A bill has "Paid"
 * and "Tomorrow" (show it again tomorrow morning; your plan stays as it is). In quiet hours nothing
 * is shown: it comes in the morning.
 */
final class Alerts {
  private Alerts() {}
  static final String TAG = "alert:";
  private static final int ID = 4406;

  static void show(Context ctx, JSONArray list, long now, boolean quiet) {
    NotificationManager nm = ctx.getSystemService(NotificationManager.class);
    if (nm == null || list == null) return;
    Store s = new Store(ctx);
    java.util.Set<String> current = new java.util.HashSet<>();
    for (int i = 0; i < list.length(); i++) if (list.optJSONObject(i) != null) current.add(TAG + list.optJSONObject(i).optString("id"));
    // Settled meanwhile (paid in the app, on the computer): its notification goes by itself.
    for (StatusBarNotification n : nm.getActiveNotifications()) if (n.getTag() != null && n.getTag().startsWith(TAG) && !current.contains(n.getTag())) nm.cancel(n.getTag(), n.getId());
    if (quiet) return; // not marked as shown, so it isn't lost
    nm.createNotificationChannel(new NotificationChannel("alerts", "Money alerts", NotificationManager.IMPORTANCE_DEFAULT));
    for (int i = 0; i < list.length(); i++) {
      try {
        JSONObject a = list.optJSONObject(i);
        String id = a == null ? "" : a.optString("id");
        if (id.isEmpty()) continue;
        JSONObject bill = a.optJSONObject("bill");
        String key = bill == null ? "" : bill.optString("rule") + ":" + bill.optString("date");
        long until = key.isEmpty() ? 0 : s.snoozed(key);
        if (until > now) continue;
        if (until == 0 && s.hasSeen(id)) continue;
        if (until > 0) s.snooze(key, 0);
        nm.notify(TAG + id, ID, build(ctx, a, id, bill));
        s.addSeen(id);
      } catch (Throwable ignored) {
        // The others still come.
      }
    }
  }

  private static Notification build(Context ctx, JSONObject a, String id, JSONObject bill) {
    Notification.Builder b = new Notification.Builder(ctx, "alerts")
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(a.optString("title"))
      .setContentText(a.optString("body"))
      .setStyle(new Notification.BigTextStyle().bigText(a.optString("body")))
      .setContentIntent(Saved.open(ctx, a.optString("open", "home")))
      .setAutoCancel(true);
    if (bill != null) {
      b.addAction(new Notification.Action.Builder(null, a.optString("pay", "Paid"), tap(ctx, AskReceiver.PAID, id, bill)).build());
      b.addAction(new Notification.Action.Builder(null, "Tomorrow", tap(ctx, AskReceiver.TOMORROW, id, bill)).build());
    }
    return b.build();
  }

  private static PendingIntent tap(Context ctx, String action, String id, JSONObject bill) {
    Intent i = new Intent(ctx, AskReceiver.class).setAction(action).putExtra("alert", id).putExtra("rule", bill.optString("rule")).putExtra("date", bill.optString("date"));
    return PendingIntent.getBroadcast(ctx, (action + id).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  static void clear(Context ctx, String id) {
    NotificationManager nm = ctx.getSystemService(NotificationManager.class);
    if (nm != null) nm.cancel(TAG + id, ID);
  }
}
