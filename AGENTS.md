# Finance Helper: rules for every coding agent

Read by Codex and Antigravity (AGENTS.md) and by Claude Code (CLAUDE.md
imports this file). The owner runs several agents on this repo at once,
often from Orca (one git worktree per agent), so these rules are shared.

Personal finance app for one user (MDL, Moldova). Plain HTML/CSS/JS, no build
step, no dependencies for the web app. All math is in `js/model.js` (pure,
tested); `js/app.js` only renders and handles taps.

## Privacy: this repo is PUBLIC
- Never commit the owner's real financial data: no real amounts, notes,
  names, account numbers or screenshots of real data. Real data lives only on
  the owner's devices (and their own Google Drive once sync exists). Use
  made-up data for fixtures, tests, docs and the live preview.

## Working together (several agents, one repo)
- The default branch is `claude/wizardly-mccarthy-wy4oey`. Pushing a new
  version there publishes a release to the owner's installed app.
- Work in your own branch or worktree; merge into the default branch only
  when tests pass. Keep each change small and focused (one feature or fix).
- **Before you push or merge: pull the default branch first**, rebase or
  merge, and run the tests again. Never force-push the default branch.
- **Version numbers:** bump `version` in `package.json`, `package-lock.json`, `sw.js` (`CACHE`)
  and `js/version.js` *in the same commit that lands on the default branch*,
  to one minor above the version already there after pulling (1.49.0 →
  1.50.0; a fix may use the patch number). Never reuse a number: a version
  that was already released publishes nothing.
- Don't redo or undo another agent's recent work without a reason; read
  `git log` first. If two changes touch the same screen, keep both.
- Write commit messages that say what changed for the owner, in plain words.

## Who owns what (one area per agent)
The owner runs Claude Code, Codex and Antigravity side by side. Each has an
area; stay in yours. Role notes: `.agents/agents/*.md`.
- **Claude Code**: features the owner asks for end to end, the Telegram bot
  (`electron/telegram.cjs`, `js/telegram.js`, `js/screens/telegram.js`),
  the bot server (`server/`) and Google relay, desktop (`electron/`), sync and
  backups, CI and end-to-end tests, and releases.
- **Codex**: the money math and its correctness: `js/model.js`,
  `js/safespend.js`, `js/payyourself.js`, `js/forecast.js`, `js/fx.js`,
  `js/calc.js`, and security (`js/store.js`, encryption, secrets). Reviews
  any change to those files and keeps them pure and tested.
- **Antigravity**: how it looks: `css/app.css`, themes, layout of screens,
  Settings → Extras. Never changes numbers or math.
Rules that keep three agents from tripping over each other:
- One task per agent at a time. Finish it (tests green, pushed, released)
  before starting the next.
- A change outside your area stays as small as possible and says so in the
  commit message ("also touches js/model.js: …") so the owner of that area can
  check it.
- Nothing new on Home or in the sidebar unless the owner asked for it; new
  nice-to-haves go to Settings → Extras.
- Never merge or push with red tests or red CI. If you break a test you
  don't own, fix it or revert your change.
- Screenshots and scratch files never go in the repo (use a temp folder).
- If your push is rejected because someone pushed first: pull, take the next
  free version number, run the tests again, push.

- **Commit and push after every change**, one focused commit each, so any
  step can be rolled back. Run `npm test` (and `npm run e2e` for UI
  changes) before each push.
- The owner works on the **desktop** app: check and screenshot changes at
  desktop width (1280–1440px) first, then make sure phone width still works.

- **Releases**: raising `version` in `package.json` AND `js/version.js`
  (a test keeps them equal) and pushing to the default branch publishes a
  GitHub Release automatically (`.github/workflows/desktop.yml`). Installed
  desktop apps offer it under Settings → About & updates. Bump the version
  whenever a change should reach the owner's installed app.

## Where the code comes from (since 1.84.0)
- **Life System (MEGA) is frozen since 2026-11-19 (owner's decision): this repo is the only Money
  app.** The files once copied from MEGA are now this repo's own: edit them directly. Don't run
  `npm run sync-from-mega` any more (it would undo those edits). The notes below are history.
- The web app (index.html, css/, js/, sw.js, icons/, fonts/) is the Money app of the Life System
  monorepo (vicuvi1/mega-system, `src/renderer/public/apps/finance/`), copied with
  `npm run sync-from-mega` (`scripts/sync-from-mega.mjs` + `scripts/port-mega-tests.mjs`). The
  copied commit is in `docs/MEGA_SYNC.json`. Read `docs/HANDOFF.md` first.
- Standalone-only code lives in files MEGA doesn't have: `js/standalone.js`, `js/cloud.js`,
  `js/parts.js`, `js/lifeimport.js`, `js/notifier.js`, `api/money.mjs`, `api/_money.mjs`, plus the
  standalone-owned `js/screens/updates.js` and `js/version.js`. Hooks into copied files are the
  patches in `scripts/standalone-patches.mjs` (re-applied after every copy). Fix a copied file
  either in MEGA or with a patch, never by hand only (the next copy would undo it).
- Web app + server live on the Vercel project **finance** (address mega-system-ten.vercel.app, kept
  so the apps and the bot webhook keep working), connected to this repo: every push to the default
  branch deploys production by itself. If the web app ever lags the releases, check Vercel → finance
  → Settings → Git first (it was disconnected Dec 3 – Dec 5, 2026). GitHub Pages is not used.
- Server (Vercel, `vercel.json`): `api/login.mjs`, `api/db.mjs` and their `_*.mjs` helpers are
  MEGA's, copied as they are (PIN only on the server in `sys_auth`, no default PIN, wrong-PIN
  limits, `/api/db` refuses `sys_*` tables, PRAGMA/ATTACH, a database hiccup is a 503, never a
  sign-out). `api/money.mjs` is Money's sync. `api/telegram.mjs` + `api/_tgbot.mjs` is the always-on bot
  (Telegram webhook with a secret header; only your chat; records `tg-<update id>` go into the
  synced copy through `pushCopy`; Undo = deletion marker; token MONEY_BOT_TOKEN or
  FINANCE_BOT_TOKEN, chat MONEY_CHAT_ID or TELEGRAM_CHAT_ID; on/off from Settings → Telegram &
  Binance; the desktop's own reader disconnects while it is on). It answers plain-word questions without AI
  (`js/botask.js`: periods/subjects in EN/RO/RU, follow-ups via `sys_bot_ctx`), takes several records per
  message (`tg-<id>-<n>`, Undo all) and reminders (`sys_bot_reminders`, sent with the morning job). At most 12 functions (Hobby); now 8 (login, db, money, telegram, cron, calendar, capture, ai).
  `api/capture.mjs` takes payments from the phone (iPhone Shortcuts on Apple Pay, Android MacroDroid
  forwarding the bank's notification/SMS) with a secret link; `js/phonepay.js` reads them (tested), ids `ph-…`.
- Money's server copy keeps Life System's exact format (`settings.app_sync_finance` =
  `{savedAt, editedAt, data}`, big copies as a manifest + `setting_parts`, js/parts.js): never
  change how pieces are named (tests/parts.test.js pins Life's values).
- Tests from MEGA are in `tests/mega/*.test.ts` (run by `npm test` with Node's type stripping and
  `tests/mega/_vitest.js`); don't edit them by hand, re-port them.

## Conventions
- Money is integer bani (1 MDL = 100). Format with `formatMoney`, parse user
  input with `evalAmount` (supports `120+45`).
- Dates are `YYYY-MM-DD` strings, months `YYYY-MM`. No `Date` math in local time.
- Colors only through the CSS tokens in `css/app.css`, defined for light and dark.
- Look B "Midnight premium" (the owner's pick): dark by default (light in Settings), champagne
  gold accent, Fraunces (`--display`, bundled in `fonts/`) for page titles and big figures,
  Geist for text. Home's top: month headline, then the hero `safeCard` (Safe to spend today, the
  last 7 days against the daily share, and a fanned `wallet` of the spending cards on wide screens),
  `payCard`, `homeStrip`. Design v2 (end of `css/app.css`): sentence-case labels, soft depth
  instead of outlines, the sidebar is just the menu. Line charts (`lineChart`) are smooth
  (monotone, never overshoot), with a gradient, a hover guide and plain words ("Estimated").
  Extra themes Ocean / Forest / Paper (`settings.theme`) set `data-design` and override tokens.
- Safe to spend today: `js/safespend.js` (pure, tested): spending money (`spendingIds` in forecast.js: your
  pick `settings.spendFrom`, else cards+cash that aren't savings/crypto/business plus any account ≥20% of
  everyday spending comes from; never the Pay-yourself buffer) minus bills
  before the next recurring income (else the 1st) minus this month's savings plan not yet moved
  to savings, over the days left. Home `safeCard`, bot `safeLine` in expense replies and /today.
  Bills (`isBillCategory`: category `bill` flag, else Home & bills / Subscriptions / rent-like
  names) don't count as today's spending; logging one offers "Make it monthly" (`offerMonthlyBill`).
- Spending limit (optional): `settings.limit = {on, amount}` per month for everyday spending
  (`isEveryday`: not bills, repeating, loans or work costs). `limitStatus` gives spent/left/perDay
  for the days left in the month (today included); `safeToSpend` uses the smaller of the limit's
  and the money's daily share (`byLimit`). Sheet `openLimitSheet` (hero row, Settings → General),
  bot `/limit 8000`, `/limit`, `/limit off`. Tests: `tests/limit.test.js`.
- Home's verdict and "Do this next": `js/nextsteps.js` (pure, tested). `verdict()` is the page title
  ("A good month so far") and one line under it; `nextSteps()` gives up to 3 steps (salary due, bills,
  late invoice, limit pace, savings to move, recap ready, nothing logged, USD high, goal near, limit
  suggestion, backup), each with one action; "Later" hides that exact step until tomorrow
  (`meta.stepsHidden`). Add new nudges there, not as new Home cards.
- Month recap: numbers in `js/recap.js` (pure, tested), the full-screen story in `js/screens/recap.js`
  (auto-advancing slides, hold/Space pauses, ←/→, Esc). Opens from a Home step (days 1–7, until seen:
  `meta.recapSeen`) and Reports; the bot answers `/recap` and sends last month's on the 1st.
- Jars: for the running month `jarStatus(state, key, today)` budgets on `expectedIncome` (regular
  incomes or the last 3 months' average, the larger) until real income passes it. Work-cost
  categories were moved once to "Business, outside the jars" (`moveWorkCostsOutOfJars`).
- Work vs personal: `personalMonth(state, key)` (model.js) splits a month into the work (income in
  work categories `isWorkIncome`, costs = categories outside the jars `isWorkCost`, profit) and
  you (`personalIncome`, `personalSpent`, `kept`). Home's strip and the jars use the personal side.
- Pay yourself: `js/payyourself.js` (pure, tested). `settings.pay = {on, buffer, to, amount, day,
  auto}`; the salary is a transfer with `salary: 'YYYY-MM'`. With it on, the buffer isn't
  spending money, payday = salary day, and saving happens in the buffer (Safe to spend keeps no
  savings plan back). Home `payCard` shows the salary and the buffer runway ("covers 3.4 months").
- Calm by default: Home answers three questions first (can I spend today, how is my month, how
  safe am I). Optional things (moving backgrounds, wallpapers, sounds, music) live in Settings →
  Extras (`cards.extras`), start off for new installs, and never take sidebar space (the music
  player shows there only while playing). Put new nice-to-haves there, not on Home.
- No `alert`/`confirm`/`prompt`: confirmations are bottom sheets.
- New app files go in `sw.js` `SHELL` (offline), `build.files` in
  `package.json` (desktop) and `scripts/build-preview.mjs` if outside css/js/icons.
- Desktop: `electron/main.cjs` serves the app from `app://finance`.
  `npm run desktop` to run, `npm run dist` to package. CI builds installers
  (`.github/workflows/desktop.yml`).
- Log screen: Sheet / Table / Calendar / List (`js/sheetview.js`, `js/logviews.js`), newest first:
  today is the first row of every view (the Sheet keeps an empty row on top of today and folds the
  days ahead behind one row, `sheetOrder`). One bar on top (`logBar`: month, totals, "To check" from
  `js/logcheck.js`, Today); rare actions in More. Each device keeps its own view (localStorage
  `finance-helper.logview`; a phone starts in List). Table cells save
  on `change`; `renderKeepFocus()` keeps the cursor where the user tabbed to.
- Excel: `js/xlsx.js` writes real .xlsx (stored zip, no deps); sheet contents
  come from `monthSheet` / `overviewSheet` in `js/importer.js`.
- Sync: `js/sync.js` merges per record by `updatedAt` with `state.deleted`
  tombstones; anything new that is edited must call `M.touch()` (settings
  scalars: `settings.updatedAt`). Device-only: `meta`, `rates`, `theme`,
  `logView`. Desktop transport `electron/gdrive.cjs` (Drive API keys) or, the easy way,
  `electron/folder.cjs` (writes into the Google Drive for desktop folder; Drive uploads
  it), web `js/gdrive-web.js`.
- Secrets (Binance key, Google refresh token) live only in the desktop main
  process, encrypted with safeStorage; never in state, never in the page.
- Encryption (optional, Settings → Security): `js/store.js` keeps the data
  sealed (`finance-helper.enc`) plus a header with only the lock fields
  (`finance-helper.head`). Before unlock `ctx.state` is a placeholder
  (`state._sealed`): anything that syncs, backs up or fetches must skip it.
  Sync copies and backups go through `sealForExport` / `backupText`.
- Telegram bot: `electron/telegram.cjs` long-polls the user's own bot (token
  in safeStorage, only the chat linked with the one-time code is heard) and
  acks an update only after the page handled it; parsing and replies are in
  `js/telegram.js`, wiring in `js/screens/telegram.js`. Never commit a token.
  Buttons are blocks (`js/blocks.js`, `settings.tgBlocks`, editor `js/screens/tgblocks.js`).
  Messages older than 2 minutes when handled (PC was off) get one catch-up summary,
  not a reply each; `loadNow()` cuts the long poll short ("📥 From Telegram").
  `e2e/faketelegram.mjs` is a fake Bot API (FH_TG_API) for the desktop e2e bot test.
  When the bot can't work (token revoked, another reader, offline) the app warns on the
  sidebar and Home; a new token for the same bot keeps the linked chat.
  Always on: `electron/relay.gs` is a Google Apps Script the user deploys as a web app in
  their own account (the app writes its random key into the copy). A 1-minute trigger reads
  the bot only while the app hasn't pulled for 90 s, answers and keeps messages (`u_<id>`
  Script Properties); the app pulls/acks every 15 s and sends its offset (`from`) so the
  script never answers what the app handled. Tests run it in a vm (`e2e/appscript.mjs`).
  Own server (preferred over the Google script): `server/finance-bot.mjs` (Node, no deps, Docker,
  runs next to the owner's Hermes agent) is then the bot's ONLY reader; the app never calls
  getUpdates. The app long-polls `POST /api {a:'pull', wait:25}` (Bearer key) and gets each message
  within a second, acks it, and sends a `snapshot` (today/balance/month/last/safe texts) so the
  server can answer while the PC is off. Tests: `tests/botserver.test.js`.
- Android app (`android/`, Java, no libraries): a WebView of the live site + `BankListener`
  (NotificationListenerService: payment-looking notifications from the bank apps you tick go to
  `api/capture.mjs`; offline ones wait in a queue) + `SafeWidget` (Safe to spend, `?q=safe`) +
  `window.FHAndroid` bridge used by the web app's "Record payments automatically" sheet + `QuickTile`
  (quick settings) → `QuickAddActivity` (the number pad, see part 3 below) +
  `AlertJob` (hourly JobScheduler: `?q=alerts` from `js/phonealerts.js`, each alert id shown once). Version =
  package.json. CI (`desktop.yml` job `android`) builds it and adds `finance-helper.apk` to each
  release; signed with secrets FH_KEYSTORE_B64 / FH_KEYSTORE_PASSWORD (never commit a keystore).
  Local build: Android SDK in `/opt/android-sdk`, `cd android && gradle assembleRelease`.
- You over time (`#longview`): "What moved your net worth" splits each month's change into kept from income and other changes (rates, loans, starting balances, fixes), with the best/hardest month, the growing streak, round numbers passed and the next one at your pace: `js/nwstory.js` (pure, tested).
- AI coach (optional, Settings → AI coach, off by default; the sidebar link is always there): brain in
  `js/ai.js` (pure, tested: `tests/ai.test.js`), screen `js/screens/coach.js` (#coach). A strict
  personal-finance tutor (English). The AI NEVER changes data: READ tools answer from model.js
  functions (it never does the math), PROPOSE tools only create proposals the owner Accepts or
  Rejects; `applyProposal` runs after the tap as a normal edit (Undo, Change history, sync).
  Add new abilities as a tool in `TOOLS` + `checkProposal`/`applyProposal`, never a direct write.
  Weekly "questions about your records" (`recordQuestions`: duplicates, big amounts, no note,
  "Other", unchecked phone records, unbilled monthly payments; ≥2 days old, last 90 days);
  "It's right" stamps `tx.aiOk`. Home step via `roundDue` in nextsteps.js. Keys: desktop
  `electron/ai.cjs` (safeStorage, `window.desktop.ai`), web/phone `api/ai.mjs` + `api/_ai.mjs`:
  the key is typed in the app (op `setKey`, kept AES-GCM sealed with SESSION_SECRET in `sys_ai_keys`, never
  sent back) or Vercel env ANTHROPIC_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY, Other: OTHER_AI_URL + OTHER_AI_KEY (env wins).
  Several chats (localStorage `fh-ai-chat` `{chats, active, asked}`), list on the left of #coach.
  Since 1.158.0: SHOW tools (`show_card`: month/categories/trend/records/goals/plan cards drawn by the app
  from model.js data via `cardData`; `suggest_replies`: tap-to-answer buttons), memory (`settings.coachNotes`,
  synced BY_ID, `propose_remember`/`propose_forget`, sent in `memoryContext`), plans (`settings.coachPlans`,
  `propose_plan`, ticks, `dueSteps` → Home step), more proposals (budget, goal, recategorize, merge names,
  move money), live steps (`runTurn` `onStep`, `stepLabel`), the number check (`uncheckedNumbers`: figures
  not in what the app gave the AI get a warning), conversation caching (`cacheTail`), reviews by itself
  (`autoDue`: month review days 1-7, limit ≥80%, weekly; cheapest model, own chat, Telegram if linked;
  `meta.ai.auto`). Since 1.160.0: older questions' Claude thinking blocks are dropped before sending (`dropOldThinking`: the system/context changes between questions, and a block bound to an old prefix is refused); slash commands (`COMMANDS`), cards changeable in place (`C.cardOpt`), cards pinned to Home (`meta.pinnedCards`, device-only, `pinnedHome()`), focus mode (F). Since 1.161.0: `js/coachplus.js` (pure, tested: `tests/coachplus.test.js`) has
  the coach's no-AI helpers: `paydayPlan`, `spikes`, `billChecks`/`coverTransfer` (Home steps `payday:`/`spike:`
  (coach on) and `billcover:`, act `coach-ask` / `coach-bill-cover`), cards `affordCard`/`whatIfMonth` (show_card
  kinds afford/whatif/payday), `estimateCost`/`costChoices`/`bigJob` (cost chooser on Auto), `budgetState`
  (`meta.ai.budget`, USD a month), `assembleStream`/`parseSSE` (Claude streaming: desktop IPC `ai-stream`,
  server `/api/ai` op `stream`, web `cloud.apiStream`; others plain), `snapshotOf`/`changeOf`/`revertChange`
  (today's changes bar, localStorage `fh-ai-changes`), `tgHTML`/`proposalButtons`/`botModel` (Telegram /ask:
  server `api/_tgcoach.mjs`, proposals in `sys_bot_ai`, callbacks `aiy:`/`ain:`; desktop `Coach.askForTelegram`).
  Since 1.166.0: show_card kind `numbers` (`METRICS`/`metricValues` in ai.js, tiles under the verdict via `withNumbers`); split view (`meta.ai.split`, ≥1600px, width `fh-ai-drawer-w`); doc view `openDoc` (print via #print-root); `meta.ai.look` sets `data-ctheme` on the coach only; keys A/R/↑; palette "Ask the coach" (`ctx.askCoach`).
  Since 1.165.0 (coachplus.js): several proposals in one answer are one bundle with ticks (`proposalsBlock`, `C.off`);
  trusted fixes (`TRUST_KINDS`/`trustKind`/`splitTrusted`, `meta.ai.trust`): kinds the OWNER ticked (category, note,
  remember; never delete/add/money) are applied after the answer through `acceptTracked` with Undo; this is the
  owner's standing Accept, not the AI writing. `learnNote` turns pattern answers into memory notes; record questions
  are a quiz (`quizHTML`, keys 1-4/S); answers end with "Confidence: …" (`splitConfidence`, `r.confidence`);
  numbers that are a record / month total / category total are links (`recordsBehind`, `linkNumbers`).
  Receipt photos: `runTurn({image})`, `dropImages` keeps the chat small. The ✦ panel: `Coach.dockHTML(tab)` after
  every page in app.js render; "Why?" buttons `coach-why` (`whyBtn` in app.js). Default model is Auto. Prefs in `meta.ai` (device-only); the chat
  stays in localStorage (not kept with encryption on). Default model Auto (pickAuto).
  OpenRouter (provider `openrouter`): OpenAI-style chat/completions at openrouter.ai, model ids
  `company/model` (`OR_MODEL_RE`, any typed one allowed), cost taken from the answer's `usage.cost`
  (`exact`), tool answers are one `role:'tool'` message each.
  Other (provider `other`, `openaiLike`): any OpenAI-style service; body has only model/messages/tools.
  Its address is never taken from the page: desktop keeps `{url, key}` in safeStorage (`setOther`),
  the server reads OTHER_AI_URL; `otherUrl` allows https, or http only on localhost (Ollama, LM Studio).
  Cost from your prices (`meta.ai.otherPrice`, `otherPrice()`), else "price unknown".
  GPT (provider `openai`): the owner's own OpenAI key through the Responses API (`/v1/responses`, `store: false`), because
  OpenAI's newest models take tools only there. An answer is kept as one message `{role:'assistant', items}`, a tool result as
  `{role:'tool', call_id, output}`; `openaiInput` makes the flat list to send. Env key OPENAI_API_KEY.
  Settings → AI coach → "Your AIs" (`aisHTML` in coach.js): one row and one key per provider, Test (`pingBody`), Use.
  A model its company switches off goes into `RETIRED` (ai.js) with its replacement, so saved choices move by themselves.
  Models and prices: `MODELS` in js/ai.js (update prices there); "Auto" = `pickAuto` (Fable for big
  plans, Opus for reviews, Sonnet for questions, Haiku for small edits). Each answer shows time,
  tokens, cost and model (`usedLine`); spending per month/model in `meta.ai.spend` (device-only).
- Records (1.167.0): bills status on the calendar (`monthCalendar(...).bills` paid/due/late/left, moneycal.js); receipts
  outside Life System are kept on this device (IndexedDB `fh-receipts`, js/receipts.js `keepLocal`/`localReceipts`),
  gallery `js/screens/receipts.js` (#receipts under Reports); PDF statements `js/pdfstatement.js` (`pdfText`: Flate +
  ToUnicode, no deps; `statementRows`: text → rows for js/bank.js; paste fallback `openPasteStatement`); bulk note
  (`applyBulk` kind `note`, `noteAfter`); `tagEvent` (tags.js); change history `by: 'coach'` (`expectCoach` in
  changestore.js, called by coach.js `acceptTracked`). Tests: `tests/records.test.js`.
- Future & work (1.168.0): `js/future.js` (pure, tests/future.test.js): `pace` (last 3 months, else this month stretched),
  `futureLine`/`compareScenarios` (12 months, scenarios in `meta.scenarios`, device-only), `clientShare`, `grow`/`investPlan`,
  `taxPlan` (Home step `taxdue:` when a profile is set). Screen `js/screens/future.js` (#future under Plan), chart
  `multiLineChart` (charts.js). Year story `openYearStory` in js/screens/recap.js (shared `play()` with the month recap).
- 1.169.0: `tgAnswer` (coachplus.js) sends a coach answer with ✓/✕ per open proposal (✈ and auto reviews; callbacks
  `aiy:`/`ain:` → `decideFromTelegram`); page changes slide by direction (`Motion.crossFade(update, dir)`, html[data-vt]
  only while running, `view-transition-name: page` on #app); accent colour `js/accent.js` (`accentVars`, pure, tested),
  `meta.accent` (device-only), applied by app.js `applyAccent`.
- Plan rework (1.170–1.172): ONE forecast, `js/timeline.js` (pure, tests/timeline.test.js): day by day up to 400 days,
  spending money + the rest held flat, recurring rules, invoices, `usualIncome` (forecast.js) when no income rule, planned
  expenses, scenarios (`cleanScenario`), a likely range (`spendSpread`), `bigEvents` for chart marks. `forecast()` and
  `futureLine`/`compareScenarios` are thin wrappers, so Plan and This year never disagree. Charts: `lineChart`/`multiLineChart`
  take `band`, `split`, `markers` and are drawn at their measured width (`noteChartWidth`, `data-fit` = label, app.js
  `fitCharts`; keep chart labels unique). Plan tabs: Next 90 days (#plan, verdict `js/planverdict.js`, small calendar) and
  This year (#future, `js/screens/thisyear.js`: Future line, Year so far + Your long view (`js/yearplan.js`,
  `js/screens/yearlife.js`), life events + Can I afford it? (`js/lifeevents.js`, `settings.lifeEvents` BY_ID,
  `js/screens/lifeevents.js`), Big plans, Planned buys (wishlist), Investing starter); #calendar/#wishlist redirect there.
  Confirm what's regular: `regularCandidates`/`ruleFrom` (recurring.js), sheet `openRegularSheet` (plan.js), Home step
  `regular:confirm`. Money by what it's for: account `role`, `moneyLayers` (`js/layers.js`; Free to plan with = total minus
  business, invest, what's needed until the next income, the safety target and goals' set-aside). To check is one inbox
  (`js/inbox.js`, #tocheck; weekly `balances:<Monday>` step). Bot/coach plan texts: `js/planbrief.js` (/plan, /week, Monday
  brief, `tightAlert` once per id, coach `timeline_at`/`plan_summary`/`propose_planned_buy`, `afford_check`).
- 1.173.0: coach access: READ `recurring_rules`/`regular_candidates`/`app_settings` (never secrets)/`invoices_and_clients`,
  PROPOSE `propose_recurring` (days [1,15] = two rules, `ruleFrom`), `propose_edit_recurring`/`propose_delete_recurring`/
  `propose_confirm_regular`, `propose_setting` (whitelist), `propose_life_event`, `propose_invoice`; SHOW `open_screen` with
  `APP_MAP` routes. `js/coachbrain.js` (pure): `coachBrief`/`knownGaps` in the context, `classify` + playbooks in the question,
  `retryNote` (one retry on "I can't see"), `withAdviceReply`. This year: `milestones`, spans 1/3/10y (`meta.futureSpan`),
  By what it's for (`meta.futureMode`), plan chips, `settings.wealthGoal`. Year so far: `barScale`, Kept toggle,
  `settings.yearTarget` + `targetVerdict`; `js/monthcheck.js` (forecast kept monthly in `settings.forecastLog`, step `plancheck:`).
  Reliability: `js/doctor.js` (To check "Numbers to fix"), `samePayment` (dupes.js, the one duplicate rule; capture flags
  `maybeDupe`), `moveToAccount` (bulk.js, converts currency), `rateOnDay` nearest earlier day, `tx.rateDate`;
  `js/billmatch.js` (bills linked to rules: `tx.recurring`+`recurDate`, `recurring.paidIds`), statement `closingBalance` →
  `reconcile.statementCheck`, `js/lastcheck.js` (one last-checked date), `js/movepairs.js`, `js/linkcheck.js` (To check
  "Link and tidy"), `planverdict` `balanceAge`/`freshRange`, field-by-field sync `js/fieldstamp.js` (`_f` on tx/recurring).
- 1.174.0: Home v3 (`js/homeheading.js` pure: `headingTiles`, `milestoneProgress`, `weekAhead`, weekly
  `meta.homeHeadingLog`, `meta.homeUse` → hide-unused step), milestone badges (`inWords`, `milestoneBadge`… in future.js;
  charts.js marker `badge`), coach answers (`js/coachimpact.js` `impactOf` before→after, `js/coachedit.js`,
  `js/coachlook.js`), coach tools (`js/coachtools.js`: simulate, solve, stress_test, deep_dive, subscriptions,
  explain_change, fx_impact, tax), runner (`js/coachrun.js`: `routeModel`, `makeVerify`/`checkImpact` self-check wired in
  coach.js, `reviewPlan` second opinion, `confidenceCap`, typed/expiring memory), app-wide (`js/coachlinks.js` SHOW tools
  highlight/compare/plan_line, point-and-ask, #notebook `meta.notebook`, `js/coachtopics.js`).
- 1.175.0: Plan → Next 90 days rework. timeline.js: savings move on payday (`kind: 'save'`, rate = min(jar %, what you kept), `saveRateOf`; off with Pay yourself, `save:false` for the coach), `shift`/`incomeScale`, per-point `bad`, `cycles`, `agenda`, `QUICK`/`quickScenario`, `isPayday`. `js/planmath.js`: `FLOOR_CHIPS`, `floorPick`/`floorAmount`/`applyFloor` (`settings.planFloor` + `moneyFloor`), `doNow`. planverdict `planAnswers`; monthcheck `accuracy`/`pastLine` (log keeps `line`); moneycal `dayColors`/`noSpendWords`. Twice a month: recurring `every: 'twice', days: [a, b]` (`twiceDays`, `twoPartDays`), `usualIncome.days`, `settings.pay.days` (half each: `payDays`/`partAmount`/`salaryDates`). Charts: `lineChart` options `yAxis`, `today`, `floor`, `lowest`/`lowestNote`, markers `estimate`/`save`, `extra`, `bad` (legend div after the svg). Screen: plan.js `planData`, `answersHTML`, `doNowHTML`, `forecastCard`, `cyclesHTML`, `agendaHTML`, one `+ Add` menu; app.js act `plan-move`.
- 1.176.0: Your pay. `js/payplan.js` (pure, tests/payplan.test.js): paydays ↔ income rules marked `pay: true` (`payRows`, `payPlanFrom`, `payRules`, `payParts`, `nextPaydays`; monthly rows are `every: 'custom', unit: 'month', dom` so day 31 = last day). `settings.incomeManual` ("Only count income I enter"): `usualIncome` null, no income in `regularCandidates`/Looks regular. One date changed by hand: `rule.overrides = { slot: {date?, amount?} | {skip} }` (recurring.js `effective`, `cleanOverride`, `withOverride`; skipped dates leave `occurrences`; `dueItems`/`upcomingItems` items carry `on` + `amount`; `makeTx` uses them; timeline, moneycal, safespend read `on`/`amount`; the slot stays the record id). Screens `js/screens/paysheet.js` (`openPaySheet`, `openPaydaySheet`, `openExpectSheet` from a calendar day), Plan `payCardHTML`, acts `pay-open`/`pay-one`; `settings.pay.amounts` (own split for Pay yourself twice a month).
- 1.177.0: Set up your plan. `js/plansetup.js` (pure, tests/plansetup.test.js): `planSetup` gives five steps (balances
  compared ≤7 days, spending money picked, paydays entered, savings move confirmed `settings.planSetup.savings` or Pay
  yourself on, a floor picked), `confirmSetup` ("Looks right" for spend/savings). Plan card `setupCardHTML` (open until all
  five are done, then one bar; `ctx.ui.planSetupOpen`), the pay step keeps testid `plan-pay`. The verdict line hides
  when Do now has a 'move'; Do now drops 'regular'; floor chips live in the setup card; what-ifs fold in `plan-fc-more`.
- 1.178.0: Reality check page. reality.js `checkGroups` (live = spendingIds, save, other folded), `oddBalance` (cash/card/
  savings below zero), `quietAccount`, `checkProgress`, `flagWhy`; checkup.js `ACCT_EVERY` adds per-account 'never'
  ("Don't ask", due `NEVER_DUE`, left out of checkupDue/nextCheck); sheet `openEverySheet`. guardFlags moved to To check:
  inbox group `unusual` (kind 'unusual', "It's right" = markRight, bulk `ib-odd-all`; no Home nudge in nextsteps).
- 1.179.0: Your pay sheet v2 (`openPaySheet`, classes `ps2-*`, keeps `.ps-row`/`data-f`): per-row currency chips
  (independent of the account), live `≈ MDL`, presets `PRESETS`/`presetRows`, summary `payPreview` (payplan.js, tested).
  plan.js `txFor`: a rule in another currency than its account is logged in the account's currency with `orig`.
- 1.180.0: Control center `#control` (sidebar under Overview): cards from `js/control.js` (pure, `controlCards`/`controlScore`,
  tests/control.test.js), screen `js/screens/control.js` (acts `cc-go` with data-tab/plantab, `cc-fee` sheet). Conversion fee
  `js/fees.js` (`settings.fees.fx` percent; `fxFee`/`withFee`/`feeCost`) used by timeline.js and plan.js `txFor` when a rule's
  currency isn't its account's. Home step `payday:<rule>:<date>` "Did your pay arrive?" (income due ≤7 days ago; rec-log /
  rec-log-edit; step `alt` buttons now take `data`).
- 1.181.0: timeline option `keep` (default `settings.moneyFloor`; Plan passes `floorAmount`): a `save` event takes only what
  is above it (whole 100 lei), zero moves are dropped from `events`. lineChart: no gradient area when a band is drawn.
- 1.182.0: Past & future (#journey, first under Insights; You over time left the sidebar and is a Reports tab): `js/journey.js`
  (pure, tests/journey.test.js: `journey` = past month ends from `netWorthHistory` + the line ahead from `longCompare`
  + a change {income, spend, buy, buyIn} as a scenario, `journeyWords`, `sliderRange`), screen `js/screens/journey.js`
  (+ css/journey.css): one sentence, one chart (solid past, dashed ahead, green change), sliders (while dragging, `onInput` redraws only the chart and the result once a frame; `change` re-renders the page),
  this year so far, links to Reports / You over time / Plan and to This year's parts. The change lives only in the page.
- 1.183.0: Heads-up `js/headsup.js` (pure, tests/headsup.test.js): `headsUp`/`headsUpText`/`headsPrefs`/`setHeads`,
  `settings.botHeads = {on, billDays, payDays}` (synced). Used by the server morning job (`morningText`; alone when the
  morning message is off), `/soon` (server `soonText`, desktop handler, hub console), api/telegram op `soon` (`sendSoon`),
  desktop tick (replaces billsText), `phoneAlerts`. Hub (js/screens/telegram_hub.js): `botWho` (desktop link or the
  always-on bot via standalone `serverBot()`), "Coming up" card `headsCardHTML` (acts `tg-heads`, `tg-heads-on`,
  `tg-heads-send`), feed grouped by day.
- Calculator: math in `js/calc.js` (pure, no eval), floating panel `js/screens/calc.js`
  (position, open state and tape in localStorage: device-only, never synced).
- End-to-end: `npm run e2e` (`e2e/*.e2e.mjs`, Playwright; on Linux `xvfb-run -a npm run e2e`
  for the desktop test). CI runs it before every desktop build, so a broken app never
  ships. The desktop test uses `FH_USER_DATA` (unpackaged only) for a throwaway data folder.
- Tests: `node --test`. `tests/fixtures/sample-month.csv` is a made-up month
  in the owner's old Google Sheet format (24 465 earned / 6 605 spent).
- 1.193.0: the menu is five areas (Phase 13): Home, Money, Plan, Insights, AI coach, plus Settings at the bottom
  (index.html links carry `data-area`). `AREAS` in js/app.js lists each area's screens; they show as a tab row
  under the title (`.area-tabs`, with the sidebar badges), a screen's own `SUB_TABS` become a second, lighter
  row (`.subtabs.sub2`), and `NAV_PARENT` screens belong to their parent's area. A new screen goes into an area
  in `AREAS`, never as its own sidebar link. The phone bar is unchanged (Home, Log, +, Accounts, More; the Money
  link reads "Log" there). The old Compact menu switch is gone.
- 1.194.0 (seven phases, one release): looks v2 for Plan (`plan-hero`, forecast across the page, `plan-fc-grid`), Past & future
  (`jr-hero`) and Reports (`rep-sum`). Forecast: `js/spendshape.js` (pure, tests/spendshape.test.js: `rhythm` weekday/part-of-month,
  `seasons`, `learned` from `settings.forecastLog`, `spendShape().perDay`); timeline.js takes each day's own share (`smart` in the
  result, `months[].everyday`), off with `settings.forecastSmart === false`. Charts: Plan layers (`meta.planLayers`), drag to zoom
  (`ctx.ui.fcZoom`, `bindZoom`), `.ch-click` bars (acts `day` / `open-month`), lineChart point `n`; `js/flowcharts.js`
  (`moneyFlowChart`, `waterfallHTML`, `heatYearHTML`, `trendCardsHTML`) with numbers in `js/repdata.js` (`yearHeat`,
  `categoryTrends` + `next`, `waterfallSteps`). Saved plans: `js/plans.js` (`settings.savedPlans` BY_ID, steps shaped like life
  events, `comparePlans`, `fromScenario`, `adoptOldPlans` for old `meta.scenarios`), screen `js/screens/plans.js` (+ css/plans.css):
  `sectionHTML` "Your plans" and `realityHTML` "Plan against what happened"; future.js no longer draws quick plans.
  `js/planreal.js`: `planVsActual`, `goalsOnLine`, `paceCompare`. Plan actions (plan.js): `itemMenuBtn`/`openItemMenu` (acts
  `plan-item-menu`/`-move`/`-skip`), `moveOne`, `skipOne`, `dueMany` (`plan-due-all`), `bindItemDrag`, `bindPlanKeys`, `openWhySheet`
  (`plan-why`). Arrange this page: `js/arrange.js` (`mark(id)` before each section, `arrangeHTML`), sheet `js/screens/arrange.js`,
  `meta.pageLayout` (device-only), sections lists `PLAN_SECTIONS` / `REPORT_SECTIONS`. Outlook: `js/outlook.js` (pure, seeded:
  `odds`, `oddsWords`, `drivers`, `runway`, `priceRise`), `settings.priceRise` (% a year, synced), Past & future `sureHTML`, Plan pill
  `plan-odds`, Home step `risk:<month>`. Past & future what-if: `presets`, `gap` (months with no income), typed amounts.
  What you use: `js/usage.js` (pure, tests/usage.test.js: `noteOpen`, `usageReport`, `setCounting`), kept in localStorage
  `finance-helper.usage` (device-only, 90 days, apart from the state: counting never saves or syncs your data), counted in app.js
  `route()`, card `js/screens/usage.js` in Settings → General (acts `usage-toggle`, `usage-reset`).
- Backups and data health (after 1.208.0): server backups (`api/_backups.mjs`) are read back after writing and checked
  (SHA-256 + `recordCount`, table `sys_money_backup_check`: sha, total, keep, note), kept by `serverPrune` in js/backups.js
  (30 days, weekly 13 weeks, monthly 2 years, before-restore 90 days, `keep` 2 years); the shrink guard (`shrank`: ≥20 and
  ≥10% fewer records than the last backup, not after a restore) protects the last good backup and `api/cron.mjs`
  `backupAlert` warns on Telegram, as it does when a backup fails. Device places: `js/screens/backups.js` (computer, Drive,
  folder, browser; `meta.backupPlaces` per place, retried hourly) with `js/backupplaces.js` (File System Access folder kept
  in IndexedDB `fh-backups`, browser copies 7 days, `placeProblems`). Data & health `backupCheck` (one missed night warns,
  shrink is red, failing places warn). Restore from a file: `restorePreview` sheet, a copy of now first, and when signed in
  `cloud.restoreEverywhere` → `/api/money` op `restore-data` (`restoreData`: before-restore backup + a restore mark every
  device takes). Data: normalizeState keeps what it can't read in `meta.quarantine` (device-only, 200 max); `js/integrity.js`
  `dataCheck`/`fixData` (missing category/person/subcategory/transfer account, ids twice, deleted-but-live, orphan goal money,
  repeating with missing links), card `js/screens/datacheck.js` in Settings → Data & health.
  Since 1.210.0: the delete guard in js/cloud.js (a round that would remove ≥20 and ≥10% of the server's records stops with
  status `hold: { from, to, ids }`; standalone.js `askAboutDeletes`: `cloud.allowDelete()` or drop those deletion marks; a
  round that began before Money changed never asks), weekly `verifyBackups`/`lastVerify` (api/_backups.mjs, table
  `sys_money_backup_verify`; cron Sundays or job=verify; ops `backup-verify`/`backup-health`; trial restore through
  normalizeState), and the morning data check on the server copy (cron `out.check`, Telegram `dataAlert` once per kind via `firstTime`).
  Since 1.211.0: the mass-change guard (`massChanged` in api/_backups.mjs: ≥50 and ≥25% of shared records with another
  amount/date/type/account/currency than the last backup → protect it, `info.mass`, Telegram); the locked weekly copy on
  Telegram (`js/offsite.js` `keyFromPassword`/`lockWithKey`, same box as cipher.js so `openWithPin` opens it; `api/_offsite.mjs`
  table `sys_money_offsite` keeps only key+salt, `sendOffsite` → sendDocument; ops `offsite-status|setup|off|send`; cron Sundays
  or job=offsite; app card in standalone.js `offsiteHTML`/`offsiteSheet`); the watchdog (standalone.js `backupWatchdog`: once a
  day after a good sync, no server backup for 30 h → `backup-now` with `late: true`, which also tells Telegram once a day).
  e2e/faketelegram.mjs keeps sendDocument bodies in `docs`.
- Catching payments on Android (part 1 of the phone work): `readPayment` (phonepay.js) gives kinds expense / income /
  `withdraw` (ATM cash: a transfer to the Cash account in that currency, `moveRecord`) / `own` (between your accounts: a
  transfer when both cards' digits are known, else left out) / skip with `why` (code, declined, advert, bill to pay); the
  shop without "la/at" comes from `shopAround`. Tests: `tests/phonecatch.test.js`. On the phone nothing leaves storage until
  the server answered: `Store.LOCK` around every read-change-write, `Capture.drain` (also takes what arrives meanwhile),
  `SendJob` (sends when internet is back, alerts on or off), `Ask` (`take`/`check`/`refresh`/`showAgain`/`later`/`remind`,
  one question when wallet and bank tell about one payment), `BankApps` (a new bank app's payments are `held` on the phone
  until Yes/No), `BankListener.onListenerConnected` (payments shown while the reader was off). Unanswered ones are the first
  card of To check (`js/phonewait.js`, bridge `waiting`/`waitingDone`); reasons for unsaved ones: `status().skipped`.
  Android tests (Robolectric, not in CI): `cd android && gradle testDebugUnitTest`.
- Android notifications (part 2): `js/phonesaid.js` (pure, tests/phonesaid.test.js) says what a notification shows and does:
  `savedNote` (after a payment: category, left today, a budget it just crossed = `crossed`, same id as the hourly alert),
  `undoSaved`/`changeSaved` (only `ph-`/`qa-` records and `source: 'phone-bill'`, at most `EDIT_DAYS` old; the capture link can
  touch nothing else), `payBill`/`canPay` ("Paid": the record Plan's Log makes, `js/ruletx.js` `ruleTx`, shared with plan.js; a
  payment already in the records is linked instead). `/api/capture` ops `undo|change|paid`; answers carry `said`. Alerts carry
  `open` (screen; `#budgets` = Plan → Budgets), `bill`, `pay`. Android: `Saved` (✅ with Undo/Change), `Alerts` (Paid /
  Tomorrow; Tomorrow lives only on the phone), `Quiet` (quiet hours, on 22–8 by default: alerts wait unseen, questions
  silent; bridge `setQuiet`), `Ask` (two likeliest categories + More…). Every tap is kept in the queue first (`Capture.act`).
- Adding by hand on a phone (part 3): `js/padadd.js` (pure, tests/padadd.test.js): `pressKey`/`padValue` (the typing; `Pad.java`
  does the same, the two tests share one table: change both), `padChoices` (categories by use in 90 days with their usual
  account, accounts, `quickPicks` as one-tap repeats), `padRecord` (through `parseQuick`). In the app: `openAdd` (app.js) opens
  `js/screens/padadd.js` at ≤600px, the full form (`openTxSheet`) everywhere else and under "All fields"; saved by `addRecord`
  (Undo removes just that record). Android: widget + and the tile → `QuickAddActivity`, choices from `/api/capture?q=pad` kept
  in `Store.pad()` (refreshed hourly and at each opening), saved with op `add` (ids `qa-…`, sent twice = one record).
- Calmer phone screens (part 4, ≤600px only, `PadAdd.active()` + css/phone.css; the desktop's HTML stays as it was): Home's links
  (`briefControls(true)`, Classic Home) are at the end and the track is as tall as the screen you see (`fit` in phonehome.js); Log has
  one tool row (`logPhoneTools`: search, Filters, ⋯ with the views, undo and rare actions; what is on shows as a chip that clears it),
  no quick-add box (that is Home and the + pad); To check shows `FIRST` (3) of each kind, then "Show all", and the other checks last.
  "Jump ↗" is More → "Pinned and recent pages". A button in a sheet needs its act in `SHEET_ACTS` (app.js).
- Settings redesign (1.221.0): five groups / twelve sections (`SETTINGS_GROUPS`, `SETTINGS_MOVED` in js/navgroups.js for
  merged ids: sources → categories, buddy → extras). "Look" is its own section (themes, accent, text size); General is the
  basics. Categories & rules is four pages (`CAT_TABS`, `ui.catTab`; a section's `html(true)` returns every page for "Find a
  setting"), one line per category (`catItem`, `catSummaryHTML`, `<details name="cat-item">`, open one kept in `ui.catOpen`).
  On a phone (<900px) Settings is a list (`ui.setList`, classes `set-is-list` / `set-is-page`, back button `set-list`); setting
  `ui.settingsTab` from anywhere marks a deep link (`ui.setDeep`) so the phone opens that page. `sayOnce` drops a first card
  heading that repeats the section title. Styles at the end of css/usability.css.
- Mint and Gold + how charts move (from `docs/design/glass`, the owner's pick; only the colour and the chart motion, never its
  layout): themes `mint` (on first, once: `meta.mintFirst`) and `honey` ("Gold") in css/app.css. Chart tokens: `--chart-in` /
  `--chart-out` (earned / spent side by side), `--second` / `--third` (another line beside the accent; in Mint the accent and
  `--income` are the same green, so never put `var(--income)` next to `var(--gold)` as two series). A new theme id goes in
  theming.js AND the head script of index.html (tested). Motion: `js/chartmotion.js` (`chartsDrawn(root, {enter})` after every
  render, `watchCharts` for sheets; tests/chartmotion.test.js, e2e/chartmotion.e2e.mjs): it finds charts by their classes
  (`LINES`) or by `<i style="width:..%">` / `<i style="height:..">`, plays them when the screen opens, on scroll, or when a tap
  changed that chart. Don't add CSS keyframes to charts; a new line chart outside js/charts.js adds its class to `LINES`,
  and `data-still` on an element keeps it still.
