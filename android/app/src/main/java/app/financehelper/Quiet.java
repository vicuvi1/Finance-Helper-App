package app.financehelper;

import android.app.Notification;
import java.util.Calendar;

/** Quiet hours (your choice in "Record payments automatically"; on, 22:00 to 8:00, unless you change it). */
final class Quiet {
  private Quiet() {}

  static boolean at(Store s, int hour) {
    int from = s.quietFrom();
    int to = s.quietTo();
    if (!s.quietOn() || from == to) return false;
    return from < to ? hour >= from && hour < to : hour >= from || hour < to;
  }

  static boolean now(Store s) { return at(s, Calendar.getInstance().get(Calendar.HOUR_OF_DAY)); }

  /** Shown without a sound or a pop-up (a group of its own whose summary, which never comes, would make the sound). */
  static void mute(Notification.Builder b, String key) { b.setGroup("quiet" + key).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY); }

  /** Tomorrow at 9 in the morning, when "Tomorrow" under a bill shows it again. */
  static long tomorrowMorning(long now) {
    Calendar c = Calendar.getInstance();
    c.setTimeInMillis(now);
    c.add(Calendar.DAY_OF_YEAR, 1);
    c.set(Calendar.HOUR_OF_DAY, 9);
    c.set(Calendar.MINUTE, 0);
    c.set(Calendar.SECOND, 0);
    c.set(Calendar.MILLISECOND, 0);
    return c.getTimeInMillis();
  }
}
