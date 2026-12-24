// Phone notifications without Telegram: this device's side (Web Push). The server is
// api/_moneypush.mjs; the offline helper (sw.js) shows what arrives. On an iPhone the app must
// first be added to the Home Screen (Share → Add to Home Screen); a desktop app or a browser
// without push has no card at all.
import { ctx, esc } from './ctx.js';
import { cloudEngine } from './standalone.js';

const st = { loaded: false, busy: false, ready: false, key: '', phones: 0, on: false, error: '' };
const api = (op, more = {}) => cloudEngine().api('/api/money', { op, ...more });
export const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window && !window.desktop;
const keyBytes = (b64u) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4)), (c) => c.charCodeAt(0));
const sub = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();

async function load() {
  st.busy = true;
  try {
    const r = await api('push-status');
    if (r?.status === 200) Object.assign(st, { ready: !!r.json.ready, key: r.json.key || '', phones: r.json.phones || 0 });
    st.on = !!(await sub()) && Notification.permission === 'granted';
    st.error = '';
  } catch (e) { st.error = String(e?.message || e); }
  st.loaded = true;
  st.busy = false;
  repaint();
}
function repaint() { const el = document.getElementById('push-card'); if (el) el.outerHTML = cardHTML(); }

/** The card in Settings → Telegram & Binance. Empty where push cannot work. */
export function cardHTML() {
  if (!supported() || ctx.DEMO) return '';
  const signed = !!cloudEngine()?.config?.signedIn;
  if (signed && !st.loaded && !st.busy) setTimeout(load, 0);
  const body = !signed ? '<p class="muted">Sign in to your server first (Settings → Data &amp; backups): it is the server that sends them.</p>'
    : !st.loaded ? '<p class="muted">Checking…</p>'
    : !st.ready ? '<p class="muted">Your server is not set up to send them yet: add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in Vercel (make a pair with <code>node scripts/vapid-keys.mjs</code>), then deploy.</p>'
    : `<p class="muted">Each morning: bills due, your pay, a budget nearly used, a tight stretch ahead. Each one once. ${st.on ? `<b>On for this device.</b>` : 'Off for this device.'}${st.phones ? ` ${st.phones} device${st.phones === 1 ? '' : 's'} in all.` : ''}</p>
      <div class="btns">${st.on ? '<button type="button" class="btn" data-act="push-test" data-testid="push-test">Send a test</button><button type="button" class="btn" data-act="push-off">Turn off here</button>' : '<button type="button" class="btn primary" data-act="push-on" data-testid="push-on">Turn on for this device</button>'}</div>
      <p class="muted small">On an iPhone, add the app to the Home Screen first (Share → Add to Home Screen) and open it from there. With "Encrypt my data" on, the server cannot read your records, so it has nothing to send.</p>`;
  return `<section class="card" id="push-card" data-testid="push-card"><h2>Notifications on this device</h2>${body}${st.error ? `<p class="small bad">${esc(st.error)}</p>` : ''}</section>`;
}

export async function onClick(act) {
  if (act !== 'push-on' && act !== 'push-off' && act !== 'push-test') return false;
  try {
    if (act === 'push-on') {
      if ((await Notification.requestPermission()) !== 'granted') { ctx.toast('Notifications are blocked for this app. Allow them in the browser or phone settings, then try again.'); return true; }
      const reg = await navigator.serviceWorker.ready;
      const s = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(st.key) }));
      const r = await api('push-on', { endpoint: s.endpoint });
      if (r?.status !== 200) throw new Error(r?.json?.error || 'The server did not take it.');
      ctx.toast('Notifications are on for this device. Send a test to see one.');
    } else if (act === 'push-off') {
      const s = await sub();
      if (s) { await api('push-off', { endpoint: s.endpoint }); await s.unsubscribe(); }
      ctx.toast('Notifications are off for this device.');
    } else {
      const r = await api('push-test');
      ctx.toast(r?.json?.reached ? 'Sent. It should arrive in a few seconds.' : 'The server could not reach this device. Turn it off and on again.');
    }
  } catch (e) { st.error = String(e?.message || e); }
  await load();
  return true;
}
