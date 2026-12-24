package app.financehelper;

/** The number pad's typing: "120+45,5" (the same rules as js/padadd.js pressKey; the tests share one table). */
final class Pad {
  private Pad() {}
  private static final int MAX_WHOLE = 8;

  static String press(String t, String key) {
    if (key.equals("clear")) return "";
    if (key.equals("del")) return t.isEmpty() ? t : t.substring(0, t.length() - 1);
    String last = t.substring(t.lastIndexOf('+') + 1);
    if (key.equals("+")) return t.isEmpty() || t.endsWith("+") ? t : (t.endsWith(",") ? t.substring(0, t.length() - 1) : t) + "+";
    if (key.equals(",")) return last.contains(",") ? t : t + (last.isEmpty() ? "0" : "") + ",";
    if (!key.matches("\\d{1,2}")) return t;
    String out = t;
    for (char d : key.toCharArray()) {
      String n = out.substring(out.lastIndexOf('+') + 1);
      int c = n.indexOf(',');
      if (c >= 0) { if (n.length() - c - 1 < 2) out += d; continue; }
      if (n.equals("0")) { out = out.substring(0, out.length() - 1) + d; continue; }
      if (n.isEmpty() && key.equals("00")) return out;
      if (n.length() < MAX_WHOLE) out += d;
    }
    return out;
  }

  /** Its value in bani. */
  static long value(String t) {
    long sum = 0;
    for (String n : t.split("\\+")) {
      if (n.isEmpty()) continue;
      String[] p = n.split(",");
      String cents = p.length > 1 ? (p[1] + "00").substring(0, 2) : "00";
      sum += Long.parseLong(p[0]) * 100 + Long.parseLong(cents);
    }
    return sum;
  }
}
