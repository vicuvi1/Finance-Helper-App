package app.financehelper;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.service.notification.StatusBarNotification;
import java.util.Calendar;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;

/** What you see and can tap: saved with Undo and Change, category buttons, Paid and Tomorrow, quiet hours. Made-up data. */
@RunWith(RobolectricTestRunner.class)
public class NotificationsTest {
  private static final String BANK = "md.madeup.bank";
  private Context ctx;
  private Store s;
  private FakeServer server;

  @Before public void setUp() throws Exception {
    ctx = RuntimeEnvironment.getApplication();
    s = new Store(ctx);
    s.setQuiet(false, 22, 8);
    server = new FakeServer();
    s.setCapture(server.url());
  }

  @After public void tearDown() throws Exception { server.close(); }

  private interface Check { boolean ok() throws Exception; }
  private static void until(String what, Check c) throws Exception {
    long end = System.currentTimeMillis() + 8000;
    while (System.currentTimeMillis() < end) { if (c.ok()) return; Thread.sleep(20); }
    fail("Never happened: " + what);
  }
  private NotificationManager nm() { return ctx.getSystemService(NotificationManager.class); }
  private Notification titled(String part) {
    for (StatusBarNotification n : nm().getActiveNotifications()) if (String.valueOf(n.getNotification().extras.getCharSequence(Notification.EXTRA_TITLE)).contains(part)) return n.getNotification();
    return null;
  }
  private static String words(Notification n) {
    StringBuilder b = new StringBuilder();
    for (int i = 0; n.actions != null && i < n.actions.length; i++) b.append(i > 0 ? "|" : "").append(n.actions[i].title);
    return b.toString();
  }
  private static Intent intent(PendingIntent p) { return shadowOf(p).getSavedIntent(); }
  /** Taps the button with these words, the way Android does (the very intent it carries). */
  private void tap(Notification n, String word) {
    for (Notification.Action a : n.actions) if (a.title.toString().equals(word)) { new AskReceiver().onReceive(ctx, intent(a.actionIntent)); return; }
    fail("No button " + word + " in " + words(n));
  }
  private static boolean silent(Notification n) { return n.getGroupAlertBehavior() == Notification.GROUP_ALERT_SUMMARY; }
  private static JSONArray cats() throws Exception {
    return new JSONArray().put(new JSONObject().put("id", "food").put("name", "Food").put("emoji", "🍔")).put(new JSONObject().put("id", "bus").put("name", "Transport and taxis").put("emoji", "🚌")).put(new JSONObject().put("id", "home").put("name", "Home").put("emoji", ""));
  }
  private static JSONObject bill(String stage) throws Exception {
    return new JSONObject().put("id", "bill:rent:2026-12-21:" + stage).put("title", "Made-up rent is due " + stage).put("body", "3 000 MDL.").put("open", "plan").put("pay", "Paid").put("bill", new JSONObject().put("rule", "rent").put("date", "2026-12-21"));
  }

  @Test public void savedByItselfYouSeeItWithUndoAndChange() throws Exception {
    s.setAskFirst(false);
    Ask.take(ctx, BANK, "Plata 10,00 MDL la SHOP", System.currentTimeMillis());
    until("said", () -> titled("✅ 10 MDL") != null);
    Notification n = titled("✅ 10 MDL");
    assertEquals("Undo|Change", words(n));
    assertFalse("with a sound", silent(n));
    assertEquals("Food · 295 MDL left today", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString());
    assertEquals("fh://open/log", intent(n.contentIntent).getDataString());
    assertTrue(intent(n.actions[1].actionIntent).getStringExtra("said").contains("SHOP"));
    tap(n, "Undo");
    until("undone on the server", () -> server.saved.size() == 2);
    assertEquals("undo", server.saved.get(1).getString("op"));
    assertEquals("ph-1", server.saved.get(1).getString("id"));
    until("and said", () -> titled("Removed") != null);
    assertNull(titled("✅"));
  }

  @Test public void aPaymentSentHoursLaterMakesNoSound() throws Exception {
    s.setAskFirst(false);
    Ask.take(ctx, BANK, "Plata 10,00 MDL la SHOP", System.currentTimeMillis() - 2 * 3600000L);
    until("said", () -> titled("✅ 10 MDL") != null);
    assertTrue(silent(titled("✅ 10 MDL")));
  }

  @Test public void undoOfflineIsKeptAndDoneLater() throws Exception {
    Saved.show(ctx, new JSONObject().put("id", "ph-7").put("title", "✅ 10 MDL").put("undo", true), false, System.currentTimeMillis());
    server.offline = true;
    tap(titled("✅ 10 MDL"), "Undo");
    until("it says it waits", () -> titled("as soon as there's internet") != null);
    assertEquals(1, s.queue().length());
    server.offline = false;
    assertTrue(SendJob.work(ctx));
    assertEquals("ph-7", server.saved.get(0).getString("id"));
    assertEquals(0, s.queue().length());
  }

  @Test public void aBudgetIsSaidWithThePaymentAndNotAgainByTheHourlyCheck() throws Exception {
    server.warn = new JSONObject().put("id", "budget:food:2026-12:80").put("text", "Food: 82% of the budget used.");
    Ask.take(ctx, BANK, "Plata 10,00 MDL la SHOP", System.currentTimeMillis());
    until("asked", () -> titled("SHOP") != null);
    tap(titled("SHOP"), "Save");
    until("said", () -> titled("✅ 10 MDL") != null);
    Notification n = titled("✅ 10 MDL");
    assertTrue(n.extras.getCharSequence(Notification.EXTRA_TEXT).toString().startsWith("⚠️ Food: 82%"));
    assertFalse("this one is worth a sound", silent(n));
    assertEquals("fh://open/budgets", intent(n.contentIntent).getDataString());
    Alerts.show(ctx, new JSONArray().put(new JSONObject().put("id", "budget:food:2026-12:80").put("title", "Food: 82% used")), System.currentTimeMillis(), false);
    assertNull(titled("Food: 82% used"));
  }

  @Test public void theQuestionHasTheTwoLikeliestCategories() throws Exception {
    server.categories = cats();
    Ask.take(ctx, BANK, "Plata 10,00 MDL la SHOP", System.currentTimeMillis());
    until("asked", () -> titled("SHOP") != null);
    Notification n = titled("SHOP");
    assertEquals("🍔 Food|🚌 Transport and…|More…", words(n));
    tap(n, "🚌 Transport and…");
    until("saved", () -> server.saved.size() == 1);
    assertEquals("bus", server.saved.get(0).getString("category"));
    assertTrue(server.saved.get(0).getBoolean("confirm"));
    until("said", () -> titled("✅ 10 MDL") != null);
    assertTrue("you tapped it: no sound", silent(titled("✅ 10 MDL")));
    assertEquals(0, s.pending().length());
  }

  @Test public void twoQuestionsKeepTheirOwnButtons() throws Exception {
    server.categories = cats();
    Ask.take(ctx, BANK, "Plata 10,00 MDL la AAA", System.currentTimeMillis());
    Ask.take(ctx, BANK, "Plata 20,00 MDL la BBB", System.currentTimeMillis());
    until("asked", () -> titled("AAA") != null && titled("BBB") != null);
    tap(titled("AAA"), "🍔 Food");
    until("saved", () -> server.saved.size() == 1);
    assertTrue(server.saved.get(0).getString("text").contains("AAA"));
    assertNotNull(titled("BBB"));
  }

  @Test public void paidIsRecordedAlsoOffline() throws Exception {
    long now = System.currentTimeMillis();
    Alerts.show(ctx, new JSONArray().put(bill("today")), now, false);
    Notification n = titled("Made-up rent");
    assertEquals("Paid|Tomorrow", words(n));
    assertEquals("fh://open/plan", intent(n.contentIntent).getDataString());
    server.offline = true;
    tap(n, "Paid");
    until("kept", () -> titled("Kept on the phone") != null);
    assertNull("the bill's notification goes", titled("Made-up rent"));
    server.offline = false;
    assertTrue(SendJob.work(ctx));
    JSONObject sent = server.saved.get(0);
    assertEquals("paid rent 2026-12-21", sent.getString("op") + " " + sent.getString("rule") + " " + sent.getString("date"));
    assertNotNull(titled("✅"));
  }

  @Test public void paidThatCannotBeSavedSaysWhy() throws Exception {
    JSONObject b = bill("today");
    b.getJSONObject("bill").put("rule", "gone");
    Alerts.show(ctx, new JSONArray().put(b), System.currentTimeMillis(), false);
    tap(titled("Made-up rent"), "Paid");
    until("why", () -> titled("no longer in your plan") != null);
  }

  @Test public void tomorrowShowsItAgainInTheMorningEvenAsAnotherStage() throws Exception {
    long now = System.currentTimeMillis();
    Alerts.show(ctx, new JSONArray().put(bill("today")), now, false);
    tap(titled("Made-up rent"), "Tomorrow");
    assertNull(titled("Made-up rent"));
    Alerts.show(ctx, new JSONArray().put(bill("late")), now + 60000, false);
    assertNull("not before the morning", titled("Made-up rent"));
    long morning = Quiet.tomorrowMorning(now);
    Calendar c = Calendar.getInstance();
    c.setTimeInMillis(morning);
    assertEquals(9, c.get(Calendar.HOUR_OF_DAY));
    assertTrue(morning > now && morning - now < 34 * 3600000L);
    Alerts.show(ctx, new JSONArray().put(bill("today")), morning + 1, false);
    assertNotNull("shown again, though it was seen", titled("Made-up rent"));
    nm().cancelAll();
    Alerts.show(ctx, new JSONArray().put(bill("today")), morning + 3600000, false);
    assertNull("once", titled("Made-up rent"));
    assertEquals("nothing was changed on the server", 0, server.saved.size());
  }

  @Test public void aBillSettledInTheAppTakesItsNotificationAway() throws Exception {
    Alerts.show(ctx, new JSONArray().put(bill("today")), 1, false);
    assertNotNull(titled("Made-up rent"));
    Alerts.show(ctx, new JSONArray(), 2, false);
    assertNull(titled("Made-up rent"));
  }

  @Test public void atNightAlertsWaitForTheMorningAndQuestionsAreSilent() throws Exception {
    Alerts.show(ctx, new JSONArray().put(bill("today")), 1, true);
    assertNull(titled("Made-up rent"));
    Alerts.show(ctx, new JSONArray().put(bill("today")), 2, false);
    assertNotNull("not lost", titled("Made-up rent"));
    int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
    s.setQuiet(true, hour, (hour + 2) % 24);
    Ask.take(ctx, BANK, "Plata 10,00 MDL la SHOP", System.currentTimeMillis());
    until("asked", () -> titled("SHOP") != null);
    assertTrue(silent(titled("SHOP")));
  }

  @Test public void quietHoursGoOverMidnight() {
    s.setQuiet(true, 22, 8);
    assertTrue(Quiet.at(s, 22) && Quiet.at(s, 3) && Quiet.at(s, 7));
    assertFalse(Quiet.at(s, 8) || Quiet.at(s, 21));
    s.setQuiet(true, 1, 6);
    assertTrue(Quiet.at(s, 1) && !Quiet.at(s, 6) && !Quiet.at(s, 0));
    s.setQuiet(true, 7, 7);
    assertFalse(Quiet.at(s, 7));
    s.setQuiet(false, 22, 8);
    assertFalse(Quiet.at(s, 23));
  }
}
