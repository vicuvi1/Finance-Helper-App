package app.financehelper;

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

/** The least a capture server can do: previews, saves (with `said`), "advert", Undo, Change, Paid. */
final class FakeServer implements Runnable {
  final ServerSocket socket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
  final List<JSONObject> saved = Collections.synchronizedList(new ArrayList<>());
  volatile boolean offline = false;
  volatile JSONArray categories = new JSONArray();
  volatile JSONObject warn;
  volatile JSONObject pad;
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
      if (head.toString().split("\r\n")[0].contains("q=pad")) out.put("pad", pad);
      else if (head.toString().split("\r\n")[0].contains("q=preview")) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+),00 MDL la ([^.]+)").matcher(text);
        if (ad || !m.find()) out.put("payment", false).put("text", "Looks like an advert");
        else out.put("payment", true).put("amount", Long.parseLong(m.group(1)) * 100).put("currency", "MDL").put("note", m.group(2)).put("kind", "expense").put("category", "food").put("categoryName", "Food").put("account", "visa").put("accountName", "Visa").put("categories", categories).put("accounts", new JSONArray());
        synchronized (this) { previews++; }
      } else {
        synchronized (this) { inside++; }
        CountDownLatch h = hold;
        if (h != null) h.await(5, TimeUnit.SECONDS);
        saved.add(req);
        String op = req.optString("op");
        if (op.equals("undo")) out.put("saved", false).put("undone", true).put("text", "↩️ Removed: 10 MDL");
        else if (op.equals("paid") && req.getString("rule").equals("gone")) out.put("saved", false).put("text", "That bill is no longer in your plan.");
        else {
          out.put("saved", !ad).put("text", ad ? "Looks like an advert" : "✅ saved");
          if (!ad) out.put("said", new JSONObject().put("id", "ph-" + saved.size()).put("title", "✅ 10 MDL · SHOP").put("body", "Food · 295 MDL left today").put("big", "Food · Visa\n295 MDL left today").put("warn", warn == null ? JSONObject.NULL : warn).put("undo", true).put("change", true).put("amount", 1000).put("currency", "MDL").put("note", "SHOP").put("category", "food").put("account", "visa").put("categories", categories).put("accounts", new JSONArray()));
        }
      }
      byte[] ans = out.toString().getBytes(StandardCharsets.UTF_8);
      x.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " + ans.length + "\r\n\r\n").getBytes());
      x.getOutputStream().write(ans);
      x.getOutputStream().flush();
    }
  }
}
