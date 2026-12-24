package app.financehelper;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

/**
 * "💳 120 MDL · Linella" with the two likeliest categories as buttons (one tap saves it there) and
 * More… (every category, the card, the amount, Ignore). A move or money without a choice of category:
 * Save / Change / Ignore. Handled by AskReceiver and ConfirmActivity.
 */
final class Ask {
  private Ask() {}
  static final String CHANNEL = "ask";

  static int notifId(String id) { return ("ask" + id).hashCode(); }

  /** A payment from a bank app you ticked: asked about first, or saved by itself. Kept on the phone before anything else. */
  static void take(Context ctx, String pkg, String text, long at) {
    if (!new Store(ctx).askFirst()) {
      Capture.keepMessage(ctx, text, at);
      bg(() -> Capture.send(ctx));
      return;
    }
    String id = Long.toString(at, 36) + Integer.toString(Math.abs(text.hashCode()), 36);
    if (!hold(ctx, id, pkg, text, at)) return;
    bg(() -> { if (!check(ctx, id)) SendJob.plan(ctx); });
  }

  static void bg(Runnable r) {
    new Thread(() -> { try { r.run(); } catch (Throwable ignored) { /* it is kept: tried again later */ } }).start();
  }

  /** Keeps the payment until you answer. False when it is already waiting. */
  private static boolean hold(Context ctx, String id, String pkg, String text, long at) {
    synchronized (Store.LOCK) {
      try {
        Store s = new Store(ctx);
        JSONObject pend = s.pending();
        if (pend.has(id)) return false;
        pend.put(id, new JSONObject().put("text", text).put("at", at).put("pkg", pkg == null ? "" : pkg).put("preview", JSONObject.NULL));
        while (pend.length() > 100) pend.remove(pend.keys().next());
        s.savePending(pend);
        return true;
      } catch (Exception e) {
        return false;
      }
    }
  }

  private static void change(Context ctx, String id, String key, Object value) {
    synchronized (Store.LOCK) {
      try {
        Store s = new Store(ctx);
        JSONObject pend = s.pending();
        JSONObject p = pend.optJSONObject(id);
        if (p == null) return; // answered meanwhile
        p.put(key, value);
        s.savePending(pend);
      } catch (Exception ignored) { /* the payment itself is kept */ }
    }
  }

  /**
   * Asks the server what this payment would be saved as, and shows the question. Not a payment after
   * all (an advert, a code): the question goes, the reason is kept. False when the server couldn't be reached.
   */
  static boolean check(Context ctx, String id) {
    JSONObject p = new Store(ctx).pending().optJSONObject(id);
    if (p == null) return true;
    String text = p.optString("text");
    long at = p.optLong("at");
    JSONObject pv = Capture.preview(ctx, text, at);
    if (new Store(ctx).pending().optJSONObject(id) == null) return true; // answered while asking
    if (pv == null) { show(ctx, id, false); return false; }
    if (!pv.optBoolean("payment", false)) {
      new Store(ctx).addSkipped(text, at, pv.optString("text"));
      done(ctx, id);
      return true;
    }
    // In one go: when both answers come at the same moment, one of the two questions always stays.
    synchronized (Store.LOCK) {
      change(ctx, id, "preview", pv);
      String same = twin(ctx, id);
      if (same != null) {
        // The wallet and the bank both told about one payment: one question, the one that knows the shop.
        JSONObject other = new Store(ctx).pending().optJSONObject(same);
        JSONObject opv = other == null ? null : other.optJSONObject("preview");
        boolean keepThis = opv != null && noShop(opv.optString("note")) && !noShop(pv.optString("note"));
        done(ctx, keepThis ? same : id);
        if (!keepThis) return true;
      }
    }
    show(ctx, id, false);
    return true;
  }

  private static boolean noShop(String note) { return note.isEmpty() || note.equals("Card payment") || note.equals("Money in"); }

  /** Another waiting question about the same payment: another app, the same amount within 3 minutes, no other shop. */
  private static String twin(Context ctx, String id) {
    synchronized (Store.LOCK) {
      JSONObject pend = new Store(ctx).pending();
      JSONObject p = pend.optJSONObject(id);
      JSONObject pv = p == null ? null : p.optJSONObject("preview");
      if (pv == null) return null;
      for (java.util.Iterator<String> it = pend.keys(); it.hasNext();) {
        String k = it.next();
        JSONObject o = pend.optJSONObject(k);
        JSONObject opv = o == null || k.equals(id) ? null : o.optJSONObject("preview");
        if (opv == null || o.optString("pkg").isEmpty() || o.optString("pkg").equals(p.optString("pkg"))) continue;
        if (Math.abs(o.optLong("at") - p.optLong("at")) > 180000) continue;
        if (opv.optLong("amount") != pv.optLong("amount") || !opv.optString("currency").equals(pv.optString("currency")) || !opv.optString("kind").equals(pv.optString("kind"))) continue;
        String a = opv.optString("note").toLowerCase(java.util.Locale.ROOT);
        String b = pv.optString("note").toLowerCase(java.util.Locale.ROOT);
        if (noShop(opv.optString("note")) || noShop(pv.optString("note")) || a.startsWith(b) || b.startsWith(a)) return k;
      }
      return null;
    }
  }

  /** Back online: the questions asked without the server's answer get the shop, the category and the card. */
  static boolean refresh(Context ctx) {
    if (new Store(ctx).capture().isEmpty()) return true;
    java.util.List<String> ids = new java.util.ArrayList<>();
    JSONObject pend = new Store(ctx).pending();
    for (java.util.Iterator<String> it = pend.keys(); it.hasNext();) {
      String k = it.next();
      JSONObject p = pend.optJSONObject(k);
      if (p != null && p.optJSONObject("preview") == null) ids.add(k);
    }
    for (String id : ids) if (!check(ctx, id)) return false;
    return true;
  }

  /** After a restart or an update of the app (Android drops its notifications): the questions come back, without a sound. */
  static void showAgain(Context ctx) {
    JSONObject pend = new Store(ctx).pending();
    for (java.util.Iterator<String> it = pend.keys(); it.hasNext();) {
      String k = it.next();
      JSONObject p = pend.optJSONObject(k);
      if (p != null && p.optLong("later") == 0) show(ctx, k, true);
    }
  }

  /** You swiped the question away: it waits in the app (To check). */
  static void later(Context ctx, String id) { change(ctx, id, "later", System.currentTimeMillis()); }

  /** Once a day, between 9 and 21: "3 payments wait for your answer", for the ones swiped away 3 hours ago or more. */
  static void remind(Context ctx, long now, int hour) {
    Store s = new Store(ctx);
    if (hour < 9 || hour >= 21 || now - s.lastReminder() < 20 * 3600 * 1000L) return;
    JSONObject pend = s.pending();
    int n = 0;
    for (java.util.Iterator<String> it = pend.keys(); it.hasNext();) {
      JSONObject p = pend.optJSONObject(it.next());
      if (p != null && p.optLong("later") > 0 && now - p.optLong("later") >= 3 * 3600 * 1000L) n++;
    }
    NotificationManager nm = ctx.getSystemService(NotificationManager.class);
    if (n == 0 || nm == null) return;
    s.setLastReminder(now);
    nm.createNotificationChannel(new NotificationChannel("fh", "Finance Helper", NotificationManager.IMPORTANCE_DEFAULT));
    Intent open = new Intent(ctx, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(android.net.Uri.parse("fh://open/tocheck"));
    nm.notify(REMINDER, new Notification.Builder(ctx, "fh")
      .setSmallIcon(android.R.drawable.ic_menu_save)
      .setContentTitle(n == 1 ? "1 payment waits for your answer" : n + " payments wait for your answer")
      .setContentText("They aren't in your records yet. Tap to save or ignore them.")
      .setContentIntent(PendingIntent.getActivity(ctx, 40, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT))
      .setAutoCancel(true)
      .build());
  }
  static final int REMINDER = 4404;

  /** Shows the question for a waiting payment. `quiet`: no sound (it was asked before). */
  static void show(Context ctx, String id, boolean quiet) {
    try {
      JSONObject p = new Store(ctx).pending().optJSONObject(id);
      if (p == null) return;
      String text = p.optString("text");
      long at = p.optLong("at");
      JSONObject preview = p.optJSONObject("preview");
      NotificationManager nm = ctx.getSystemService(NotificationManager.class);
      if (nm == null) return;
      nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Payments to save", NotificationManager.IMPORTANCE_HIGH));
      org.json.JSONArray cats = preview == null ? null : preview.optJSONArray("categories");
      boolean pick = cats != null && cats.length() >= 2;
      String title;
      String body;
      if (preview != null) {
        String amount = money(preview.optLong("amount"), preview.optString("currency", ""));
        title = "💳 " + (preview.optString("kind").equals("income") ? "+" : "") + amount + " · " + preview.optString("note");
        String card = preview.optString("accountName");
        body = pick ? (card.isEmpty() ? "" : card + " · ") + "tap a category to save it" : preview.optString("categoryName") + (card.isEmpty() ? "" : " · " + card) + " — save it?";
      } else {
        title = "💳 Payment seen";
        body = (text.length() > 90 ? text.substring(0, 90) + "…" : text) + " — save it when you're online?";
      }
      Notification.Builder b = new Notification.Builder(ctx, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_menu_save)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(new Notification.BigTextStyle().bigText(body))
        .setAutoCancel(false)
        .setOngoing(false)
        .setContentIntent(change(ctx, id))
        .setDeleteIntent(receiver(ctx, id, AskReceiver.LATER))
        .setWhen(at)
        .setShowWhen(true)
        .setOnlyAlertOnce(true);
      // Android shows three buttons at most.
      if (pick) {
        for (int i = 0; i < 2; i++) b.addAction(new Notification.Action.Builder(null, label(cats.optJSONObject(i)), save(ctx, id, cats.optJSONObject(i).optString("id"))).build());
        b.addAction(new Notification.Action.Builder(null, "More…", change(ctx, id)).build());
      } else {
        b.addAction(new Notification.Action.Builder(null, "Save", receiver(ctx, id, AskReceiver.SAVE)).build());
        if (preview != null) b.addAction(new Notification.Action.Builder(null, "Change", change(ctx, id)).build());
        b.addAction(new Notification.Action.Builder(null, "Ignore", receiver(ctx, id, AskReceiver.IGNORE)).build());
      }
      if (quiet || Quiet.now(new Store(ctx))) Quiet.mute(b, id);
      liveUpdate(b, preview == null ? "💳" : money(preview.optLong("amount"), ""));
      nm.notify(notifId(id), b.build());
    } catch (Exception ignored) {
      // Never crash the listener.
    }
  }

  /**
   * Android 16+ "live update": a chip in the status bar with the amount, and on Samsung (One UI 8)
   * the Now Bar on the lock screen — like Apple's Dynamic Island. It stays until you answer.
   * Called by name so the app still builds for and runs on older Androids (there it's a normal
   * pop-up notification with the same buttons).
   */
  static void liveUpdate(Notification.Builder b, String chip) {
    if (android.os.Build.VERSION.SDK_INT < 36) return;
    try {
      b.setOngoing(true);
      b.setColorized(false);
      Notification.Builder.class.getMethod("setRequestPromotedOngoing", boolean.class).invoke(b, true);
      Notification.Builder.class.getMethod("setShortCriticalText", String.class).invoke(b, chip.trim());
    } catch (Throwable ignored) {
      // Not on this phone: the pop-up notification is enough.
    }
  }

  static void done(Context ctx, String id) {
    synchronized (Store.LOCK) {
      Store s = new Store(ctx);
      JSONObject pend = s.pending();
      pend.remove(id);
      s.savePending(pend);
    }
    NotificationManager nm = ctx.getSystemService(NotificationManager.class);
    if (nm != null) nm.cancel(notifId(id));
  }

  private static PendingIntent receiver(Context ctx, String id, String action) {
    Intent i = new Intent(ctx, AskReceiver.class).setAction(action).putExtra("id", id);
    return PendingIntent.getBroadcast(ctx, (action + id).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  /** "🍔 Food", short enough for a button. */
  private static String label(JSONObject c) {
    String n = c.optString("name");
    if (n.length() > 14) n = n.substring(0, 13).trim() + "…";
    return (c.optString("emoji").isEmpty() ? "" : c.optString("emoji") + " ") + n;
  }

  private static PendingIntent save(Context ctx, String id, String category) {
    Intent i = new Intent(ctx, AskReceiver.class).setAction(AskReceiver.SAVE).putExtra("id", id).putExtra("category", category);
    return PendingIntent.getBroadcast(ctx, (AskReceiver.SAVE + id + "|" + category).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  private static PendingIntent change(Context ctx, String id) {
    Intent i = new Intent(ctx, ConfirmActivity.class).putExtra("id", id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    return PendingIntent.getActivity(ctx, ("change" + id).hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  /** 12050 → "120,50 MDL" (whole amounts without the ,00). */
  static String money(long bani, String cur) {
    long lei = bani / 100;
    long rest = Math.abs(bani % 100);
    String whole = String.format(java.util.Locale.ROOT, "%,d", lei).replace(',', ' ');
    return whole + (rest == 0 ? "" : "," + String.format(java.util.Locale.ROOT, "%02d", rest)) + (cur.isEmpty() ? "" : " " + cur);
  }
}
