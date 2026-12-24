// Makes the pair of keys your server needs to send phone notifications (Web Push).
// Run once: node scripts/vapid-keys.mjs
// Put both lines in Vercel → finance → Settings → Environment Variables, then deploy.
// The private key is a secret: never commit it.
import { generateKeyPairSync } from 'node:crypto';

const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
console.log(`VAPID_PUBLIC_KEY=${pub}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
