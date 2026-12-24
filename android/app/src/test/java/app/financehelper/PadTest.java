package app.financehelper;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.NotificationManager;
import android.content.Context;
import android.view.View;
import android.widget.Button;
import android.widget.Spinner;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;

/** The number pad behind the widget's + and the tile. Made-up data. */
@RunWith(RobolectricTestRunner.class)
public class PadTest {
  private Context ctx;
  private Store s;
  private FakeServer server;

  @Before public void setUp() throws Exception {
    ctx = RuntimeEnvironment.getApplication();
    s = new Store(ctx);
    server = new FakeServer();
    s.setCapture(server.url());
    JSONArray cats = new JSONArray();
    for (int i = 1; i <= 10; i++) cats.put(new JSONObject().put("id", "c" + i).put("name", "Cat " + i).put("emoji", "🍔").put("account", i == 2 ? "eur" : "cash"));
    server.pad = new JSONObject().put("currency", "MDL")
      .put("expense", new JSONObject().put("categories", cats).put("account", "cash"))
      .put("income", new JSONObject().put("categories", new JSONArray().put(new JSONObject().put("id", "pay").put("name", "Pay").put("account", "cash"))).put("account", "cash"))
      .put("accounts", new JSONArray().put(new JSONObject().put("id", "cash").put("name", "Wallet").put("currency", "MDL")).put(new JSONObject().put("id", "eur").put("name", "Euro").put("currency", "EUR")))
      .put("repeats", new JSONArray().put(new JSONObject().put("type", "expense").put("amount", 3500).put("currency", "MDL").put("category", "c1").put("account", "cash").put("note", "tea").put("name", "tea").put("emoji", "🍵")));
    s.setPad(server.pad);
  }
  @After public void tearDown() throws Exception { server.close(); }

  private interface Check { boolean ok() throws Exception; }
  private static void until(String what, Check c) throws Exception {
    long end = System.currentTimeMillis() + 8000;
    while (System.currentTimeMillis() < end) { shadowOf(android.os.Looper.getMainLooper()).idle(); if (c.ok()) return; Thread.sleep(20); }
    fail("Never happened: " + what);
  }
  private QuickAddActivity open() { ActivityController<QuickAddActivity> c = Robolectric.buildActivity(QuickAddActivity.class).setup(); return c.get(); }
  private static View by(QuickAddActivity a, String tag) { return a.getWindow().getDecorView().findViewWithTag(tag); }
  private static void tap(QuickAddActivity a, String... tags) { for (String t : tags) { assertNotNull(t, by(a, t)); by(a, t).performClick(); } }
  private static View find(View v, String words) {
    if (v instanceof TextView && ((TextView) v).getText().toString().equals(words)) return v;
    if (v instanceof android.view.ViewGroup) for (int i = 0; i < ((android.view.ViewGroup) v).getChildCount(); i++) { View f = find(((android.view.ViewGroup) v).getChildAt(i), words); if (f != null) return f; }
    return null;
  }

  // The same table is in tests/padadd.test.js: both pads must type alike.
  @Test public void keys() {
    Object[][] table = {
      { "1 2 0", "120", 12000 }, { "0 5", "5", 500 }, { ", 5", "0,5", 50 }, { "1 2 , 5 0 9", "12,50", 1250 }, { "1 , ,", "1,", 100 },
      { "+ 5", "5", 500 }, { "1 2 0 + + 4 5", "120+45", 16500 }, { "1 , + 2", "1+2", 300 }, { "1 2 0 +", "120+", 12000 }, { "0 0", "0", 0 }, { "00", "", 0 },
      { "5 00", "500", 50000 }, { "1 + 00", "1+", 100 }, { "1 , 00", "1,00", 100 }, { "1 2 3 4 5 6 7 8 9", "12345678", 1234567800 },
      { "1 2 del", "1", 100 }, { "del", "", 0 }, { "1 2 clear", "", 0 }, { "1 + 0 7", "1+7", 800 }, { "x", "", 0 } };
    for (Object[] r : table) {
      String t = "";
      for (String k : ((String) r[0]).split(" ")) t = Pad.press(t, k);
      assertEquals((String) r[0], r[1], t);
      assertEquals((String) r[0], ((Integer) r[2]).longValue(), Pad.value(t));
    }
  }

  @Test public void amountCategorySave() throws Exception {
    QuickAddActivity a = open();
    tap(a, "key:1", "key:2", "key:,", "key:5", "cat:c2");
    Button save = (Button) find(a.getWindow().getDecorView(), "Save");
    assertNotNull(find(a.getWindow().getDecorView(), "12,5 EUR"));
    save.performClick();
    save.performClick(); // twice by accident
    assertTrue(a.isFinishing());
    until("sent", () -> server.saved.size() == 1 && s.queue().length() == 0);
    JSONObject r = server.saved.get(0);
    assertEquals("add expense 1250 EUR c2 eur 0", r.getString("op") + " " + r.getString("type") + " " + r.getLong("amount") + " " + r.getString("currency") + " " + r.getString("category") + " " + r.getString("account") + " " + r.getInt("back"));
    until("said, with Undo", () -> ctx.getSystemService(NotificationManager.class).getActiveNotifications().length == 1);
    assertEquals("Undo", ctx.getSystemService(NotificationManager.class).getActiveNotifications()[0].getNotification().actions[0].title.toString());
    Thread.sleep(200);
    assertEquals(1, server.saved.size());
  }

  @Test public void oneTapRepeatsWorkOfflineAndAreSentLater() throws Exception {
    server.offline = true;
    QuickAddActivity a = open();
    tap(a, "rep:0");
    assertTrue(a.isFinishing());
    assertEquals("kept before the window closes", 1, s.queue().length());
    until("tried", () -> org.robolectric.shadows.ShadowToast.getTextOfLatestToast() != null);
    assertTrue(org.robolectric.shadows.ShadowToast.getTextOfLatestToast().startsWith("No internet"));
    server.offline = false;
    assertTrue(SendJob.work(ctx));
    assertEquals("tea", server.saved.get(0).getString("note"));
    assertEquals(3500, server.saved.get(0).getLong("amount"));
  }

  @Test public void moreShowsAllAndAPickedOneStaysInSight() {
    QuickAddActivity a = open();
    assertNull(by(a, "cat:c9"));
    tap(a, "more", "cat:c9");
    assertNotNull(by(a, "cat:c9"));
    assertTrue(by(a, "cat:c9").isSelected());
    assertNull("folded again", by(a, "cat:c7"));
    tap(a, "type:income");
    assertNotNull(by(a, "cat:pay"));
    assertNull(by(a, "rep:0"));
  }

  @Test public void nothingTypedSavesNothing() {
    QuickAddActivity a = open();
    find(a.getWindow().getDecorView(), "Save").performClick();
    assertFalse(a.isFinishing());
    assertEquals(0, s.queue().length());
  }

  @Test public void theFirstTimeTheChoicesComeFromTheServer() throws Exception {
    s.setPad(new JSONObject());
    QuickAddActivity a = open();
    until("shown", () -> by(a, "cat:c1") != null);
    assertTrue(s.pad().has("repeats"));
  }

  @Test public void withoutALinkItOpensTheApp() {
    s.setCapture("");
    QuickAddActivity a = open();
    assertTrue(a.isFinishing());
    assertEquals("fh://open/add-expense", shadowOf(a).getNextStartedActivity().getDataString());
  }
}
