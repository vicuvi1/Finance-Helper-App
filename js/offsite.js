// The locked copy that leaves your server (api/_offsite.mjs): every Sunday your server sends
// your Money, locked with a password you choose, as a file to your own Telegram chat. It is the
// one copy that survives losing the server's database, and it opens in the app like any locked
// backup file (Settings → Data & backups → restore from a file, then the password).
// Same lock as the app's other locked files (js/cipher.js: AES-256-GCM, a key made from the
// password with PBKDF2-SHA256, box { fh: 'enc1', salt, iter, iv, ct }). The browser makes the
// key from your password once and the server keeps only the key and its salt, never the
// password: anyone who can read the server's database can already read your data there, and
// the files on Telegram can only be opened with the password.
// Runs in the browser and in Node (WebCrypto in both). Tested in tests/offsite.test.js.

const ITER = 310000;
const enc = new TextEncoder();
const b64 = (bytes) => { let s = ''; const u = new Uint8Array(bytes); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const MIN_PASSWORD = 8;
export const offsiteName = (day) => `finance-helper-${day}-locked.json`;

/** { key (base64 of the 256-bit AES key), salt, iter } made from a password; the password itself goes nowhere. */
export async function keyFromPassword(password, { salt = b64(crypto.getRandomValues(new Uint8Array(16))), iter = ITER } = {}) {
  if (String(password || '').length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters`);
  const base = await crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: iter }, base, 256);
  return { key: b64(bits), salt, iter };
}

/** Locks `text` with a kept key: a box the app opens with the password (cipher.js openWithPin). */
export async function lockWithKey(text, { key, salt, iter }) {
  const k = await crypto.subtle.importKey('raw', unb64(key), { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(text));
  return { fh: 'enc1', salt, iter, iv: b64(iv), ct: b64(ct) };
}

/** A stored key looks right (base64 of 32 bytes, a salt, a sane iteration count). */
export function validKey(k) {
  try { return !!k && unb64(String(k.key)).length === 32 && unb64(String(k.salt)).length >= 16 && Number.isInteger(k.iter) && k.iter >= 100000 && k.iter <= 5_000_000; } catch { return false; }
}
