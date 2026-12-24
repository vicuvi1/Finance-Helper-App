package app.financehelper;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.Context;
import android.content.Intent;
import android.os.Process;
import android.service.notification.StatusBarNotification;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.shadows.ShadowNotificationManager;

/** Every payment is caught, once, whatever the phone goes through. Made-up banks and shops only. */
@RunWith(RobolectricTestRunner.class)
public class CatchPaymentsTest {
  private static final String BANK = "md.madeup.bank";
  private static final String WALLET = "md.madeup.wallet";
  private Context ctx;
  private Store s;
  private FakeServer server;
  private BankListener listener;

  @Before public void setUp() throws Exception {
    ctx = RuntimeEnvironment.getApplication();
    s = new Store(ctx);
    server = new FakeServer();
    s.setCapture(server.url());
    listener = Robolectric.buildService(BankListener.class).create().get();
  }

  @After public void tearDown() throws Exception { server.close(); }

  // ---- helpers ----

  private StatusBarNotification note(String pkg, String title, String text, long at) {
    Notification n = new Notification.Builder(ctx, "x").setContentTitle(title).setContentText(text).build();
    return new StatusBarNotification(pkg, pkg, (int) (at % 100000), null, 1, 1, 0, n, Process.myUserHandle(), at);
  }

  private void bankOn(String pkg) throws Exception {
    JSONObject apps = s.apps();
    apps.put(pkg, new JSONObject().put("label", pkg).put("on", true));
    s.saveApps(apps);
  }

  private interface Check { boolean ok() throws Exception; }

  private static void until(String what, Check c) throws Exception {
    long end = System.currentTimeMillis() + 8000;
    while (System.currentTimeMillis() < end) { if (c.ok()) return; Thread.sleep(20); }
    fail("Never happened: " + what);
  }

  private ShadowNotificationManager bar() { return shadowOf(ctx.getSystemService(NotificationManager.class)); }

  private Notification titled(String part) {
    for (Notification n : bar().getAllNotifications()) if (String.valueOf(n.extras.getCharSequence(Notification.EXTRA_TITLE)).contains(part)) return n;
    return null;
  }

  private boolean planned() {
    for (JobInfo j : ctx.getSystemService(JobScheduler.class).getAllPendingJobs()) if (j.getId() == SendJob.ID) return true;
    return false;
  }

  private void answer(String action, String key, String value) {
    new AskReceiver().onReceive(ctx, new Intent(ctx, AskReceiver.class).setAction(action).putExtra(key, value));
  }

  // ---- tests ----

  @Test public void theFirstPaymentOfANewBankIsKeptUntilYouAnswer() throws Exception {
    s.setAskFirst(false);
    long at = System.currentTimeMillis() - 60000;
    listener.onNotificationPosted(note(BANK, "Made-up Bank", "Plata 10,00 MDL la SHOP A", at));
    listener.onNotificationPosted(note(BANK, "Made-up Bank", "Plata 20,00 MDL la SHOP B", at + 5000));
    Thread.sleep(200);
    assertEquals("nothing leaves the phone before you say yes", 0, server.saved.size());
    assertNotNull(titled("Payment seen from"));
    answer(AskReceiver.APP_YES, "pkg", BANK);
    until("both payments saved", () -> server.saved.size() == 2);
    assertEquals("with the time it came", at, server.saved.get(0).getLong("at"));
    assertFalse(s.apps().getJSONObject(BANK).has("held"));
    assertNull("the question goes", titled("Payment seen from"));
  }

  @Test public void noMeansNothingIsKeptOrAskedAgain() throws Exception {
    listener.onNotificationPosted(note(BANK, "Chat", "te costa 10 lei", System.currentTimeMillis() - 9000));
    answer(AskReceiver.APP_NO, "pkg", BANK);
    listener.onNotificationPosted(note(BANK, "Chat", "te costa 20 lei", System.currentTimeMillis()));
    assertFalse(s.apps().getJSONObject(BANK).has("held"));
    assertNull(titled("Payment seen from"));
    assertEquals(0, s.pending().length());
  }

  @Test public void aPaymentThatComesWhileAnotherIsBeingSentIsSentToo() throws Exception {
    s.setAskFirst(false);
    bankOn(BANK);
    server.hold = new CountDownLatch(1);
    long now = System.currentTimeMillis();
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", now - 3000));
    until("the first is being sent", () -> server.inside > 0);
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 20,00 MDL la SHOP B", now - 2000));
    Thread.sleep(200);
    server.hold.countDown();
    until("both are saved", () -> server.saved.size() == 2);
    until("nothing waits", () -> s.queue().length() == 0);
    assertEquals("each was sent once", 2, server.saved.size());
  }

  @Test public void offlineItWaitsAndGoesByItselfEvenWithAlertsOff() throws Exception {
    s.setAskFirst(false);
    s.setAlertsOn(false);
    bankOn(BANK);
    server.offline = true;
    long at = System.currentTimeMillis() - 3600000;
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", at));
    until("a retry is planned", this::planned);
    assertEquals(1, s.queue().length());
    assertFalse("still offline: tried again later", SendJob.work(ctx));
    server.offline = false;
    assertTrue(SendJob.work(ctx));
    assertEquals(0, s.queue().length());
    assertEquals(at, server.saved.get(0).getLong("at"));
  }

  @Test public void saveTappedOfflineIsKeptAndSentLater() throws Exception {
    bankOn(BANK);
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", System.currentTimeMillis()));
    until("asked", () -> titled("SHOP A") != null);
    String id = s.pending().keys().next();
    server.offline = true;
    JSONObject body = new JSONObject().put("text", "Plata 10,00 MDL la SHOP A").put("at", 1).put("confirm", true);
    Capture.keep(ctx, body.toString());
    Ask.done(ctx, id);
    assertNull("waits for internet", Capture.sendKept(ctx, body.toString()));
    assertEquals(1, s.queue().length());
    assertTrue(planned());
    server.offline = false;
    assertTrue(SendJob.work(ctx));
    assertEquals(0, s.queue().length());
    assertTrue(server.saved.get(0).getBoolean("confirm"));
  }

  @Test public void askedOfflineTheQuestionGetsTheShopOnceOnline() throws Exception {
    bankOn(BANK);
    server.offline = true;
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", System.currentTimeMillis()));
    until("asked without details", () -> titled("Payment seen") != null);
    server.offline = false;
    assertTrue(SendJob.work(ctx));
    assertNotNull(titled("SHOP A"));
  }

  @Test public void swipedAwayItWaitsInTheAppAndRemindsOnceADay() throws Exception {
    bankOn(BANK);
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", System.currentTimeMillis()));
    until("asked", () -> titled("SHOP A") != null);
    assertNotNull("a swipe is noticed", titled("SHOP A").deleteIntent);
    String id = s.pending().keys().next();
    ctx.getSystemService(NotificationManager.class).cancelAll();
    answer(AskReceiver.LATER, "id", id);
    assertEquals("still waiting", 1, s.pending().length());
    long now = System.currentTimeMillis();
    Ask.remind(ctx, now + 3600000, 12);
    assertNull("not after an hour", titled("waits for your answer"));
    Ask.remind(ctx, now + 4 * 3600000L, 23);
    assertNull("not at night", titled("waits for your answer"));
    Ask.remind(ctx, now + 4 * 3600000L, 12);
    assertNotNull(titled("1 payment waits for your answer"));
    ctx.getSystemService(NotificationManager.class).cancelAll();
    Ask.remind(ctx, now + 5 * 3600000L, 13);
    assertNull("once a day", titled("waits for your answer"));
  }

  @Test public void afterARestartOrAnUpdateTheQuestionComesBack() throws Exception {
    bankOn(BANK);
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", System.currentTimeMillis()));
    until("asked", () -> titled("SHOP A") != null);
    for (String action : new String[] { Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED }) {
      ctx.getSystemService(NotificationManager.class).cancelAll();
      new BootReceiver().onReceive(ctx, new Intent(action));
      assertNotNull(action, titled("SHOP A"));
    }
  }

  @Test public void anAdvertIsNotAskedAboutAndTheReasonIsKept() throws Exception {
    bankOn(BANK);
    listener.onNotificationPosted(note(BANK, "Bank", "ADVERT 500 MDL", System.currentTimeMillis()));
    until("the reason is kept", () -> s.skipped().length() == 1);
    until("no question", () -> s.pending().length() == 0);
    assertEquals("Looks like an advert", s.skipped().getJSONObject(0).getString("why"));
    assertNull(titled("ADVERT"));
  }

  @Test public void theWalletAndTheBankAboutOnePaymentAreOneQuestionTwoRidesAreTwo() throws Exception {
    bankOn(BANK);
    bankOn(WALLET);
    long now = System.currentTimeMillis();
    listener.onNotificationPosted(note(WALLET, "Wallet", "Plata 10,00 MDL la SHOP A", now - 60000));
    until("asked", () -> titled("SHOP A") != null);
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A 23", now - 50000));
    until("both looked at", () -> server.previews >= 2);
    until("one question", () -> s.pending().length() == 1);
    // The same amount at another shop, or twice from the same bank: two payments.
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la OTHER", now - 40000));
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la OTHER. Sold 5 MDL", now - 30000));
    until("looked at", () -> server.previews >= 4);
    Thread.sleep(200);
    assertEquals(3, s.pending().length());
  }

  @Test public void theWalletAndTheBankAtTheVerySameMomentLeaveOneQuestion() throws Exception {
    long now = System.currentTimeMillis();
    int n = 15;
    for (int i = 1; i <= n; i++) {
      Ask.take(ctx, WALLET, i + ",00 MDL la SHOP " + i, now);
      Ask.take(ctx, BANK, "Plata " + i + ",00 MDL la SHOP " + i, now);
    }
    until("all looked at", () -> server.previews >= 2 * n);
    until("one question for each payment", () -> s.pending().length() <= n);
    Thread.sleep(300);
    assertEquals(n, s.pending().length());
  }

  @Test public void manyPaymentsAtTheSameMomentAreAllKept() throws Exception {
    bankOn(BANK);
    int n = 25;
    CountDownLatch go = new CountDownLatch(1);
    List<Thread> all = new ArrayList<>();
    for (int i = 0; i < n; i++) {
      final int k = i;
      Thread t = new Thread(() -> { try { go.await(); } catch (InterruptedException e) { return; } Ask.take(ctx, BANK, "Plata " + (k + 1) + ",00 MDL la SHOP " + k, System.currentTimeMillis()); });
      t.start();
      all.add(t);
    }
    go.countDown();
    for (Thread t : all) t.join();
    until("all looked at", () -> server.previews >= n);
    Thread.sleep(300);
    assertEquals(n, s.pending().length());
    JSONObject pend = s.pending();
    for (java.util.Iterator<String> it = pend.keys(); it.hasNext();) assertNotNull("each has its details", pend.getJSONObject(it.next()).optJSONObject("preview"));
  }

  @Test public void theSameNotificationPostedAgainIsOnePayment() throws Exception {
    bankOn(BANK);
    long now = System.currentTimeMillis();
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", now - 60000));
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 20,00 MDL la SHOP B", now - 50000));
    listener.onNotificationPosted(note(BANK, "Bank", "Plata 10,00 MDL la SHOP A", now - 40000));
    assertEquals(2, s.pending().length());
  }

  @Test public void aListOfLinesIsReadAndLeiInRussianIsMoney() {
    Notification n = new Notification.Builder(ctx, "x").setContentTitle("Bank").setStyle(new Notification.InboxStyle().addLine("old").addLine("Plata 10 MDL la SHOP A")).build();
    n.extras.remove(Notification.EXTRA_TEXT);
    assertEquals("Bank. Plata 10 MDL la SHOP A", BankListener.textOf(new StatusBarNotification(BANK, BANK, 1, null, 1, 1, 0, n, Process.myUserHandle(), 1)));
    assertTrue(Payments.looksLikePayment("Покупка 80 лей в Made-up"));
    assertFalse(Payments.looksLikePayment("Codul 1234 pentru plata 80 MDL"));
  }

  /** The least a capture server can do: previews, saves, "advert". */
  private static final class FakeServer implements Runnable {
    final ServerSocket socket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
    final List<JSONObject> saved = Collections.synchronizedList(new ArrayList<>());
    volatile boolean offline = false;
    volatile int previews = 0;
    volatile int inside = 0;
    volatile CountDownLatch hold;

    FakeServer() throws Exception { new Thread(this).start(); }
    String url() { return "http://127.0.0.1:" + socket.getLocalPort() + "/api/capture?k=x"; }
    void close() throws Exception { socket.close(); }

    @Override public void run() {
      while (!socket.isClosed()) {
        try { Socket c = socket.accept(); new Thread(() -> { try { serve(c); } catch (Exception ignored) { /* closed */ } }).start(); } catch (Exception e) { return; }
      }
    }

    private void serve(Socket c) throws Exception {
      try (Socket x = c) {
        InputStream in = x.getInputStream();
        StringBuilder head = new StringBuilder();
        int b;
        while (head.indexOf("\r\n\r\n") < 0 && (b = in.read()) >= 0) head.append((char) b);
        int len = 0;
        for (String l : head.toString().split("\r\n")) if (l.toLowerCase().startsWith("content-length:")) len = Integer.parseInt(l.substring(15).trim());
        byte[] body = new byte[len];
        for (int got = 0; got < len;) { int n = in.read(body, got, len - got); if (n < 0) break; got += n; }
        if (offline) return;
        JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
        JSONObject out = new JSONObject().put("ok", true);
        String text = req.optString("text");
        boolean ad = text.contains("ADVERT");
        if (head.toString().split("\r\n")[0].contains("q=preview")) {
          java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+),00 MDL la ([^.]+)").matcher(text);
          if (ad || !m.find()) out.put("payment", false).put("text", "Looks like an advert");
          else out.put("payment", true).put("amount", Long.parseLong(m.group(1)) * 100).put("currency", "MDL").put("note", m.group(2)).put("kind", "expense").put("category", "food").put("categoryName", "Food").put("account", "visa").put("accountName", "Visa").put("categories", new JSONArray()).put("accounts", new JSONArray());
          synchronized (this) { previews++; }
        } else {
          synchronized (this) { inside++; }
          CountDownLatch h = hold;
          if (h != null) h.await(5, TimeUnit.SECONDS);
          saved.add(req);
          out.put("saved", !ad).put("text", ad ? "Looks like an advert" : "✅ saved");
        }
        byte[] ans = out.toString().getBytes(StandardCharsets.UTF_8);
        x.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " + ans.length + "\r\n\r\n").getBytes());
        x.getOutputStream().write(ans);
        x.getOutputStream().flush();
      }
    }
  }
}
