// The phone's Add: a number pad, your usual categories, and one-tap repeats (js/padadd.js).
// Only at phone width; "All fields" opens the full form with what you already typed. The desktop
// always gets the full form (app.js openAdd).

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { formatMoney } from '../money.js';
import { addDays, dayLabel, todayISO } from '../dates.js';
import { likelyDuplicate } from '../dupes.js';
import { pressKey, padValue, padChoices, padRecord, PAD_KEYS } from '../padadd.js';

const PHONE = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 600px)') : null;
export const active = () => !!PHONE?.matches;

const SHOWN = 7; // categories before "More" (two rows of four)
const KEY_WORDS = { del: 'Delete', '+': 'Plus', ',': 'Comma' };

export function open({ type = 'expense' } = {}) {
  const { state } = ctx;
  const today = todayISO();
  const offer = padChoices(state, today);
  const d = { type, text: '', cat: '', acc: '', accPicked: false, note: '', back: 0, all: false, twin: null };
  const side = () => offer[d.type];
  const cat = () => side().categories.find((c) => c.id === d.cat);
  const account = () => offer.accounts.find((a) => a.id === (d.accPicked ? d.acc : cat()?.account || side().account)) || offer.accounts[0];
  const cur = () => account()?.currency || offer.currency;
  const fmt = (c, k) => formatMoney(c, k, { reveal: true });

  const amountHTML = () => {
    const v = padValue(d.text);
    return `<span class="pad-num${d.text ? '' : ' none'}">${esc(d.text || '0')}</span> <span class="pad-cur">${esc(cur())}</span>${d.text.includes('+') && v ? `<small>= ${esc(fmt(v, cur()))}</small>` : ''}`;
  };
  const catsHTML = () => {
    const list = side().categories;
    let show = d.all || list.length <= SHOWN + 1 ? list : list.slice(0, SHOWN);
    if (d.cat && !show.some((c) => c.id === d.cat)) show = [...show.slice(0, -1), cat()]; // picked under More: stays in sight
    return `${show.map((c) => `<button type="button" class="pad-cat" data-pad-cat="${esc(c.id)}" aria-pressed="${c.id === d.cat}"><span aria-hidden="true">${esc(c.emoji || '•')}</span><b>${esc(c.name)}</b></button>`).join('')}
      ${show.length < list.length ? `<button type="button" class="pad-cat" data-pad="more" data-testid="pad-more"><span aria-hidden="true">⋯</span><b>More</b></button>` : ''}`;
  };
  const saveWords = () => (d.twin ? 'Add anyway' : d.cat || !d.text ? 'Save' : 'Save as Other');
  const twinHTML = () => (d.twin ? `<p class="pad-twin" role="alert" data-testid="pad-twin"><b>Already logged?</b> ${esc(fmt(d.twin.amount, d.twin.currency))}${d.twin.note ? ` · ${esc(d.twin.note)}` : ''} · ${esc(d.twin.date === today ? 'today' : dayLabel(d.twin.date))}</p>` : '');
  const days = Array.from({ length: 7 }, (_, i) => [i, i === 0 ? 'Today' : i === 1 ? 'Yesterday' : dayLabel(addDays(today, -i))]);
  const reps = () => offer.repeats.map((r, i) => ({ r, i })).filter((x) => x.r.type === d.type).slice(0, 8);

  const html = () => `<div class="grab"></div><div class="pad" data-testid="pad">
    <div class="pad-top"><h3 class="sr-only">Add a record</h3>
      <div class="seg" role="group" aria-label="Type">${[['expense', 'Spent'], ['income', 'Earned'], ['transfer', 'Move']].map(([k, w]) => `<button type="button" data-type="${k}" data-pad-type="${k}" aria-pressed="${d.type === k}">${w}</button>`).join('')}</div>
      <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></div>
    <div class="pad-amount" id="pad-amount" aria-live="polite" data-testid="pad-amount">${amountHTML()}</div>
    ${reps().length ? `<div class="picks pad-reps" role="group" aria-label="Log again with one tap">${reps().map(({ r, i }) => `<button type="button" class="pick" data-pad-rep="${i}" data-testid="pad-rep" aria-label="Log ${esc(r.name)} ${esc(fmt(r.amount, r.currency))} now">${esc(r.emoji)} ${esc(r.name)} <b>${esc(fmt(r.amount, r.currency))}</b></button>`).join('')}</div>` : ''}
    <div class="pad-cats" id="pad-cats" role="group" aria-label="Category">${catsHTML()}</div>
    <input id="pad-note" type="text" class="pad-note" autocomplete="off" maxlength="80" placeholder="${d.type === 'income' ? 'From what? (optional)' : 'What for? (optional)'}" aria-label="Note" value="${esc(d.note)}">
    <div class="pad-row"><select id="pad-acc" aria-label="${d.type === 'income' ? 'Into' : 'Paid from'}">${offer.accounts.map((a) => `<option value="${esc(a.id)}"${a.id === account()?.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      <select id="pad-day" aria-label="Day">${days.map(([n, w]) => `<option value="${n}"${n === d.back ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select>
      <button type="button" class="linkish small" data-pad="full" data-testid="pad-full">All fields</button></div>
    <div id="pad-twin">${twinHTML()}</div>
    <div class="pad-keys" role="group" aria-label="Amount">${PAD_KEYS.map((k) => `<button type="button" class="pad-key${/\d/.test(k) ? '' : ' op'}" data-pad-key="${k}"${KEY_WORDS[k] ? ` aria-label="${KEY_WORDS[k]}"` : ''}>${k === 'del' ? '⌫' : k}</button>`).join('')}
      <button type="button" class="btn primary pad-save" data-pad="save" data-testid="pad-save">${saveWords()}</button></div>
  </div>`;

  ctx.openSheet('', (sheet) => {
    const $ = (q) => sheet.querySelector(q);
    sheet.classList.add('pad-sheet');
    sheet.tabIndex = -1;
    const paint = () => { sheet.innerHTML = html(); };
    // Small redraws, so what you are typing in keeps its place.
    const amount = () => { $('#pad-amount').innerHTML = amountHTML(); };
    const settle = () => { d.twin = null; $('#pad-twin').innerHTML = ''; $('[data-pad="save"]').textContent = saveWords(); };
    const follow = () => { const a = account(); if (a) $('#pad-acc').value = a.id; amount(); };
    const key = (k) => { d.text = pressKey(d.text, k); settle(); amount(); };
    // Said inside the pad: a toast would lie over the keys.
    const no = (why) => { $('#pad-twin').innerHTML = `<p class="pad-twin" role="alert">${esc(why)}</p>`; const el = $('#pad-amount'); el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); };
    const save = (input, { sure = false } = {}) => {
      const r = padRecord(state, input, { today });
      if (!r.ok) { no(r.why); return; }
      if (!sure && !d.twin) {
        d.twin = likelyDuplicate(state, r.tx);
        if (d.twin) { $('#pad-twin').innerHTML = twinHTML(); $('[data-pad="save"]').textContent = saveWords(); return; }
      }
      ctx.addRecord(d.twin && !sure ? { ...r.tx, notDupe: true } : r.tx);
    };
    const typed = () => ({ type: d.type, amount: padValue(d.text), category: d.cat, account: account()?.id, note: d.note, back: d.back });

    paint();
    sheet.focus();
    sheet.addEventListener('input', (e) => {
      if (e.target.id !== 'pad-note') return;
      d.note = e.target.value;
      // The shop you know picks its category, until you pick one yourself.
      if (!d.picked) {
        const g = M.suggestCategory(state, d.note, d.type) || '';
        if (g !== d.cat) { d.cat = g; $('#pad-cats').innerHTML = catsHTML(); follow(); }
      }
      settle();
    });
    sheet.addEventListener('change', (e) => {
      if (e.target.id === 'pad-acc') { d.acc = e.target.value; d.accPicked = true; amount(); settle(); }
      if (e.target.id === 'pad-day') { d.back = Number(e.target.value); settle(); }
    });
    sheet.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('select')) return;
      if (e.target.id === 'pad-note') { if (e.key === 'Enter') { e.preventDefault(); save(typed()); } return; }
      const k = e.key === 'Backspace' ? 'del' : e.key === '.' ? ',' : e.key;
      if (/^(\d|,|\+|del)$/.test(k)) { e.preventDefault(); e.stopPropagation(); key(k); }
      else if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); save(typed()); }
    });
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.padKey) { key(b.dataset.padKey); return; }
      if (b.dataset.padCat) {
        d.cat = b.dataset.padCat === d.cat ? '' : b.dataset.padCat;
        d.picked = !!d.cat;
        d.all = false;
        $('#pad-cats').innerHTML = catsHTML();
        follow();
        settle();
        return;
      }
      if (b.dataset.padRep) {
        const r = offer.repeats[Number(b.dataset.padRep)];
        if (r) save({ ...r, back: d.back }, { sure: true });
        return;
      }
      if (b.dataset.padType) {
        if (b.dataset.padType === 'transfer') { full({ type: 'transfer' }); return; }
        if (b.dataset.padType !== d.type) { Object.assign(d, { type: b.dataset.padType, cat: '', picked: false, accPicked: false, all: false, twin: null }); paint(); }
        return;
      }
      if (b.dataset.pad === 'more') { d.all = true; $('#pad-cats').innerHTML = catsHTML(); return; }
      if (b.dataset.pad === 'full') { full(); return; }
      if (b.dataset.pad === 'save') save(typed());
    });
    const full = (more = {}) => ctx.openTxSheet(null, {
      type: d.type, amountText: d.text.replace(/[+,]+$/, ''), note: d.note, date: addDays(today, -d.back), ...(d.cat ? { category: d.cat } : {}), ...(d.accPicked ? { account: d.acc } : {}), ...more,
    });
  });
}
