package app.financehelper;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** Sends a bank message to your server's private capture link (api/capture.mjs), which records it. */
final class Capture {
  private Capture() {}

  /** What you see when the server no longer knows this phone's link (after "New link" in the app). */
  static final String LINK_CHANGED = "Not sent: the link changed. Open Finance Helper and set up the phone again. Kept on the phone until then.";

  /**
   * POSTs text; returns the server's JSON, null when it couldn't be reached, or {gone: true} when the
   * server refuses this link (an old link after "New link"). Run off the main thread.
   */
  static JSONObject post(String url, String body, String type) {
    HttpURLConnection c = null;
    try {
      c = (HttpURLConnection) new URL(url).openConnection();
      c.setConnectTimeout(15000);
      c.setReadTimeout(20000);
      c.setRequestMethod("POST");
      c.setDoOutput(true);
      c.setRequestProperty("Content-Type", type);
      try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
      int code = c.getResponseCode();
      if (code != 200) return code == 404 || code == 401 || code == 403 || code == 410 ? new JSONObject().put("gone", true) : null;
      try (InputStream in = c.getInputStream()) {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        return new JSONObject(b.toString("UTF-8"));
      }
    } catch (Exception e) {
      return null;
    } finally {
      if (c != null) c.disconnect();
    }
  }

  private static boolean sending = false;
  /** Items being sent right now by the screen that made them (so the queue doesn't send them too). */
  private static final java.util.Set<String> IN_FLIGHT = new java.util.HashSet<>();

  /** Adds one item to the stored queue. It leaves the queue only when the server has answered for it. */
  private static void enqueue(Context ctx, String item) {
    synchronized (Store.LOCK) {
      Store s = new Store(ctx);
      JSONArray q = s.queue();
      q.put(item);
      while (q.length() > 300) q.remove(0);
      s.saveQueue(q);
    }
  }

  /** Takes the first copy of an item out of the stored queue (it was handled). */
  private static void dequeue(Context ctx, String item) {
    synchronized (Store.LOCK) {
      Store s = new Store(ctx);
      JSONArray q = s.queue();
      JSONArray rest = new JSONArray();
      boolean taken = false;
      for (int i = 0; i < q.length(); i++) {
        String t = q.optString(i);
        if (!taken && t.equals(item)) { taken = true; continue; }
        rest.put(t);
      }
      s.saveQueue(rest);
    }
  }

  /** Keeps a bank message on the phone with the time it came: it is recorded on the day you paid. */
  static void keepMessage(Context ctx, String text, long at) {
    try { enqueue(ctx, new JSONObject().put("text", text).put("at", at).toString()); } catch (Exception e) { enqueue(ctx, text); }
  }

  /** Sends everything waiting. What can't be sent now goes by itself once there's internet (SendJob). */
  static void send(Context ctx) { if (!drain(ctx)) SendJob.plan(ctx); }

  /**
   * Works through the stored queue, also through what arrives while it is sending. Returns false when
   * something still waits for internet. Stops after 3 misses in a row (offline), and when the server
   * no longer knows this phone's link (everything waits for the new link).
   */
  static boolean drain(Context ctx) {
    synchronized (Store.LOCK) {
      if (new Store(ctx).capture().isEmpty()) return true; // no link yet: sent when there is one
      if (sending) return true; // the one already sending takes the new items too
      sending = true;
    }
    java.util.Set<String> tried = new java.util.HashSet<>();
    boolean mine = true;
    int misses = 0;
    boolean missed = false;
    try {
      while (true) {
        String t = null;
        String url;
        synchronized (Store.LOCK) {
          Store s = new Store(ctx);
          url = s.capture();
          JSONArray q = s.queue();
          for (int i = 0; i < q.length() && t == null; i++) {
            String x = q.optString(i);
            if (!tried.contains(x) && !IN_FLIGHT.contains(x)) t = x;
          }
          if (t == null || misses >= 3) { sending = false; mine = false; return !missed; }
          tried.add(t);
        }
        // Old versions kept bank messages as plain text.
        JSONObject r = post(url, t, t.startsWith("{") ? "application/json" : "text/plain; charset=utf-8");
        if (r == null) { misses++; missed = true; continue; } // it stays in the queue
        misses = 0;
        if (gone(ctx, r)) return true;
        dequeue(ctx, t);
        answered(ctx, t, r);
      }
    } finally {
      if (mine) synchronized (Store.LOCK) { sending = false; }
    }
  }

  /** The server's answer: the widget's line, or the reason it was not saved (kept to show you). */
  private static void answered(Context ctx, String item, JSONObject r) {
    if (r.optBoolean("saved")) Widget.fromLine(ctx, r.optString("text"));
    try {
      JSONObject o = item.startsWith("{") ? new JSONObject(item) : new JSONObject().put("text", item);
      String op = o.optString("op");
      JSONObject said = r.optJSONObject("said");
      if (r.optBoolean("saved")) {
        // You see each payment that was recorded, with Undo and Change.
        if (said != null) Saved.show(ctx, said, o.optBoolean("confirm") || !op.isEmpty(), o.optLong("at", System.currentTimeMillis()));
        return;
      }
      // Undo, Change or Paid: what came of it.
      if (!op.isEmpty()) { Saved.tell(ctx, o.optString("id", o.optString("rule") + o.optString("date")), r.optString("text"), !r.optBoolean("undone")); return; }
      if (o.has("text")) new Store(ctx).addSkipped(o.optString("text"), o.optLong("at", System.currentTimeMillis()), r.optString("text"));
    } catch (Exception ignored) { /* only a note */ }
  }

  /** Keeps something you just saved on the phone's storage. Then sendKept() sends it. */
  static void keep(Context ctx, String json) {
    synchronized (Store.LOCK) { IN_FLIGHT.add(json); }
    enqueue(ctx, json);
  }

  /** Sends what keep() kept. Returns the server's line, or null when it waits for internet. */
  static String sendKept(Context ctx, String json) {
    JSONObject r = null;
    boolean gone = false;
    try {
      String url = new Store(ctx).capture();
      r = url.isEmpty() ? null : post(url, json, "application/json");
      gone = gone(ctx, r);
      if (r != null && !gone) { dequeue(ctx, json); answered(ctx, json, r); }
    } finally {
      synchronized (Store.LOCK) { IN_FLIGHT.remove(json); }
    }
    if (gone) return LINK_CHANGED;
    if (r == null) { SendJob.plan(ctx); return null; }
    return r.optString("text", "Saved");
  }

  /**
   * A tap on Undo, Change or Paid: kept first, then sent, now or as soon as there's internet. Off the
   * main thread. Returns the server's line, or null when it waits.
   */
  static String act(Context ctx, JSONObject body) {
    String json = body.toString();
    keep(ctx, json);
    return sendKept(ctx, json);
  }

  /** What a payment would be saved as (nothing saved): the server's preview, or null offline. */
  static JSONObject preview(Context ctx, String text, long at) {
    String url = new Store(ctx).capture();
    if (url.isEmpty()) return null;
    try {
      String body = new JSONObject().put("text", text).put("at", at).toString();
      JSONObject r = post(url + (url.contains("?") ? "&" : "?") + "q=preview", body, "application/json");
      return gone(ctx, r) ? null : r; // no preview: the payment is still asked about and kept
    } catch (Exception e) {
      return null;
    }
  }

  /** The phone notifications your server has for you (bills due, budgets, money low). */
  static JSONArray alerts(Context ctx) {
    String url = new Store(ctx).capture();
    if (url.isEmpty()) return null;
    JSONObject r = post(url + (url.contains("?") ? "&" : "?") + "q=alerts", "{}", "application/json");
    return r == null ? null : r.optJSONArray("alerts");
  }

  /** Did the server refuse this link? Then tell you once a day to set up the phone again. */
  private static boolean gone(Context ctx, JSONObject r) {
    if (r == null || !r.optBoolean("gone")) return false;
    try {
      Store s = new Store(ctx);
      long now = System.currentTimeMillis();
      if (now - s.linkGoneAt() < 20 * 3600 * 1000L) return true;
      s.setLinkGoneAt(now);
      NotificationManager nm = ctx.getSystemService(NotificationManager.class);
      if (nm == null) return true;
      nm.createNotificationChannel(new NotificationChannel("fh", "Finance Helper", NotificationManager.IMPORTANCE_DEFAULT));
      Intent open = new Intent(ctx, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("fh://open/phone-pay"));
      PendingIntent pi = PendingIntent.getActivity(ctx, 2, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
      nm.notify(4403, new Notification.Builder(ctx, "fh")
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentTitle("Payments are not being recorded")
        .setContentText("The link changed. Tap to set up this phone again; payments wait on the phone until then.")
        .setStyle(new Notification.BigTextStyle().bigText("The link changed. Tap to set up this phone again; payments wait on the phone until then."))
        .setContentIntent(pi)
        .setAutoCancel(true)
        .build());
    } catch (Exception ignored) {
      // The payment is kept either way.
    }
    return true;
  }

  /** What the number pad offers, fetched and kept for next time (true when it came). */
  static boolean refreshPad(Context ctx) {
    String url = new Store(ctx).capture();
    if (url.isEmpty()) return false;
    JSONObject r = post(url + (url.contains("?") ? "&" : "?") + "q=pad", "{}", "application/json");
    JSONObject pad = r == null ? null : r.optJSONObject("pad");
    if (pad == null) return false;
    new Store(ctx).setPad(pad);
    return true;
  }

  /** Today's Safe to spend line from the server (for the widget), then "🎯 Next: …" when there is one. */
  static String safeLine(Context ctx) {
    String url = new Store(ctx).capture();
    if (url.isEmpty()) return null;
    JSONObject r = post(url + (url.contains("?") ? "&" : "?") + "q=safe", "{}", "application/json");
    if (r == null) return null;
    String line = r.optString("line", "");
    String heading = r.optString("heading", "");
    if (r.has("heading")) new Store(ctx).setWidgetHeading(heading); // "" clears an old one
    if (line.isEmpty() && heading.isEmpty()) return null;
    return heading.isEmpty() ? line : line + "\n" + heading;
  }
}
