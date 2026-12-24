package app.financehelper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;
import org.json.JSONObject;

/** Save, Ignore or swiped away from the payment notification; Yes or No for a new bank app. */
public class AskReceiver extends BroadcastReceiver {
  static final String SAVE = "app.financehelper.SAVE";
  static final String IGNORE = "app.financehelper.IGNORE";
  static final String LATER = "app.financehelper.LATER";
  static final String APP_YES = "app.financehelper.APP_YES";
  static final String APP_NO = "app.financehelper.APP_NO";

  @Override
  public void onReceive(Context ctx, Intent intent) {
    String app = intent.getStringExtra("pkg");
    if (app != null && (APP_YES.equals(intent.getAction()) || APP_NO.equals(intent.getAction()))) { BankApps.set(ctx, app, APP_YES.equals(intent.getAction())); return; }
    String id = intent.getStringExtra("id");
    if (id == null) return;
    if (IGNORE.equals(intent.getAction())) { Ask.done(ctx, id); return; }
    if (LATER.equals(intent.getAction())) { Ask.later(ctx, id); return; }
    JSONObject p = new Store(ctx).pending().optJSONObject(id);
    if (p == null) { Ask.done(ctx, id); return; }
    PendingResult res = goAsync();
    new Thread(() -> {
      try {
        JSONObject body = new JSONObject().put("text", p.optString("text")).put("at", p.optLong("at")).put("confirm", true);
        JSONObject pv = p.optJSONObject("preview");
        if (pv != null) body.put("category", pv.optString("category")).put("account", pv.optString("account"));
        // On the phone's storage first: your tap is never lost, whatever happens to the connection.
        String json = body.toString();
        Capture.keep(ctx, json);
        Ask.done(ctx, id);
        String r = Capture.sendKept(ctx, json);
        String msg = r == null ? "Saved on the phone: sent as soon as there's internet" : r.split("\n")[0];
        new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show());
      } catch (Exception ignored) {
        // Left in the notification: try again.
      } finally {
        res.finish();
      }
    }).start();
  }
}
