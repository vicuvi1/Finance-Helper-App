package app.financehelper;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import org.json.JSONObject;

/**
 * Reads notifications (only after you allow it in Android's settings) and sends the ones from the
 * bank apps you picked to your server, which records the payment. Other apps' notifications are
 * looked at here only to offer them in the list ("looks like a payment"); nothing else leaves the phone.
 */
public class BankListener extends NotificationListenerService {
  /** Android started the reader (after a restart, an update, or a break): payments shown meanwhile are caught too. */
  @Override
  public void onListenerConnected() {
    try {
      Store s = new Store(this);
      boolean first = !s.caughtUp();
      StatusBarNotification[] shown = getActiveNotifications();
      for (int i = 0; shown != null && i < shown.length; i++) {
        // The first time only: what an older version already handled is not asked again.
        if (first && s.appOn(shown[i].getPackageName())) { String t = textOf(shown[i]); if (t != null) s.firstTime(shown[i].getPackageName(), t, shown[i].getPostTime()); }
        else onNotificationPosted(shown[i]);
      }
      s.setCaughtUp();
    } catch (Throwable ignored) {
      // New ones still come.
    }
  }

  /** Android stopped the reader: ask for it back. */
  @Override
  public void onListenerDisconnected() { wake(this); }

  static void wake(Context ctx) {
    try { requestRebind(new ComponentName(ctx, BankListener.class)); } catch (Throwable ignored) { /* not allowed yet */ }
  }

  /** The notification's own words ("title. text"), or null when there are none to read. */
  static String textOf(StatusBarNotification sbn) {
    Notification n = sbn.getNotification();
    if (n == null || n.extras == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return null;
    Bundle x = n.extras;
    CharSequence title = x.getCharSequence(Notification.EXTRA_TITLE);
    CharSequence body = x.getCharSequence(Notification.EXTRA_BIG_TEXT);
    if (body == null || body.length() == 0) body = x.getCharSequence(Notification.EXTRA_TEXT);
    if (body == null || body.length() == 0) {
      // A list of lines: the newest one.
      CharSequence[] lines = x.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
      if (lines != null && lines.length > 0) body = lines[lines.length - 1];
    }
    return ((title != null ? title + ". " : "") + (body != null ? body : "")).trim();
  }

  @Override
  public void onNotificationPosted(StatusBarNotification sbn) {
    try {
      String pkg = sbn.getPackageName();
      if (pkg == null || pkg.equals(getPackageName())) return;
      String text = textOf(sbn);
      if (text == null || !Payments.looksLikePayment(text)) return;
      long now = System.currentTimeMillis();
      // When it came: a payment caught late still gets its own time. An odd time (ahead, days old) is now.
      long at = sbn.getPostTime();
      if (at > now || at < now - 3L * 24 * 3600 * 1000) at = now;
      Store s = new Store(this);
      if (!s.firstTime(pkg, text, at)) return; // the same notification shown again
      boolean on;
      boolean isNew;
      String name;
      synchronized (Store.LOCK) {
        JSONObject apps = s.apps();
        JSONObject a = apps.optJSONObject(pkg);
        isNew = a == null;
        if (a == null) a = new JSONObject();
        name = label(pkg);
        a.put("label", name);
        a.put("example", text.length() > 120 ? text.substring(0, 120) + "…" : text);
        a.put("seen", now);
        on = a.optBoolean("on");
        // Not answered for this app yet: the payment waits on the phone, so the first one isn't lost.
        if (!on && !a.optBoolean("no")) BankApps.hold(a, text, at);
        apps.put(pkg, a);
        s.saveApps(apps);
      }
      if (on) Ask.take(this, pkg, text, at);
      else if (isNew) ask(pkg, name, text);
    } catch (Exception ignored) {
      // Never crash the listener: Android would stop it.
    }
  }

  private String label(String pkg) {
    try {
      PackageManager pm = getPackageManager();
      return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
    } catch (Exception e) {
      return pkg;
    }
  }

  /** "Payment seen from maib: record them?" with Yes / No (once per app). */
  private PendingIntent answer(String pkg, String action) {
    Intent i = new Intent(this, AskReceiver.class).setAction(action).putExtra("pkg", pkg);
    return PendingIntent.getBroadcast(this, (action + pkg).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  private void ask(String pkg, String name, String text) {
    NotificationManager nm = getSystemService(NotificationManager.class);
    if (nm == null) return;
    nm.createNotificationChannel(new NotificationChannel("fh", "Finance Helper", NotificationManager.IMPORTANCE_DEFAULT));
    Intent open = new Intent(this, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("fh://open/phone-pay"));
    PendingIntent pi = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    String body = "“" + (text.length() > 120 ? text.substring(0, 120) + "…" : text) + "”\nRecord payments from " + name + "? This one is kept on the phone until you answer.";
    Notification.Builder note = new Notification.Builder(this, "fh")
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle("Payment seen from " + name)
      .setContentText("Record payments from " + name + "?")
      .setStyle(new Notification.BigTextStyle().bigText(body))
      .addAction(new Notification.Action.Builder(null, "Yes, record them", answer(pkg, AskReceiver.APP_YES)).build())
      .addAction(new Notification.Action.Builder(null, "No", answer(pkg, AskReceiver.APP_NO)).build())
      .setContentIntent(pi)
      .setAutoCancel(true);
    if (Quiet.now(new Store(this))) Quiet.mute(note, pkg);
    nm.notify(pkg.hashCode(), note.build());
  }
}
