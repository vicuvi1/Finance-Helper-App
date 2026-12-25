MY APP: [write here what you want, for example: "a habit tracker with today, calendar and statistics"]
MAIN COLOUR: [mint #7de2a9, or gold #ecc987, sky #8ecbf5, violet #c0b0fa, or your own]
PAGES: [list them, or write "you choose, 4 to 6 pages"]
BUILT WITH: [plain HTML/CSS/JS in one file, or React, Vue, Electron, "keep what my project already uses"]

You are a senior product designer and front-end engineer. Build MY APP in the exact visual style below. The style is fixed; the content is mine. Everything must work: every menu item opens a real page, every button, switch, slider, filter and form does something. Use believable sample data whose totals add up, and keep what I add after a reload. If this is an existing project, change only the look and motion and keep every feature and all data logic.

# 1. The feeling

A dark, calm, expensive glass dashboard. Picture a dim room at night with soft light falling through tall windows, and one big sheet of frosted glass in front of it. The whole app is printed on that glass. You see blurred vertical shafts of light and a faint warm glow through every surface. On this near-black, slightly tinted ground there is ONE bright colour, used only for: the selected item, the main button, chart data, and good numbers. Everything else is white at different strengths. It is quiet when still, and fluid when it moves.

It must NOT look like: flat dark mode with grey cards, neon cyberpunk, purple gradients, thick borders, glowing outlines on everything, emoji icons, or tiny capital labels.

# 2. Colours and tokens (use these exactly)

```css
:root {
  color-scheme: dark;
  --accent: #7de2a9;   /* MAIN COLOUR goes here; everything below follows it */
  --accent-hi: color-mix(in oklab, var(--accent) 86%, #fff);
  --accent-lo: color-mix(in oklab, var(--accent) 74%, #08130d);
  --on-accent: color-mix(in oklab, var(--accent) 16%, #04120a);  /* text on the bright colour: almost black */
  --ground: color-mix(in oklab, var(--accent) 5%, #050806);      /* the page, nearly black, tinted */
  --ground-2: color-mix(in oklab, var(--accent) 11%, #0a100c);
  --ink: #f3f8f4;                      /* titles and figures */
  --ink-2: rgb(236 246 239 / .76);     /* subtitles, labels, axis text */
  --line: rgb(226 244 232 / .11);      /* hairlines */
  --edge: rgb(226 244 232 / .24);      /* the lit edge of glass */
  --fill: rgb(226 244 232 / .06);      /* small tiles, quiet buttons */
  --fill-2: rgb(226 244 232 / .10);    /* hover, empty chart tracks */
  --well: rgb(3 9 5 / .52);            /* sunken things: search box, inputs, sidebar box */
  --panel: linear-gradient(155deg, rgb(5 14 8 / .30), rgb(4 11 7 / .55));
  /* extra chart colours, all soft, never neon */
  --sage: #b4cf9f; --teal: #5acab3; --sky: #a3bfe6; --warn: #f0c674; --rose: #e8a083;
  --out: cubic-bezier(.165, .84, .44, 1);   /* almost all motion */
  --in-out: cubic-bezier(.87, 0, .13, 1);
}
```

Meaning of colour: accent = selected, positive, income, done. --warn (soft amber) = due soon, bills. --rose = over the limit, problem. Outgoing or secondary data is grey (#8b958e to #6e7a73), never red.

# 3. The room and the glass

Three layers, back to front:

1. The room: a fixed full-screen layer behind everything. Use a dark, desaturated photo of a room or forest if I give you one, otherwise paint it:
```css
.room { position: fixed; inset: 0; z-index: -1; background: var(--ground); }
.room::before { content: ""; position: absolute; inset: 0; background:
  linear-gradient(90deg, transparent 13%, rgb(222 238 224 / .42) 14% 19.5%, transparent 20.5%),
  linear-gradient(90deg, transparent 28%, rgb(222 238 224 / .54) 30% 35.5%, transparent 38%) 0 0 / 100% 62% no-repeat,
  radial-gradient(24% 26% at 62% 21%, rgb(150 118 58 / .34), transparent),
  radial-gradient(15% 26% at 85% 36%, rgb(222 238 224 / .36), transparent),
  radial-gradient(34% 20% at 44% 94%, rgb(222 238 224 / .38), transparent); }
```
2. The window: ONE big glass sheet holding the whole app, 20px away from the screen edges, radius 26px.
```css
.window { background: color-mix(in oklab, var(--ground-2) 62%, transparent); backdrop-filter: blur(34px) saturate(1.25);
  border-radius: 26px; box-shadow: 0 30px 80px rgb(0 0 0 / .55); }
```
This is the only element with backdrop-filter (plus dialogs). Never blur every card: it is slow.
Under 900px wide, remove backdrop-filter from the window and put `filter: blur(34px)` on .room::before instead. Otherwise the fixed menu bar gets stuck at the end of the page.

3. Panels on the glass: radius 18px, padding 20px, `background: var(--panel)`, no shadow. They are see-through, so the light shafts run across them.

The glass edge is what makes it look real. The window and every panel get a 1px gradient hairline that is brightest at the top left and almost disappears at the bottom right:
```css
.glass-edge { position: relative; }  /* skip this line on anything already fixed or absolute */
.glass-edge::after { content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
  background: linear-gradient(150deg, var(--edge), var(--line) 34%, rgb(226 244 232 / .03) 70%, var(--line));
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); }
```

# 4. Type

Font: Urbanist (Google Fonts, or bundled), fallback Outfit, system-ui. Base 14px, weight 500, line-height 1.4. Tabular numbers for all figures. Sentence case everywhere.

| Use | Size | Weight |
|---|---|---|
| Page title | 36px, line-height 1.16, letter-spacing -.012em | 500 |
| Hero figure (balance, score) | 45px, letter-spacing -.02em | 500 |
| Key figure in a tinted card | 24px | 500 |
| App name | 20px | 600 |
| Panel title | 15px | 600 |
| Menu, body, buttons | 14px | 500, buttons 600 |
| Subtitles, notes, legends | 13px in --ink-2 | 500 |
| Axis text, small labels | 12px in --ink-2, never smaller | 500 |

Every panel starts the same way: a title (15px, white) with a one-line plain subtitle under it (13px, --ink-2), and at the right a small control or link.

# 5. Layout (design at 1440px wide first)

- Sidebar 250px, padding 16px 14px, a 1px --line at its right. From the top: a 40px logo tile (radius 11px, accent gradient, dark icon) with the app name and a small second line; the menu; at the bottom a sunken box (--well, radius 14px) with the ONE number that matters most today, 22px in accent, and one line explaining it; then the user row with a 38px pale round avatar.
- Menu items: 45px high, 2px apart, radius 14px, padding 0 14px, an 18px line icon (stroke 1.7, round ends), 14px gap, label. Count badges: 20px round, accent text on 20% accent. A hairline separates the last items. Hover: --fill.
- Top bar 74px high, content on the right: a search field (424px wide, 44px high, fully round, --well, with a Ctrl K hint that works), a round 44px accent button with + for the main "add" action, then round 44px quiet buttons.
- Page heading: optional small date line (13px), title, subtitle; on the right one quiet button and one accent button. Buttons are 42px high, radius 13px, padding 0 18px, icon + text. Only ONE accent button per area. Accent buttons use linear-gradient(100deg, var(--accent-hi), var(--accent)) with --on-accent text.
- Main area padding 27px. Panels sit on a 12-column grid with 18px gaps. Good splits: 5/7, 7/5, 6/6, 3/3/3/3. Only the main area scrolls.
- The home page: a greeting as the title ("Good morning, Alex") and one useful sentence about today; on the left a tall panel with ONE real-looking, touchable object from the subject (for money a stack of bank cards; otherwise a book, a ticket, a plant, a cassette, a workout ring: choose what fits MY APP); on the right the hero figure with small tiles and a line chart, and under the hero figure a bar chart that is cut by the bottom edge so people scroll. Keep the line chart about 160px tall, so the tops of the bars already show at 1440x800.

# 6. Components

- Small tiles: --fill, radius 12px, padding 10px 12px, 12px label over a 15px semibold value, in a row with 7px gaps.
- Tinted key-figure cards (row of 4, 131px high, radius 18px): background linear-gradient(105deg, 26% of a colour, 13% of the same colour), both mixed with transparent, a different soft colour each (accent, teal, warn, sky; swap out the one closest to the accent), glass edge, icon + label, 24px figure, bottom row with a short note and an 88×30px sparkline.
- Segmented control: --fill box, radius 12px, 4px padding, 30px high options at 13px; the selected one is an accent pill with radius 9px and dark text that slides.
- Tabs: text on a full-width hairline with a 2px accent underline that slides.
- Switch: 44×26px. Off: --fill-2 track with a white knob. On: accent track with a DARK knob.
- Slider: 6px track, accent to the left of a 22px white knob, live value at the top right.
- Setting row: bold label, a 13px explanation, switch at the right, hairline under it.
- List row: a 38px rounded square (radius 12px, 18% tint, first letter or icon), name over category and date, amount right-aligned; positive ones in accent with a plus.
- Status chip: 24px high, round, accent text on 20% accent.
- Inputs: 44px high, 16px text, --well, radius 12px, 1px --line, accent ring when focused.
- Dialog: 420px, radius 22px, glass, background dimmed to 55%; appears by rising 16px and scaling from .97 in .4s.
- Message after an action: a small solid --ground-2 pill at the bottom centre for about 3 seconds, with Undo when something was deleted.
- Empty state: dashed hairline box, one bold sentence, one helpful line, one button.
- Stacked objects (cards): the front one plus two behind it, each 17px higher and 3.4% smaller. Drag the front one sideways to throw it to the back, tap to flip it in 3D (.7s), round arrow buttons and a dot indicator whose active dot is a 19px dash. The card face is a diagonal gradient from the accent (82%) into a dark shade of the same accent (34%), with one soft diagonal band of light across it.

# 7. Charts (draw them yourself with HTML or SVG)

- Bars: thin 14px bars with round tops, in pairs 4px apart (accent for the main value, grey for the second). Behind every bar a full-height faint track, so empty space looks designed. The current period has an accent-outlined track, a bold label and an always-visible dark tooltip; hovering another bar moves the tooltip there.
- Line: 2.2px accent line, round joins, area under it fading from 34% accent to nothing. The future is a dotted light line after a "Today" label on a thin vertical line, with 9px dots for events (accent = good, amber = due). Hover shows a guide line, a dot and a dark tooltip.
- Horizontal bars: 32px rows of name, 10px track, value. Each category has its own soft colour. A fainter bar behind shows the previous period.
- Ring: 132px, 13px thick, round ends, percentage (21px) and one word in the middle.
- Heat grid: weekdays × 12 weeks, 24px cells, radius 5px, 4px gaps, accent mixed in by strength.
- Gridlines dotted and barely visible, 4 or 5 axis labels, legend as one line of small dots with the totals next to them.

# 8. Motion (this is half of the style; follow the numbers)

A. The stretching pill, used in the menu, segmented controls and tabs. The selected background is ONE element that travels between items. Its leading edge moves first and fast, its trailing edge follows late, so it stretches over both items and then snaps shut:
- leading edge .36s with --out, trailing edge .55s with --in-out, both starting together
- moving down or right: the bottom/right edge leads; moving up or left: the top/left edge leads
- technique: lay an exact copy of the whole menu in "selected" colours (accent background, dark text, aria-hidden, no pointer events) on top of it, and clip it to the selected item. Labels then change colour exactly at the pill's edge:
```css
@property --t { syntax: "<length>"; inherits: false; initial-value: 0px; }
@property --b { syntax: "<length>"; inherits: false; initial-value: 0px; }
.pill { position: absolute; inset: 0; pointer-events: none; clip-path: inset(var(--t) 0 var(--b) 0 round 14px); }
.pill.down { transition: --b .36s var(--out), --t .55s var(--in-out); }
.pill.up   { transition: --t .36s var(--out), --b .55s var(--in-out); }
```
  JavaScript sets --t to the item's offsetTop and --b to the container height minus the item's bottom. For horizontal controls do the same with left and right. The copy must be position: absolute, exactly over the original. No animation on first load or on window resize.

B. Changing page. Sidebar and top bar never move. Old page out in about .2s: heading first, then panels 18ms apart, each .15s ease-in to opacity 0, 6px to the left, blur 8px. Then the new page:
- the subtitle, buttons and tabs are there at once
- the title rises letter by letter: each letter sits in its own overflow-hidden box and slides up from 105%, .48s --out, 24ms between letters (keep the full title in aria-label). Give each box .12em bottom padding so g, p and y are not cut, and keep each word in a no-wrap box
- panels arrive in reading order, 70ms apart: from opacity 0, 14px lower, scale .985, blur 9px, to normal in .56s --out. Rows inside a settings panel follow the same way.

C. Data comes alive together with its panel:
- figures count up from 0 in 1.05s, ease 1-(1-t)^4, always the final width (tabular numbers)
- bars grow from the bottom, .85s --out, 24ms apart from left to right; horizontal bars .9s, 60ms apart
- the line draws itself left to right in 1s, then its area fades in; the ring sweeps in .95s
- the stacked cards fan in from 50px below, tilted 5 degrees and rotated back 24 degrees, 90ms apart, .72s
- changing a filter replays only that chart, not the page

D. Touch: buttons shrink to .965 while pressed. Hover changes only the background, .2s. Nothing loops, bounces or floats when idle.

E. A fast second click must win: cancel the running page change, never queue it. With prefers-reduced-motion everything is shown at once, final values included.

Use the Web Animations API or CSS (or GSAP/Motion if the project already has it).

# 9. Phone and accessibility

- Under 900px: no window frame. The sidebar becomes a floating bar at the bottom (10px from the edges, radius 22px, icon over a 12px label, at most 5 or 6 items) with the same stretching pill, now horizontal. Panels go to one column, key-figure cards to two. Page title 32px, panel padding 16px. Hide the sidebar's number box and user row. No sideways scrolling at 390px, and the menu bar is always on the screen.
- Touch targets at least 42px (44px on a phone). Real buttons, labels on icon buttons, visible accent focus ring, full keyboard use (arrows change cards, Esc closes, Enter confirms).
- Text contrast at least 4.5:1, also where a light shaft passes behind it.
- With prefers-reduced-transparency use solid --ground-2 instead of glass.

# 10. Words

Short, plain, friendly sentences that say something useful: "One bill goes out before payday", "$120 left of $700". Never lorem ipsum, never slogans. Use my app's name and content, not names from other products.

# 11. Before you say it is finished, check

1. At 1440×800 the first screen has one hero figure, one object and one chart, with no empty hole.
2. The light shafts are visible through the sidebar and panels, and the panel edges are lit at the top left.
3. Only one strong colour is on the screen, in few places.
4. Click quickly through all menu items: the pill stretches in the right direction, no page gets stuck half faded, no console errors.
5. Every control works and every page exists. Totals match their parts.
6. It works at 390px wide without sideways scrolling, and with reduced motion.

If you can take screenshots, compare them with this list and fix what differs. Give me the complete finished code, not a sketch and not "the rest stays the same".
