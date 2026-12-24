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

  private static final Object QUEUE_LOCK = new Object();

  /** Appends one item to the offline queue atomically. */
  private static void enqueue(Context ctx, String item) {
    synchronized (QUEUE_LOCK) {
      Store s = new Store(ctx);
      JSONArray q = s.queue();
      q.put(item);
      trim(q);
      s.saveQueue(q);
    }
  }

  private static boolean sending = false;

  /** Takes the first copy of an item out of the stored queue (it was handled). */
  private static void dequeue(Context ctx, String item) {
    synchronized (QUEUE_LOCK) {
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

  /**
   * Sends one message (and any waiting ones). Every message stays in the stored queue until the
   * server has answered for it, so nothing is lost when the phone is offline or the app is closed
   * in the middle of sending.
   */
  static void send(Context ctx, String text) {
    String url;
    JSONArray batch;
    synchronized (QUEUE_LOCK) {
      Store s = new Store(ctx);
      url = s.capture();
      JSONArray q = s.queue();
      if (text != null) {
        // A bank message is kept with the time it came, so one that waits (offline overnight) is
        // still recorded on the day you paid, not the day it was sent.
        String item = text;
        if (!text.startsWith("{")) {
          try { item = new JSONObject().put("text", text).put("at", System.currentTimeMillis()).toString(); } catch (Exception e) { item = text; }
        }
        q.put(item);
      }
      trim(q);
      s.saveQueue(q);
      // No link yet, or another send is already working through the queue (it will take this one too).
      if (url.isEmpty() || sending) return;
      sending = true;
      batch = q;
    }
    try {
      for (int i = 0; i < batch.length(); i++) {
        String t = batch.optString(i);
        // Quick adds wait as JSON ({"quick": "120 lunch", "at": …}); bank messages as plain text.
        JSONObject r = post(url, t, t.startsWith("{") ? "application/json" : "text/plain; charset=utf-8");
        if (r == null) continue; // offline: it stays in the queue
        if (gone(ctx, r)) break; // the link changed: nothing was saved, everything waits for the new link
        dequeue(ctx, t);
        if (r.optBoolean("saved")) Widget.fromLine(ctx, r.optString("text"));
      }
    } finally {
      synchronized (QUEUE_LOCK) { sending = false; }
    }
  }

  /** The quick-add tile: "120 lunch", sent now or as soon as there's internet. Returns the server's line or null (queued). */
  static String quick(Context ctx, String text) {
    try {
      String body = new JSONObject().put("quick", text).put("at", System.currentTimeMillis()).toString();
      String url = new Store(ctx).capture();
      JSONObject r = url.isEmpty() ? null : post(url, body, "application/json");
      boolean gone = gone(ctx, r);
      if (r == null || gone) {
        enqueue(ctx, body);
        return gone ? LINK_CHANGED : null;
      }
      if (r.optBoolean("saved")) Widget.fromLine(ctx, r.optString("text"));
      return r.optString("text", "Saved");
    } catch (Exception e) {
      return null;
    }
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

  /** Saves a payment you confirmed (with any changes); kept and sent later when offline. Returns the server's line or null. */
  static String confirm(Context ctx, JSONObject body) {
    String url = new Store(ctx).capture();
    String json = body.toString();
    JSONObject r = url.isEmpty() ? null : post(url, json, "application/json");
    boolean gone = gone(ctx, r);
    if (r == null || gone) {
      enqueue(ctx, json);
      return gone ? LINK_CHANGED : null;
    }
    if (r.optBoolean("saved")) Widget.fromLine(ctx, r.optString("text"));
    return r.optString("text", "Saved");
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

  private static void trim(JSONArray q) { while (q.length() > 50) q.remove(0); }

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
