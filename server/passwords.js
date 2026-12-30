// The dashboard needs reversible credentials. Keep the key outside TextDB
// and its backups. Only the authenticated admin response may display them.
const crypto = require('node:crypto');
const prefix = 'tm.v1:';
function key() {
  const secret = process.env.TEXTMOB_PASSWORD_KEY;
  if (!secret || secret.length < 32) throw new Error('Set a permanent TEXTMOB_PASSWORD_KEY of at least 32 random characters');
  return crypto.createHash('sha256').update(secret).digest();
}
function seal(password) {
  if (typeof password !== 'string' || !password || password.length > 1024) throw new TypeError('Invalid password');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm',key(),iv);
  const data = Buffer.concat([cipher.update(password,'utf8'),cipher.final()]);
  return prefix + Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');
}
const legacy = stored => typeof stored === 'string' && !stored.startsWith(prefix);
function reveal(stored) {
  if (legacy(stored) || !stored) return stored;
  const bytes = Buffer.from(stored.slice(prefix.length),'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}
function matches(candidate,stored) {
  if (!candidate || !stored || typeof candidate !== 'string' || typeof stored !== 'string') return false;
  const a=Buffer.from(candidate), b=Buffer.from(reveal(stored));
  return a.length===b.length && crypto.timingSafeEqual(a,b);
}
module.exports={seal,reveal,matches,legacy};
