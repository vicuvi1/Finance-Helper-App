package app.financehelper;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Add a record without opening the app (the widget's +, the quick settings tile): a number pad, your
 * usual categories, and one-tap repeats. What it offers comes from your server (js/padadd.js) and is
 * kept on the phone, so it opens at once and works without internet: a record is kept first, then sent.
 */
public class QuickAddActivity extends Activity {
  private static final int SHOWN = 7;
  private JSONObject offer;
  private String type = "expense";
  private String typed = "";
  private String cat = "";
  private boolean all = false;
  private TextView amount;
  private LinearLayout reps;
  private LinearLayout cats;
  private Spinner acc;
  private Spinner day;
  private EditText note;
  private Button save;
  private final List<String> accIds = new ArrayList<>();

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    if (new Store(this).capture().isEmpty()) { openApp(); return; } // not linked yet: the app itself
    offer = new Store(this).pad();
    build();
    if (saved != null) { type = saved.getString("type", type); typed = saved.getString("typed", ""); cat = saved.getString("cat", ""); note.setText(saved.getString("note", "")); }
    paint();
    // Fresh choices for next time; the first time they are shown as soon as they come.
    boolean first = offer.length() == 0;
    new Thread(() -> {
      if (!Capture.refreshPad(getApplicationContext()) || !first) return;
      runOnUiThread(() -> { if (!isFinishing()) { offer = new Store(this).pad(); paint(); } });
    }).start();
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    out.putString("type", type);
    out.putString("typed", typed);
    out.putString("cat", cat);
    if (note != null) out.putString("note", note.getText().toString());
  }

  private void openApp() {
    startActivity(new Intent(this, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("fh://open/add-" + type)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    finish();
  }

  // ---------- The window ----------

  private void build() {
    LinearLayout box = column();
    int pad = dp(16);
    box.setPadding(pad, pad, pad, pad);
    box.setBackground(round("#161A22", 20));

    // The top part scrolls when the phone is short or the keyboard is up; the keys always stay.
    LinearLayout top = column();
    LinearLayout types = row();
    types.addView(typeButton("Spent", "expense"), wide());
    types.addView(typeButton("Earned", "income"), wide());
    Button app = button("Open app", "#1C212B", "#8B93A3", 13);
    app.setOnClickListener((v) -> openApp());
    types.addView(app, wide());
    top.addView(types);

    amount = text("", 38, "#F2EEE6");
    amount.setGravity(Gravity.CENTER);
    amount.setMaxLines(1);
    amount.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
    top.addView(amount, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(60)));

    reps = row();
    HorizontalScrollView slide = new HorizontalScrollView(this);
    slide.setHorizontalScrollBarEnabled(false);
    slide.addView(reps);
    top.addView(slide);
    cats = column();
    top.addView(cats);

    note = new EditText(this);
    note.setHint("What for? (optional)");
    note.setTextColor(Color.parseColor("#F2EEE6"));
    note.setHintTextColor(Color.parseColor("#5C6372"));
    note.setTextSize(16);
    note.setSingleLine(true);
    note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
    note.addTextChangedListener(new android.text.TextWatcher() {
      @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { /* nothing */ }
      @Override public void onTextChanged(CharSequence s, int a, int b, int c) { /* nothing */ }
      @Override public void afterTextChanged(android.text.Editable s) { if (save != null) paintAmount(); }
    });
    top.addView(note);

    LinearLayout where = row();
    acc = new Spinner(this);
    acc.setContentDescription("Account");
    acc.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
      @Override public void onItemSelected(android.widget.AdapterView<?> p, View v, int i, long id) { paintAmount(); }
      @Override public void onNothingSelected(android.widget.AdapterView<?> p) { /* never empty */ }
    });
    day = new Spinner(this);
    day.setContentDescription("Day");
    day.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, new String[] { "Today", "Yesterday", "2 days ago", "3 days ago", "4 days ago", "5 days ago", "6 days ago" }));
    where.addView(acc, wide());
    where.addView(day, wide());
    top.addView(where);

    ScrollView scroll = new ScrollView(this);
    scroll.setVerticalScrollBarEnabled(false);
    scroll.addView(top);
    box.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

    String[][] keys = { { "1", "2", "3", "del" }, { "4", "5", "6", "+" }, { "7", "8", "9", "," } };
    for (String[] line : keys) {
      LinearLayout r = row();
      for (String k : line) r.addView(key(k), cell(1, 50));
      box.addView(r);
    }
    LinearLayout last = row();
    last.addView(key("0"), cell(1, 50));
    last.addView(key("00"), cell(1, 50));
    save = button("Save", "#E3B95F", "#17130A", 16);
    save.setOnClickListener((v) -> saveTyped());
    last.addView(save, cell(2, 50));
    box.addView(last);

    setContentView(box);
    getWindow().setLayout((int) (getResources().getDisplayMetrics().widthPixels * 0.96), ViewGroup.LayoutParams.WRAP_CONTENT);
    getWindow().setGravity(Gravity.BOTTOM);
  }

  private Button key(String k) {
    boolean digit = Character.isDigit(k.charAt(0));
    Button b = button(k.equals("del") ? "⌫" : k, digit ? "#262C38" : "#1C212B", digit ? "#F2EEE6" : "#E3B95F", 20);
    b.setTag("key:" + k);
    if (k.equals("del")) {
      b.setContentDescription("Delete");
      b.setOnLongClickListener((v) -> { typed = ""; paintAmount(); return true; });
    }
    b.setOnClickListener((v) -> {
      v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
      typed = Pad.press(typed, k);
      paintAmount();
    });
    return b;
  }

  private Button typeButton(String words, String t) {
    Button b = button(words, "#1C212B", "#8B93A3", 14);
    b.setTag("type:" + t);
    b.setOnClickListener((v) -> { if (!type.equals(t)) { type = t; cat = ""; all = false; paint(); } });
    return b;
  }

  // ---------- What it shows ----------

  private JSONObject side() { JSONObject s = offer.optJSONObject(type); return s == null ? new JSONObject() : s; }

  private void paint() {
    for (String t : new String[] { "expense", "income" }) {
      Button b = getWindow().getDecorView().findViewWithTag("type:" + t);
      boolean on = t.equals(type);
      b.setBackground(round(on ? "#262C38" : "#1C212B", 12));
      b.setTextColor(Color.parseColor(on ? "#E3B95F" : "#8B93A3"));
      b.setSelected(on);
    }
    reps.removeAllViews();
    JSONArray r = offer.optJSONArray("repeats");
    for (int i = 0; r != null && i < r.length() && reps.getChildCount() < 8; i++) {
      JSONObject x = r.optJSONObject(i);
      if (x == null || !type.equals(x.optString("type"))) continue;
      Button b = button((x.optString("emoji") + " " + x.optString("name") + "  " + Ask.money(x.optLong("amount"), x.optString("currency"))).trim(), "#1C212B", "#F2EEE6", 13);
      b.setTag("rep:" + i);
      b.setPadding(dp(14), 0, dp(14), 0);
      b.setOnClickListener((v) -> send(x.optLong("amount"), x.optString("currency"), x.optString("category"), x.optString("account"), x.optString("note")));
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44));
      lp.setMargins(0, 0, dp(6), dp(6));
      reps.addView(b, lp);
    }
    int chosen = Math.max(0, acc.getSelectedItemPosition());
    accIds.clear();
    List<String> names = new ArrayList<>();
    JSONArray a = offer.optJSONArray("accounts");
    for (int i = 0; a != null && i < a.length(); i++) { accIds.add(a.optJSONObject(i).optString("id")); names.add(a.optJSONObject(i).optString("name")); }
    acc.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, names));
    if (chosen < names.size()) acc.setSelection(chosen);
    acc.setVisibility(names.isEmpty() ? View.GONE : View.VISIBLE);
    pickAccount(side().optString("account"));
    note.setHint(type.equals("income") ? "From what? (optional)" : "What for? (optional)");
    paintCats();
    paintAmount();
  }

  private void paintCats() {
    cats.removeAllViews();
    List<JSONObject> list = new ArrayList<>();
    JSONArray c = side().optJSONArray("categories");
    for (int i = 0; c != null && i < c.length(); i++) list.add(c.optJSONObject(i));
    List<JSONObject> show = all || list.size() <= SHOWN + 1 ? list : new ArrayList<>(list.subList(0, SHOWN));
    boolean seen = cat.isEmpty();
    for (JSONObject x : show) seen |= x.optString("id").equals(cat);
    if (!seen) for (JSONObject x : list) if (x.optString("id").equals(cat)) show.set(show.size() - 1, x); // picked under More: stays in sight
    LinearLayout line = null;
    int n = show.size() < list.size() ? show.size() + 1 : show.size();
    for (int i = 0; i < n; i++) {
      if (i % 4 == 0) { line = row(); cats.addView(line); }
      Button b;
      if (i < show.size()) {
        JSONObject x = show.get(i);
        String id = x.optString("id");
        boolean on = id.equals(cat);
        b = button((x.optString("emoji").isEmpty() ? "•" : x.optString("emoji")) + "\n" + x.optString("name"), on ? "#3A3322" : "#1C212B", on ? "#E3B95F" : "#F2EEE6", 12);
        b.setTag("cat:" + id);
        b.setSelected(on);
        b.setOnClickListener((v) -> {
          cat = on ? "" : id;
          all = false;
          pickAccount(on ? side().optString("account") : x.optString("account"));
          paintCats();
          paintAmount();
        });
      } else {
        b = button("⋯\nMore", "#1C212B", "#8B93A3", 12);
        b.setTag("more");
        b.setOnClickListener((v) -> { all = true; paintCats(); });
      }
      b.setSingleLine(false);
      b.setMaxLines(2);
      b.setEllipsize(TextUtils.TruncateAt.END);
      line.addView(b, cell(1, 56));
    }
    // The last row's buttons keep the size of the others.
    for (int i = n; line != null && i % 4 != 0; i++) line.addView(new View(this), cell(1, 56));
  }

  private void pickAccount(String id) { int i = accIds.indexOf(id); if (i >= 0) acc.setSelection(i); }

  private String currency() {
    JSONArray a = offer.optJSONArray("accounts");
    int i = acc.getSelectedItemPosition();
    return a != null && i >= 0 && i < a.length() ? a.optJSONObject(i).optString("currency") : offer.optString("currency", "");
  }

  private void paintAmount() {
    long v = Pad.value(typed);
    amount.setText((typed.isEmpty() ? "0" : typed) + (typed.contains("+") && v > 0 ? "  = " + Ask.money(v, currency()) : " " + currency()));
    amount.setTextSize(typed.length() > 9 ? 24 : 38);
    amount.setTextColor(Color.parseColor(typed.isEmpty() ? "#8B93A3" : "#F2EEE6"));
    save.setText(cat.isEmpty() && !typed.isEmpty() && note.getText().toString().trim().isEmpty() ? "Save as Other" : "Save");
  }

  // ---------- Saving ----------

  private void saveTyped() {
    long v = Pad.value(typed);
    if (v <= 0) { Toast.makeText(this, "Type an amount first", Toast.LENGTH_SHORT).show(); return; }
    int i = acc.getSelectedItemPosition();
    send(v, currency(), cat, i >= 0 && i < accIds.size() ? accIds.get(i) : "", note.getText().toString().trim());
  }

  private boolean sent = false;
  private void send(long bani, String currency, String category, String account, String what) {
    if (sent) return; // a second tap while it closes
    sent = true;
    Context ctx = getApplicationContext();
    String json;
    try {
      json = new JSONObject().put("op", "add").put("type", type).put("amount", bani).put("currency", currency).put("category", category)
        .put("account", account).put("note", what).put("back", Math.max(0, day.getSelectedItemPosition())).put("at", System.currentTimeMillis()).toString();
    } catch (Exception e) { sent = false; return; }
    Capture.keep(ctx, json); // on the phone before the window closes
    finish();
    new Thread(() -> {
      String r = Capture.sendKept(ctx, json);
      new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(ctx, r == null ? "No internet: saved on the phone, sent as soon as it's back" : r.split("\n")[0], Toast.LENGTH_SHORT).show());
    }).start();
  }

  // ---------- Small helpers ----------

  private LinearLayout column() { LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); return l; }
  private LinearLayout row() { LinearLayout l = new LinearLayout(this); l.setBaselineAligned(false); return l; }
  private LinearLayout.LayoutParams wide() { return cell(1, 44); }
  private LinearLayout.LayoutParams cell(int weight, int height) {
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(height), weight);
    lp.setMargins(dp(3), dp(3), dp(3), dp(3));
    return lp;
  }
  private TextView text(String s, int size, String color) {
    TextView t = new TextView(this);
    t.setText(s);
    t.setTextSize(size);
    t.setTextColor(Color.parseColor(color));
    return t;
  }
  private Button button(String s, String bg, String color, int size) {
    Button b = new Button(this);
    b.setText(s);
    b.setAllCaps(false);
    b.setTextSize(size);
    b.setTextColor(Color.parseColor(color));
    b.setBackground(round(bg, 12));
    b.setPadding(dp(4), 0, dp(4), 0);
    b.setMinWidth(0);
    b.setMinimumWidth(0);
    b.setMinHeight(0);
    b.setMinimumHeight(0);
    b.setStateListAnimator(null);
    return b;
  }
  private GradientDrawable round(String color, int radius) {
    GradientDrawable d = new GradientDrawable();
    d.setColor(Color.parseColor(color));
    d.setCornerRadius(dp(radius));
    return d;
  }
  private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
