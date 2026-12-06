// How a coach answer is laid out (pure, tested in tests/coachedit.test.js).
//
// A long answer becomes a decision card: the first sentence as a big verdict, the number
// tiles and cards the AI asked for, the buttons, and the rest folded under "Why ▸".
// Short replies stay plain text. Under each answer: rewrite chips (Shorter, Simpler, …)
// that ask again about the previous answer as a normal turn.

export const DECISION_MIN = 360; // characters: shorter answers stay as they are

const PREAMBLE = /^(let me|let's|i'll|i will|i'm going to|i am going to|one moment|first,? (let me|i'll)|looking|checking)\b/i;
const stripBold =(s) => String(s).replace(/^\s*\*\*(.+?)\*\*\s*$/s, '$1').trim();

/** The first sentence of a paragraph (not cut at "1.5" or "e.g."): { head, tail }. */
export function firstSentence(par) {
  const p = String(par || '').trim();
  const m = /^([\s\S]{8,}?[.!?])(?=\s+(?:[A-Z0-9*"(“«]|$)|\s*$)/.exec(p);
  if (!m || /\b(e\.g|i\.e|etc|vs|approx|no)\.$/i.test(m[1])) return { head: p, tail: '' };
  return { head: m[1].trim(), tail: p.slice(m[0].length).trim() };
}

/**
 * Splits a long answer into { verdict, rest } (markdown both), or null for a short or
 * one-paragraph reply. The verdict is the bold opening line when there is one, else the
 * first sentence; a heading or list as the opening is not a verdict.
 */
export function decisionParts(text, { min = DECISION_MIN } = {}) {
  let t = String(text || '').trim();
  if (t.length < min) return null;
  // "Let me look at your month first." before the real answer is no verdict: it goes.
  for (let n = 0; n < 2; n++) {
    const c = t.indexOf('\n\n');
    if (c < 0 || c > 160 || !PREAMBLE.test(t.slice(0, c))) break;
    t = t.slice(c + 2).trim();
  }
  const cut = t.indexOf('\n\n');
  const first = (cut < 0 ? t : t.slice(0, cut)).trim();
  const after = cut < 0 ? '' : t.slice(cut + 2).trim();
  if (/^(#|[-*] |\d+\. |\|)/.test(first)) return null;
  const bold = /^\*\*([^*]+?)\*\*\s*([\s\S]*)$/.exec(first);
  let verdict;
  let tail;
  if (bold) { verdict = bold[1].trim(); tail = bold[2].trim(); } else ({ head: verdict, tail } = firstSentence(first));
  verdict = stripBold(verdict);
  if (verdict.length > 260) return null;
  const rest = [tail, after].filter(Boolean).join('\n\n');
  if (!rest) return null;
  return { verdict, rest };
}

/** The rewrite chips under an answer. Each sends `prompt` as the next question. */
export const REWRITES = [
  { id: 'shorter', label: 'Shorter', prompt: 'Say your last answer again, shorter: the verdict and at most 3 lines. Same numbers, nothing new.' },
  { id: 'simpler', label: 'Simpler', prompt: 'Say your last answer again in simpler words, as to someone new to money matters. Same numbers, no jargon.' },
  { id: 'numbers', label: 'More numbers', prompt: 'Show the numbers behind your last answer: look them up and show them as cards or a short table.' },
  { id: 'romanian', label: 'In Romanian', prompt: 'Say your last answer again in Romanian (limba română). Same content and numbers.' },
  { id: 'checklist', label: 'As a checklist', prompt: 'Turn your last answer into a short checklist of steps I can tick, most important first.' },
];
export const rewriteOf = (id) => REWRITES.find((r) => r.id === id) || null;
