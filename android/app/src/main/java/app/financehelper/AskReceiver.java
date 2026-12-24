package app.financehelper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;
import org.json.JSONObject;

/**
 * The buttons under the notifications: Save (or a category), Ignore, swiped away; Undo; Paid and
 * Tomorrow under a bill; Yes or No for a new bank app.
 */
public class AskReceiver extends BroadcastReceiver {
  static final String SAVE = "app.financehelper.SAVE";
  static final String IGNORE = "app.financehelper.IGNORE";
  static final String LATER = "app.financehelper.LATER";
  static final String UNDO = "app.financehelper.UNDO";
  static final String PAID = "app.financehelper.PAID";
  static final String TOMORROW = "app.financehelper.TOMORROW";
  static final String APP_YES = "app.financehelper.APP_YES";
  static final String APP_NO = "app.financehelper.APP_NO";

  @Override
  public void onReceive(Context ctx, Intent intent) {
    String app = intent.getStringExtra("pkg");
    if (app != null && (APP_YES.equals(intent.getAction()) || APP_NO.equals(intent.getAction()))) { BankApps.set(ctx, app, APP_YES.equals(intent.getAction())); return; }
    if (UNDO.equals(intent.getAction())) { undo(ctx, intent.getStringExtra("record")); return; }
    if (PAID.equals(intent.getAction()) || TOMORROW.equals(intent.getAction())) { bill(ctx, intent); return; }
    String id = intent.getStringExtra("id");
    if (id == null) return;
    if (IGNORE.equals(intent.getAction())) { Ask.done(ctx, id); return; }
    if (LATER.equals(intent.getAction())) { Ask.later(ctx, id); return; }
    JSONObject p = new Store(ctx).pending().optJSONObject(id);
    if (p == null) { Ask.done(ctx, id); return; }
    String picked = intent.getStringExtra("category");
    PendingResult res = goAsync();
    new Thread(() -> {
      try {
        JSONObject body = new JSONObject().put("text", p.optString("text")).put("at", p.optLong("at")).put("confirm", true);
        JSONObject pv = p.optJSONObject("preview");
        if (pv != null) body.put("category", picked == null ? pv.optString("category") : picked).put("account", pv.optString("account"));
        // On the phone's storage first: your tap is never lost, whatever happens to the connection.
        String json = body.toString();
        Capture.keep(ctx, json);
        Ask.done(ctx, id);
        String r = Capture.sendKept(ctx, json);
        // Saved: the "✅" notification says so (Saved.java). Anything else is said here.
        if (r == null) toast(ctx, "Saved on the phone: sent as soon as there's internet");
        else if (!r.startsWith("✅")) toast(ctx, r.split("\n")[0]);
      } catch (Exception ignored) {
        // Left in the notification: try again.
      } finally {
        res.finish();
      }
    }).start();
  }

  /** Off the main thread, with the time Android gives a receiver. */
  private void later(Runnable r) {
    PendingResult res = goAsync();
    new Thread(() -> { try { r.run(); } catch (Throwable ignored) { /* kept: sent later */ } finally { if (res != null) res.finish(); } }).start();
  }

  private void undo(Context ctx, String record) {
    if (record == null) return;
    Saved.clear(ctx, record);
    later(() -> {
      try {
        if (Capture.act(ctx, new JSONObject().put("op", "undo").put("id", record)) == null) Saved.tell(ctx, record, "Will be removed as soon as there's internet", false);
      } catch (Exception ignored) { /* never: the names are fixed */ }
    });
  }

  private void bill(Context ctx, Intent i) {
    String rule = i.getStringExtra("rule");
    String date = i.getStringExtra("date");
    String alert = i.getStringExtra("alert");
    if (rule == null || date == null) return;
    if (alert != null) Alerts.clear(ctx, alert);
    long now = System.currentTimeMillis();
    if (TOMORROW.equals(i.getAction())) { new Store(ctx).snooze(rule + ":" + date, Quiet.tomorrowMorning(now)); return; }
    later(() -> {
      try {
        if (Capture.act(ctx, new JSONObject().put("op", "paid").put("rule", rule).put("date", date).put("at", now)) == null) Saved.tell(ctx, rule + date, "Kept on the phone: recorded as soon as there's internet", false);
      } catch (Exception ignored) { /* never: the names are fixed */ }
    });
  }

  private static void toast(Context ctx, String msg) {
    new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show());
  }
}
