package app.financehelper;

import android.app.NotificationManager;
import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Which bank apps you said yes to. Until you answer for an app, its payments are held on this phone
 * (nothing is sent), so the first one isn't lost: Yes records them, No forgets them.
 */
final class BankApps {
  private BankApps() {}
  private static final long HOLD_MS = 14L * 24 * 3600 * 1000;

  static void set(Context ctx, String pkg, boolean on) {
    JSONArray held;
    synchronized (Store.LOCK) {
      try {
        Store s = new Store(ctx);
        JSONObject apps = s.apps();
        JSONObject a = apps.optJSONObject(pkg);
        if (a == null) return;
        held = a.optJSONArray("held");
        a.put("on", on);
        a.put("no", !on);
        a.remove("held");
        s.saveApps(apps);
      } catch (Exception e) {
        return;
      }
    }
    NotificationManager nm = ctx.getSystemService(NotificationManager.class);
    if (nm != null) nm.cancel(pkg.hashCode());
    long since = System.currentTimeMillis() - HOLD_MS;
    for (int i = 0; on && held != null && i < held.length(); i++) {
      JSONObject h = held.optJSONObject(i);
      if (h != null && h.optLong("at") > since) Ask.take(ctx, pkg, h.optString("text"), h.optLong("at"));
    }
  }

  /** Keeps a payment of an app you haven't answered for (the last 20 of each app). */
  static void hold(JSONObject app, String text, long at) throws Exception {
    JSONArray held = app.optJSONArray("held");
    if (held == null) held = new JSONArray();
    held.put(new JSONObject().put("text", text).put("at", at));
    while (held.length() > 20) held.remove(0);
    app.put("held", held);
  }
}
