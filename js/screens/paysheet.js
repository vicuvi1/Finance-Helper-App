// "Your pay": the sheet where you type when you get paid and how much (js/payplan.js),
// the sheet that changes one payday only (new day, new amount, or skip), and
// "Expect money this day" from a future day on the calendar.

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import * as R from '../recurring.js';
import { payRows, payPlanFrom, nextPaydays, EVERY, PRESETS, presetRows, payPreview } from '../payplan.js';
import { usualIncome, spendingIds } from '../forecast.js';
import { convert } from '../fx.js';
import { fxFee, withFee } from '../fees.js';
import { evalAmount, formatMoney, centsToPlain } from '../money.js';
import { todayISO, dayLabel } from '../dates.js';

const base = () => ctx.state.settings.currency;
const shortDay = (iso) => dayLabel(iso).replace(/^\w+, /, '');
const incomeCat = (state) => (state.settings.categories.find((c) => c.type === 'income' && c.id === 'work') || state.settings.categories.find((c) => c.type === 'income'))?.id;

/** The pay sheet: one card per payday, each with its own amount, currency, day and account. */
export function openPaySheet() {
  const { state } = ctx;
  const today = todayISO();
  const accounts = M.activeAccounts(state);
  const live = spendingIds(state, today);
  // Accounts you live from first: that's usually where pay lands.
  const accSorted = [...accounts].sort((x, y) => Number(live.has(y.id)) - Number(live.has(x.id)));
  const defAcc = accSorted[0]?.id;
  const accCur = (id) => accounts.find((a) => a.id === id)?.currency || base();
  // Currencies to pick from: the main one, USD, EUR and any account's.
  const curs = [...new Set([base(), 'USD', 'EUR', ...accounts.map((a) => a.currency).filter(Boolean)])].filter((c) => c !== 'USDT' && c !== 'BTC');
  const toBase = (c, cur) => (cur === base() ? c : convert(c, cur, base(), state.rates));
  let rows = payRows(state, today).map((r) => ({ ...r, amountText: centsToPlain(r.amount) }));
  const fresh = !rows.length;
  if (fresh) rows = [{ name: 'Salary', amountText: '', currency: base(), account: defAcc, every: 'month', day: 1, start: today }];
  let manual = state.settings.incomeManual !== false; // on by default once you use this sheet
  const guess = usualIncome({ ...state, settings: { ...state.settings, incomeManual: false } }, today);

  const parsed = () => rows.map((r) => ({ ...r, amount: evalAmount(r.amountText) || 0 }));
  const approx = (r) => {
    const c = evalAmount(r.amountText);
    if (!(c > 0) || r.currency === base()) return '';
    const v = toBase(c, r.currency);
    return v == null ? `No ${r.currency} rate yet` : `≈ ${formatMoney(Math.round(v / 100) * 100, base())}`;
  };
  const landNote = (r) => {
    const to = accCur(r.account);
    if (r.currency === to) return '';
    const name = accounts.find((a) => a.id === r.account)?.name || 'the account';
    const fee = fxFee(state);
    const c = evalAmount(r.amountText);
    const v = fee && c > 0 ? convert(c, r.currency, to, state.rates) : null;
    const after = v == null ? '' : ` After your ${Math.round(fee * 10000) / 100}% conversion fee: ≈ ${formatMoney(Math.round(withFee(v, fee, true) / 100) * 100, to)}.`;
    return `Arrives in ${name} as ${to}, converted on the day.${after}`;
  };
  const summaryHTML = () => {
    const p = payPreview(parsed(), today, toBase, 4);
    if (!p.next.length) return '<p class="muted small" style="margin:0">Type an amount to see your next paydays.</p>';
    return `<div class="ps2-sum-top"><span class="muted small">About</span> <b>${esc(formatMoney(Math.round(p.monthly / 100) * 100, base()))}</b> <span class="muted small">a month${p.missing ? ' (a currency has no rate yet)' : ''}</span></div>
      <div class="ps2-next">${p.next.map((x) => `<span class="ps2-chip"><b>${esc(shortDay(x.date))}</b> ${esc(formatMoney(x.amount, x.currency))}</span>`).join('')}</div>`;
  };
  const seg = (attr, items, cur, i) => `<div class="ps2-seg" role="group">${items.map(([v, label]) => `<button type="button" data-${attr}="${esc(v)}" data-i="${i}" aria-pressed="${String(v) === String(cur)}">${esc(label)}</button>`).join('')}</div>`;
  const rowHTML = (r, i) => `<div class="ps-row ps2-card" data-i="${i}">
      <div class="ps2-top">
        <input class="ps2-name" data-f="name" type="text" value="${esc(r.name || '')}" placeholder="Salary, client…" aria-label="Name of payday ${i + 1}">
        ${rows.length > 1 ? `<button type="button" class="icon-btn ps-del" data-ps-del="${i}" aria-label="Remove payday ${i + 1}" title="Remove">✕</button>` : ''}
      </div>
      <div class="ps2-amount">
        <input data-f="amountText" type="text" inputmode="decimal" value="${esc(r.amountText || '')}" placeholder="0" aria-label="Amount for payday ${i + 1}" autocomplete="off">
        ${seg('ps-cur', curs.map((c) => [c, c]), r.currency, i)}
      </div>
      <div class="muted small ps2-approx" data-approx="${i}">${esc(approx(r))}</div>
      <div class="ps2-line"><span class="ps2-k">How often</span>${seg('ps-every', EVERY.map((e) => [e.id, e.label]), r.every, i)}</div>
      <div class="ps2-line">
        ${r.every === 'month'
    ? `<label class="ps2-k" for="ps-day-${i}">Day</label><select id="ps-day-${i}" data-f="day" aria-label="Day of the month for payday ${i + 1}">${Array.from({ length: 31 }, (_, k) => k + 1).map((d) => `<option value="${d}" ${d === Number(r.day) ? 'selected' : ''}>${d === 31 ? 'Last day' : d}</option>`).join('')}</select>`
    : `<label class="ps2-k" for="ps-start-${i}">${r.every === 'once' ? 'On' : 'Next one on'}</label><input id="ps-start-${i}" data-f="start" type="date" value="${esc(r.start || today)}">`}
        <label class="ps2-k" for="ps-acc-${i}">Into</label><select id="ps-acc-${i}" data-f="account">${accSorted.map((a) => `<option value="${esc(a.id)}" ${a.id === r.account ? 'selected' : ''}>${esc(a.name)} · ${esc(a.currency)}${live.has(a.id) ? '' : ' (not spending money)'}</option>`).join('')}</select>
      </div>
      ${landNote(r) ? `<div class="muted small">${esc(landNote(r))}</div>` : ''}
    </div>`;
  const html = () => `<div class="grab"></div><form id="pay-form" class="pay-sheet ps2" novalidate>
    <h3>Your pay <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">When you get paid and how much, in the currency you're paid in. Plan, the calendar and Safe to spend count exactly this.</p>
    <div class="ps2-presets"><span class="muted small">Quick start:</span>${PRESETS.map((x) => `<button type="button" class="chip" data-ps-preset="${x.id}">${esc(x.label)}</button>`).join('')}</div>
    <div class="ps-rows">${rows.map(rowHTML).join('')}</div>
    <button type="button" class="btn sm" data-ps-add data-testid="ps-add">+ Add another payday</button>
    <div class="ps2-sum" data-ps-sum>${summaryHTML()}</div>
    ${guess ? `<p class="muted small ps-hint">Your log suggests about ${esc(formatMoney(Math.round(guess.amount / 100) * 100, base()))} a month, but that counts everything logged as income. You decide what counts.</p>` : ''}
    <label class="field check"><input type="checkbox" id="ps-manual" ${manual ? 'checked' : ''}><span>Only count income I enter (no guessing from my log)</span></label>
    <p class="lock-msg" id="ps-msg" role="alert"></p>
    <div class="btns"><button type="submit" class="btn primary" data-testid="ps-save">Save</button></div>
  </form>`;
  const read = (sheet) => {
    for (const el of sheet.querySelectorAll('.ps-row')) {
      const r = rows[Number(el.dataset.i)];
      for (const f of el.querySelectorAll('[data-f]')) r[f.dataset.f] = f.dataset.f === 'day' ? Number(f.value) : f.value;
    }
    manual = sheet.querySelector('#ps-manual').checked;
  };
  ctx.openSheet('', (sheet) => {
    const paint = (focus) => {
      sheet.innerHTML = html();
      if (focus) sheet.querySelector(focus)?.focus();
    };
    paint(fresh ? '[data-f="amountText"]' : null);
    const refresh = () => {
      read(sheet);
      rows.forEach((r, i) => { const el = sheet.querySelector(`[data-approx="${i}"]`); if (el) el.textContent = approx(r); });
      const sum = sheet.querySelector('[data-ps-sum]');
      if (sum) sum.innerHTML = summaryHTML();
    };
    sheet.addEventListener('input', (e) => { if (e.target.dataset.f) refresh(); });
    sheet.addEventListener('change', (e) => {
      if (e.target.dataset.f === 'account') {
        read(sheet);
        const r = rows[Number(e.target.closest('.ps-row').dataset.i)];
        // A new account in another currency: pay usually comes in that currency, unless you picked one.
        if (r && !evalAmount(r.amountText)) r.currency = accCur(r.account);
        paint();
      } else if (e.target.dataset.f) refresh();
    });
    sheet.addEventListener('click', (e) => {
      const pick = (sel) => e.target.closest(sel);
      const c = pick('[data-ps-cur]');
      if (c) { read(sheet); rows[Number(c.dataset.i)].currency = c.dataset.psCur; paint(`.ps-row[data-i="${c.dataset.i}"] [data-f="amountText"]`); return; }
      const ev = pick('[data-ps-every]');
      if (ev) {
        read(sheet);
        const r = rows[Number(ev.dataset.i)];
        r.every = ev.dataset.psEvery;
        if (r.every !== 'month' && !r.start) r.start = today;
        paint();
        return;
      }
      const pr = pick('[data-ps-preset]');
      if (pr) {
        read(sheet);
        const first = rows[0] || {};
        const monthTotal = parsed().filter((r) => r.every === 'month').reduce((a, r) => a + (r.currency === first.currency ? r.amount : 0), 0);
        rows = presetRows(pr.dataset.psPreset, { name: first.name, currency: first.currency || base(), account: first.account || defAcc, amount: monthTotal }, today)
          .map((r) => ({ ...r, amountText: r.amount ? centsToPlain(r.amount) : '' }));
        paint('[data-f="amountText"]');
        return;
      }
      if (pick('[data-ps-add]')) {
        read(sheet);
        const last = rows.at(-1);
        rows.push({ name: last?.name || 'Salary', amountText: '', currency: last?.currency || base(), account: last?.account || defAcc, every: 'month', day: last && last.every === 'month' ? Math.min(31, (Number(last.day) || 1) + 14) : 15, start: today });
        paint(`.ps-row[data-i="${rows.length - 1}"] [data-f="amountText"]`);
        return;
      }
      const del = pick('[data-ps-del]');
      if (del) { read(sheet); rows.splice(Number(del.dataset.psDel), 1); paint(); }
    });
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      read(sheet);
      const msg = sheet.querySelector('#ps-msg');
      const list = rows.filter((r) => String(r.amountText || '').trim() !== '' || r.id)
        .map((r) => ({ ...r, amount: evalAmount(r.amountText), category: r.category || incomeCat(state) }));
      const out = payPlanFrom(state, list, today, { uid: M.uid });
      if (out.errors.length) { msg.textContent = `Payday ${out.errors[0].i + 1}: ${out.errors[0].error}.`; return; }
      const now = Date.now();
      state.recurring = out.recurring;
      for (const id of out.removed) state.deleted[id] = now;
      state.settings.incomeManual = manual;
      state.settings.updatedAt = now;
      ctx.commit();
      ctx.closeSheet();
      const next = nextPaydays(state, today, 1)[0];
      ctx.toast(list.length ? `Your pay is saved${next ? `: next ${formatMoney(next.amount, next.currency)} on ${shortDay(next.date)}` : ''}` : 'No paydays: the forecast counts no income', 'Undo', () => ctx.undo());
    });
  });
}

/** Change one payday only: "this time on [date], [amount]", or skip it. */
export function openPaydaySheet(ruleId, slot) {
  const { state } = ctx;
  const rule = (state.recurring || []).find((r) => r.id === ruleId);
  if (!rule) return;
  const e = R.effective(rule, slot) || { on: slot, amount: rule.amount, changed: false };
  const isIncome = rule.type === 'income';
  ctx.openSheet('', (sheet) => {
    sheet.innerHTML = `<div class="grab"></div><form id="pd-form" novalidate>
      <h3>${esc(rule.note || (isIncome ? 'Pay' : 'Bill'))} · ${esc(shortDay(slot))} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <p class="muted small" style="margin-top:0">Only this ${isIncome ? 'payday' : 'date'} changes. The usual ${esc(formatMoney(rule.amount, rule.currency))} ${esc(R.describe(rule).toLowerCase())} stays.</p>
      <div class="row2">
        <label class="field"><span>This time on</span><input id="pd-on" type="date" value="${esc(e.on)}"></label>
        <label class="field"><span>How much</span><input id="pd-amt" type="text" inputmode="decimal" value="${esc(centsToPlain(e.amount))}" aria-label="Amount this time"></label>
      </div>
      <p class="lock-msg" id="pd-msg" role="alert"></p>
      <div class="btns">
        ${e.changed ? '<button type="button" class="btn" data-pd="reset">Back to usual</button>' : ''}
        <button type="button" class="btn danger" data-pd="skip">Skip this one</button>
        <button type="submit" class="btn primary" data-testid="pd-save">Save</button>
      </div></form>`;
    const save = (o, text) => {
      const i = state.recurring.findIndex((r) => r.id === rule.id);
      if (i < 0) return;
      state.recurring[i] = R.withOverride(state.recurring[i], slot, o);
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(text, 'Undo', () => ctx.undo());
    };
    sheet.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-pd]');
      if (!b) return;
      if (b.dataset.pd === 'skip') save({ skip: true }, `${shortDay(slot)} skipped`);
      else save(null, 'Back to the usual day and amount');
    });
    sheet.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const amount = evalAmount(sheet.querySelector('#pd-amt').value);
      const on = sheet.querySelector('#pd-on').value;
      if (!(amount > 0)) { sheet.querySelector('#pd-msg').textContent = 'Type an amount bigger than 0.'; return; }
      save(R.cleanOverride(rule, slot, { on, amount }), `This time: ${formatMoney(amount, rule.currency)} on ${shortDay(on || slot)}`);
    });
  });
}

/** "Expect money this day" (or a bill) from a future day: once, or every month on this day. */
export function openExpectSheet(date, type = 'income') {
  const { state } = ctx;
  const accounts = M.activeAccounts(state);
  let kind = type;
  const html = () => {
    const cats = state.settings.categories.filter((c) => c.type === kind);
    return `<div class="grab"></div><form id="ex-form" novalidate>
    <h3>${esc(dayLabel(date))} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <div class="seg two" role="group" aria-label="Money in or out"><button type="button" data-ex-kind="income" aria-pressed="${kind === 'income'}">Money coming in</button><button type="button" data-ex-kind="expense" aria-pressed="${kind === 'expense'}">A bill</button></div>
    <div class="amount-input"><input id="ex-amt" type="text" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Amount"><span class="cur" id="ex-cur">${esc(accounts[0]?.currency || base())}</span></div>
    <label class="field"><span>Name</span><input id="ex-note" type="text" placeholder="${kind === 'income' ? 'Salary, client…' : 'Rent, internet…'}"></label>
    <div class="row2">
      <label class="field"><span>${kind === 'income' ? 'Into' : 'Paid from'}</span><select id="ex-acc">${accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(a.currency)}</option>`).join('')}</select></label>
      <label class="field"><span>Category</span><select id="ex-cat">${cats.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
    </div>
    <div class="seg two" role="group" aria-label="How often"><button type="button" data-ex-every="once" aria-pressed="true">Only this day</button><button type="button" data-ex-every="month" aria-pressed="false">Every month on the ${Number(date.slice(8))}</button></div>
    <p class="lock-msg" id="ex-msg" role="alert"></p>
    <div class="btns"><button type="submit" class="btn primary" data-testid="ex-save">Add to my plan</button></div>
  </form>`;
  };
  let every = 'once';
  ctx.openSheet('', (sheet) => {
    const paint = () => { sheet.innerHTML = html(); sheet.querySelector('#ex-amt').focus(); };
    paint();
    sheet.addEventListener('change', (e) => { if (e.target.id === 'ex-acc') sheet.querySelector('#ex-cur').textContent = accounts.find((a) => a.id === e.target.value)?.currency || base(); });
    sheet.addEventListener('click', (e) => {
      const k = e.target.closest('[data-ex-kind]');
      if (k) { kind = k.dataset.exKind; paint(); return; }
      const ev = e.target.closest('[data-ex-every]');
      if (ev) { every = ev.dataset.exEvery; for (const b of sheet.querySelectorAll('[data-ex-every]')) b.setAttribute('aria-pressed', String(b === ev)); }
    });
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = evalAmount(sheet.querySelector('#ex-amt').value);
      if (!(amount > 0)) { sheet.querySelector('#ex-msg').textContent = 'Type an amount bigger than 0.'; return; }
      const account = sheet.querySelector('#ex-acc').value;
      const now = Date.now();
      const rule = {
        id: M.uid(), createdAt: now, updatedAt: now, type: kind, amount, currency: accounts.find((a) => a.id === account)?.currency || base(),
        account, category: sheet.querySelector('#ex-cat').value, note: sheet.querySelector('#ex-note').value.trim() || (kind === 'income' ? 'Pay' : 'Bill'),
        start: date, lastDone: null, auto: false, paused: false,
        ...(every === 'month' ? { every: 'custom', unit: 'month', n: 1, dom: Number(date.slice(8)) } : { every: 'once' }),
        ...(kind === 'income' && state.settings.incomeManual ? { pay: true } : {}),
      };
      state.recurring.push(rule);
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(`${rule.note} ${formatMoney(amount, rule.currency)} on ${shortDay(date)}${every === 'month' ? ', every month' : ''}: added to your plan`, 'Undo', () => ctx.undo());
    });
  });
}
