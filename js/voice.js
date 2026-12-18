// Voice quick-add parser & Web Speech wrapper (pure parser tested: tests/phase7-capture.test.js).
// Normalizes spoken expenses & income in English, Romanian, and Russian into the
// format js/quickadd.js `parseQuick` already understands.

import { parseQuick } from './quickadd.js';

const INCOME_RE = /^(?:earned|received|got paid|income|salary|am primit|primit|venit|salariu|получил[аи]?|доход|зарплата)(?=\s|$)/i;
const EXPENSE_RE = /^(?:spent|paid|bought|expense|cost|am cheltuit|cheltuit|platit|am platit|cumparat|потратил[аи]?|заплатил[аи]?|купил[аи]?)(?=\s|$)/i;
const FILLER_RE = /(?:^|\s)(?:for|on|at|pe|la|pentru|на|за|в)(?=\s|$)/gi;

const CUR_WORDS = [
  [/(?:^|\s)(?:lei|leu|mdl|молдавских леев|леев|лей|лея)(?=\s|$)/gi, ' MDL'],
  [/(?:^|\s)(?:dollars?|bucks?|dolari|dolar|долларов|доллара|доллар|баксов|usd)(?=\s|$)/gi, ' USD'],
  [/(?:^|\s)(?:euros?|евро|eur)(?=\s|$)/gi, ' EUR'],
  [/(?:^|\s)(?:ron|lei romanesti|румынских леев)(?=\s|$)/gi, ' RON'],
  [/(?:^|\s)(?:pounds?|gbp|фунтов)(?=\s|$)/gi, ' GBP'],
];

/** Turns a spoken transcript into a clean quick-add string (e.g. "+500 USD freelance" or "120 MDL coffee"). */
export function normalizeSpoken(raw = '') {
  let s = String(raw || '').trim();
  if (!s) return '';
  let isIncome = false;
  if (INCOME_RE.test(s)) {
    isIncome = true;
    s = s.replace(INCOME_RE, '').trim();
  } else if (EXPENSE_RE.test(s)) {
    s = s.replace(EXPENSE_RE, '').trim();
  }
  // Spoken decimal separators ("45 point 50" / "45 virgula 5" / "45 запятая 5").
  s = s.replace(/(\d+)\s+(point|dot|comma|virgul[aă]|запятая|точка)\s+(\d+)/gi, '$1.$3');
  // Normalize currency words to ISO codes.
  for (const [re, code] of CUR_WORDS) s = s.replace(re, code);
  // Remove leading prepositions left between amount and note.
  s = s.replace(FILLER_RE, ' ').replace(/\s+/g, ' ').trim();
  if (isIncome && !s.startsWith('+')) s = `+${s}`;
  return s;
}

/** Parses spoken text directly into a draft record via parseQuick. */
export function parseVoice(state, transcript, opts = {}) {
  const cleaned = normalizeSpoken(transcript);
  if (!cleaned) return { ok: false, error: 'Did not hear an amount', cleaned: '' };
  const parsed = parseQuick(state, cleaned, opts);
  const type = parsed.tx?.type || (parsed.kind === 'income' || parsed.kind === 'refund' ? 'income' : 'expense');
  return { ...parsed, type, error: parsed.missing || '', cleaned };
}

export function voiceSupported() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** Starts a single spoken utterance capture; returns a stop() function. */
export function listenOnce({ lang = '', onResult, onError, onState } = {}) {
  if (!voiceSupported()) {
    onError?.('Voice input is not supported in this browser');
    return () => {};
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new SR();
  rec.lang = lang || (typeof navigator !== 'undefined' ? navigator.language : 'en-US') || 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  let done = false;
  onState?.('listening');
  rec.onresult = (e) => {
    done = true;
    const text = e.results?.[0]?.[0]?.transcript || '';
    onState?.('idle');
    onResult?.(text);
  };
  rec.onerror = (e) => {
    done = true;
    onState?.('idle');
    const code = e?.error || '';
    if (code === 'not-allowed') onError?.('Microphone permission denied');
    else if (code === 'no-speech') onError?.('No speech heard — try again');
    else if (code !== 'aborted') onError?.(`Voice error: ${code || 'try again'}`);
  };
  rec.onend = () => { if (!done) onState?.('idle'); };
  try { rec.start(); } catch (e) { onState?.('idle'); onError?.(e?.message || 'Could not start microphone'); }
  return () => { try { rec.abort(); } catch {} onState?.('idle'); };
}
