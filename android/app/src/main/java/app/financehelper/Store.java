package app.financehelper;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

/** What the app keeps on this phone: the server, the private capture link, the bank apps you picked, the widget's line. */
final class Store {
  static final String DEFAULT_SERVER = "https://mega-system-ten.vercel.app";
  /** Held while something here is read, changed and written back: two payments at once never lose one. */
  static final Object LOCK = new Object();
  private final SharedPreferences p;

  Store(Context c) { p = c.getSharedPreferences("fh", Context.MODE_PRIVATE); }

  String server() { return p.getString("server", DEFAULT_SERVER); }
  void setServer(String s) { p.edit().putString("server", s).apply(); }
  String capture() { return p.getString("capture", ""); }
  void setCapture(String s) { p.edit().putString("capture", s).remove("link_gone").apply(); }
  /** When you were last told that the server refuses this phone's link (a new link clears it). */
  long linkGoneAt() { return p.getLong("link_gone", 0); }
  void setLinkGoneAt(long t) { p.edit().putLong("link_gone", t).apply(); }

  /**
   * Apps that showed a notification that looks like a payment: {pkg: {label, example, on, seen, no, held}}.
   * `no`: you said no. `held`: payments that came before you answered ([{text, at}], only on this phone).
   */
  JSONObject apps() {
    try { return new JSONObject(p.getString("apps", "{}")); } catch (Exception e) { return new JSONObject(); }
  }
  void saveApps(JSONObject o) { p.edit().putString("apps", o.toString()).apply(); }
  boolean appOn(String pkg) { JSONObject a = apps().optJSONObject(pkg); return a != null && a.optBoolean("on"); }

  /** Payments that couldn't be sent yet (offline): sent with the next one. */
  JSONArray queue() {
    try { return new JSONArray(p.getString("queue", "[]")); } catch (Exception e) { return new JSONArray(); }
  }
  // commit(), not apply(): a payment is on the phone's storage before anything else happens.
  void saveQueue(JSONArray q) { p.edit().putString("queue", q.toString()).commit(); }

  /** What the number pad offers (categories, accounts, repeats), as your server last said. */
  JSONObject pad() {
    try { return new JSONObject(p.getString("pad", "{}")); } catch (Exception e) { return new JSONObject(); }
  }
  void setPad(JSONObject o) { p.edit().putString("pad", o.toString()).apply(); }

  String widgetAmount() { return p.getString("w_amount", ""); }
  String widgetNote() { return p.getString("w_note", ""); }
  void setWidget(String amount, String note) { p.edit().putString("w_amount", amount).putString("w_note", note).apply(); }
  /** "🎯 Next: 500k MDL in about 4 months" from the server, or "". */
  String widgetHeading() { return p.getString("w_heading", ""); }
  void setWidgetHeading(String heading) { p.edit().putString("w_heading", heading).apply(); }

  /** Ask before saving a payment (a notification with Save / Change / Ignore); off = save by itself. */
  boolean askFirst() { return p.getBoolean("ask_first", true); }
  void setAskFirst(boolean on) { p.edit().putBoolean("ask_first", on).apply(); }
  /** Payments waiting for your answer: {id: {text, at, pkg, preview, later}} (`later`: when you swiped the question away). */
  JSONObject pending() {
    try { return new JSONObject(p.getString("pending", "{}")); } catch (Exception e) { return new JSONObject(); }
  }
  void savePending(JSONObject o) { p.edit().putString("pending", o.toString()).commit(); }
  long lastReminder() { return p.getLong("wait_reminder", 0); }
  void setLastReminder(long t) { p.edit().putLong("wait_reminder", t).apply(); }

  /** Messages that were not saved, with the reason (the last 20): [{text, at, why}]. Only on this phone. */
  JSONArray skipped() {
    try { return new JSONArray(p.getString("skipped", "[]")); } catch (Exception e) { return new JSONArray(); }
  }
  void addSkipped(String text, long at, String why) {
    if (text == null || text.isEmpty() || why == null || why.startsWith("Already")) return;
    synchronized (LOCK) {
      try {
        JSONArray a = skipped();
        a.put(new JSONObject().put("text", text.length() > 160 ? text.substring(0, 160) + "…" : text).put("at", at).put("why", why));
        while (a.length() > 20) a.remove(0);
        p.edit().putString("skipped", a.toString()).apply();
      } catch (Exception ignored) { /* only a note */ }
    }
  }

  long lastUpdateCheck() { return p.getLong("update_check", 0); }
  void setLastUpdateCheck(long t) { p.edit().putLong("update_check", t).apply(); }
  String latestVersion() { return p.getString("latest_version", ""); }
  void setLatestVersion(String v) { p.edit().putString("latest_version", v).apply(); }

  boolean alertsOn() { return p.getBoolean("alerts", true); }
  void setAlertsOn(boolean on) { p.edit().putBoolean("alerts", on).apply(); }
  /** Alert ids already shown (the last 200). */
  JSONArray seenAlerts() {
    try { return new JSONArray(p.getString("seen_alerts", "[]")); } catch (Exception e) { return new JSONArray(); }
  }
  boolean hasSeen(String id) {
    JSONArray a = seenAlerts();
    for (int i = 0; i < a.length(); i++) if (a.optString(i).equals(id)) return true;
    return false;
  }
  void addSeen(String id) {
    if (id == null || id.isEmpty()) return;
    synchronized (LOCK) { if (!hasSeen(id)) saveSeenAlerts(seenAlerts().put(id)); }
  }

  /** "Tomorrow" under a bill: {rule:date → when to show it again}. 0 = not put off. */
  private JSONObject snoozes() {
    try { return new JSONObject(p.getString("snoozed", "{}")); } catch (Exception e) { return new JSONObject(); }
  }
  long snoozed(String bill) { return snoozes().optLong(bill, 0); }
  void snooze(String bill, long until) {
    synchronized (LOCK) {
      try {
        JSONObject o = snoozes();
        if (until > 0) o.put(bill, until); else o.remove(bill);
        while (o.length() > 60) o.remove(o.keys().next());
        p.edit().putString("snoozed", o.toString()).commit();
      } catch (Exception ignored) { /* shown as usual */ }
    }
  }

  boolean quietOn() { return p.getBoolean("quiet_on", true); }
  int quietFrom() { return p.getInt("quiet_from", 22); }
  int quietTo() { return p.getInt("quiet_to", 8); }
  void setQuiet(boolean on, int from, int to) {
    p.edit().putBoolean("quiet_on", on).putInt("quiet_from", Math.max(0, Math.min(23, from))).putInt("quiet_to", Math.max(0, Math.min(23, to))).apply();
  }

  void saveSeenAlerts(JSONArray a) { while (a.length() > 200) a.remove(0); p.edit().putString("seen_alerts", a.toString()).apply(); }

  /**
   * Remembers a bank message; false when it was already handled: the very same notification, or the
   * same words within 2 minutes (updated, posted again). The last 60 are kept.
   */
  boolean firstTime(String pkg, String text, long at) {
    synchronized (LOCK) {
      JSONArray a;
      try { a = new JSONArray(p.getString("heard", "[]")); } catch (Exception e) { a = new JSONArray(); }
      String key = Integer.toString((pkg + "|" + text).hashCode(), 36);
      for (int i = 0; i < a.length(); i++) {
        String[] x = a.optString(i).split("@");
        if (x.length == 2 && x[0].equals(key) && Math.abs(Long.parseLong(x[1]) - at) < 120000) return false;
      }
      a.put(key + "@" + at);
      while (a.length() > 60) a.remove(0);
      p.edit().putString("heard", a.toString()).commit();
      return true;
    }
  }
  /** Has this version already looked at the notifications that were there before it? */
  boolean caughtUp() { return p.getBoolean("caught_up", false); }
  void setCaughtUp() { p.edit().putBoolean("caught_up", true).apply(); }
}
