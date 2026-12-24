package app.financehelper;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import org.json.JSONObject;

/**
 * "✅ 120 MDL · Linella" / "Food · 295 MDL left today" after a payment is recorded, with Undo and
 * Change. The words come from your server (js/phonesaid.js). A budget this payment took to 80% or
 * over is said right here.
 */
final class Saved {
  private Saved() {}
  static final String CHANNEL = "saved";
  static final String TAG = "saved:";
  private static final int ID = 4405;
  private static final long HOUR = 3600 * 1000L;

  /** `confirmed`: you just tapped Save yourself, so no sound (unless a budget needs a word). */
  static void show(Context ctx, JSONObject said, boolean confirmed, long paidAt) {
    try {
      NotificationManager nm = ctx.getSystemService(NotificationManager.class);
      String id = said.optString("id");
      if (nm == null || id.isEmpty()) return;
      Store s = new Store(ctx);
      JSONObject warn = said.optJSONObject("warn");
      String over = warn == null ? "" : "⚠️ " + warn.optString("text");
      if (warn != null) s.addSeen(warn.optString("id")); // the hourly check doesn't say it again
      String big = said.optString("big", said.optString("body"));
      boolean old = !confirmed && System.currentTimeMillis() - paidAt > 15 * 60000L; // waited for internet: no late ping
      Notification.Builder b = base(ctx, nm)
        .setContentTitle(said.optString("title"))
        .setContentText(over.isEmpty() ? said.optString("body") : over)
        .setStyle(new Notification.BigTextStyle().bigText(over.isEmpty() ? big : over + "\n" + big))
        .setContentIntent(open(ctx, warn == null ? "log" : "budgets"))
        .setTimeoutAfter(confirmed && warn == null ? HOUR : 12 * HOUR);
      if (said.optBoolean("undo")) b.addAction(new Notification.Action.Builder(null, "Undo", undo(ctx, id)).build());
      if (said.optBoolean("change")) b.addAction(new Notification.Action.Builder(null, "Change", change(ctx, said)).build());
      if (Quiet.now(s) || old || (confirmed && warn == null)) Quiet.mute(b, id);
      nm.notify(TAG + id, ID, b.build());
    } catch (Throwable ignored) {
      // The record is saved either way.
    }
  }

  /** One short line in its place ("↩️ Removed…"), gone by itself after a minute. */
  static void tell(Context ctx, String id, String text, boolean stay) {
    try {
      NotificationManager nm = ctx.getSystemService(NotificationManager.class);
      if (nm == null || text == null || text.isEmpty()) return;
      Notification.Builder b = base(ctx, nm).setContentTitle(text).setContentIntent(open(ctx, "log")).setTimeoutAfter(stay ? 12 * HOUR : 60000L);
      if (stay) b.setStyle(new Notification.BigTextStyle().setBigContentTitle(text).bigText("Tap to open the app."));
      Quiet.mute(b, id);
      nm.notify(TAG + id, ID, b.build());
    } catch (Throwable ignored) {
      // Only words.
    }
  }

  static void clear(Context ctx, String id) {
    NotificationManager nm = ctx.getSystemService(NotificationManager.class);
    if (nm != null) nm.cancel(TAG + id, ID);
  }

  private static Notification.Builder base(Context ctx, NotificationManager nm) {
    nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Payments saved", NotificationManager.IMPORTANCE_DEFAULT));
    return new Notification.Builder(ctx, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_save).setAutoCancel(true).setOnlyAlertOnce(true);
  }

  /** Opens a screen of the app ("log", "plan", "budgets"…). */
  static PendingIntent open(Context ctx, String where) {
    String to = where == null ? "" : where.replaceAll("[^a-z-]", "");
    Intent i = new Intent(ctx, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("fh://open/" + (to.isEmpty() ? "home" : to)));
    return PendingIntent.getActivity(ctx, 30, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  private static PendingIntent undo(Context ctx, String id) {
    Intent i = new Intent(ctx, AskReceiver.class).setAction(AskReceiver.UNDO).putExtra("record", id);
    return PendingIntent.getBroadcast(ctx, ("undo" + id).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  private static PendingIntent change(Context ctx, JSONObject said) {
    Intent i = new Intent(ctx, ConfirmActivity.class).putExtra("said", said.toString()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    return PendingIntent.getActivity(ctx, ("changed" + said.optString("id")).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }
}
