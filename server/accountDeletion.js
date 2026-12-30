const crypto = require('node:crypto');
const { isPrimaryWriter } = require('../textdb/b2');
const retention = 30 * 86400000;
const prefix = 'account-recovery/v1/';
const scoped = user => [
  ['Posts', 'username', user.username], ['negative_signals', 'username', user.username],
  ['live_room_messages', 'username', user.username], ['live_rooms', 'host_username', user.username],
  ['verification_requests', 'user_id', user.id], ['redemption_queue', 'user_id', user.id],
  ['Sparks', 'username', user.username],
];

async function checked(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

module.exports = function install({ app, textDb, db, invalidate, cleanup, notify }) {
  const storage = textDb?.storage;
  const key = Buffer.from(process.env.ACCOUNT_BACKUP_KEY_BASE64 || '', 'base64');
  const ready = storage?.kind === 'b2' && isPrimaryWriter(process.env) && key.length === 32;
  const attempts = new Map();
  const busy = new Set();
  function limited(name, max) {
    const now = Date.now();
    let bucket = attempts.get(name);
    if (!bucket || bucket.until <= now) {
      if (attempts.size >= 20000) return true;
      attempts.set(name, bucket = { count: 0, until: now + 600000 });
    }
    return ++bucket.count > max;
  }
  setInterval(() => {
    for (const [name, entry] of attempts) if (entry.until <= Date.now()) attempts.delete(name);
  }, 60000).unref();

  // Bind the expiry and random request ID to the authenticated ciphertext.
  function seal(name, record) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(name));
    const body = Buffer.concat([cipher.update(JSON.stringify(record)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }
  function open(name, bytes) {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
  }

  app.post('/api/account-deletion', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const fail = (status, error) => res.status(status).json({ error });
    const { account, password, confirm } = req.body || {};
    if (!req.is('application/json') || confirm !== true || typeof account !== 'string' ||
        !account.trim() || account.length > 128 || typeof password !== 'string' || !password || password.length > 1024)
      return fail(400, 'Enter your username and password and confirm the request.');
    if (!ready) return fail(503, 'Online requests are unavailable. Please use the support email below.');
    const username = account.trim();
    if (username.includes('\0') || password.includes('\0')) return fail(400, 'Invalid input.');
    if (limited('account:' + username.toLowerCase(), 5) || limited('ip:' + req.ip, 60))
      return fail(429, 'Too many attempts. Try again in 10 minutes.');
    if (busy.has(username)) return fail(409, 'A request is already in progress.');
    busy.add(username);
    try {
      await textDb.ready;
      const user = await checked(db.from('users').select('*').eq('username', username).maybeSingle());
      if (!user?.id || user.username !== username || !require('./passwords').matches(password,user.password))
        return fail(401, 'Check your username and password.');
      if (user.deletion_request && user.deletion_due && String(user.disabled) === 'true')
        return res.json({ scheduledFor: user.deletion_due });
      if (String(user.disabled) === 'true') return fail(403, 'Contact support for help with this disabled account.');
      const id = crypto.randomUUID();
      const due = Date.now() + retention;
      const scheduledFor = new Date(due).toISOString();
      const name = prefix + due + '-' + id;
      const profile = { ...user };
      for (const field of Object.keys(profile)) {
        if (/password|secret|token|reset|otp|userType/i.test(field)) delete profile[field];
      }
      const records = {};
      const engine = textDb.engines[0].engine;
      for (const [table, field, value] of scoped(user)) {
        if (!engine.getSchema(table)?.cols[field]) continue;
        records[table] = await checked(db.from(table).select('*').eq(field, value));
      }
      const data = seal(name, { id, due, profile, records });
      await storage.put(name, data);
      const stored = await storage.get(name);
      if (!stored || !Buffer.from(stored).equals(data)) throw Error('Backup unavailable');
      // Recheck credentials and identity in the write after the B2 round trip.
      await checked(db.from('users').update({
        disabled: 'true', deletion_request: id, deletion_due: scheduledFor
      }).eq('id', user.id).eq('username', username).eq('password', user.password).select('id').single());
      await invalidate(username,user.id);
      res.json({ scheduledFor });
      if (typeof user.email === 'string' && /^[^\s,;<>@]+@[^\s,;<>@]+$/.test(user.email)) notify(user.email, scheduledFor);
    } catch {
      console.error('[deletion] request failed');
      if (!res.headersSent) fail(503, 'Could not confirm scheduling. Contact support before retrying.');
    } finally { busy.delete(username); }
  });

  async function expire(name) {
    const { profile, id, due, records } = open(name, await storage.get(name));
    if (name !== prefix + due + '-' + id || due > Date.now() || !profile.id || !profile.username) return;
    const read = () => checked(db.from('users').select('*').eq('id', profile.id).maybeSingle());
    const matches = u => u?.username === profile.username && u.deletion_request === id &&
      u.deletion_due === new Date(due).toISOString() && String(u.disabled) === 'true';
    const user = await read();
    // Failed requests, cancelled requests and reused account names never authorize a purge.
    if (matches(user)) {
      await cleanup(profile, records);
      for (const [table, field, value] of scoped(profile)) {
        if (!textDb.engines[0].engine.getSchema(table)?.cols[field]) continue;
        if (!matches(await read())) throw Error('Account changed');
        await checked(db.from(table).delete().eq(field, value));
      }
      await checked(db.from('users').delete().eq('id', user.id).eq('username', user.username)
        .eq('deletion_request', id).eq('disabled', 'true'));
      if (await read()) throw Error('Account still present');
      invalidate(user.username);
    } else if (user?.deletion_request === id && String(user.disabled) === 'true') {
      throw Error('Needs identity review');
    }
    await storage.delete(name);
  }

  if (!ready) {
    console.warn('[deletion] requires primary TextDB, B2 and ACCOUNT_BACKUP_KEY_BASE64');
    return;
  }
  let running = false;
  async function sweep() {
    if (running) return;
    running = true;
    try {
      await textDb.ready;
      for (const file of await storage.list(prefix)) {
        const due = Number(file.name.slice(prefix.length).split('-')[0]);
        if (!due || due > Date.now()) continue;
        try { await expire(file.name); }
        catch { console.error('[deletion] purge needs retry', file.name); }
      }
    } catch { console.error('[deletion] backup scan failed'); }
    finally { running = false; }
  }
  void sweep();
  setInterval(sweep, 15 * 60000).unref();
};
