const { timingSafeEqual } = require('node:crypto');

// Identity comes exclusively from the signed login, never a submitted username.
module.exports = function checkPassword(db, readLoginSession) {
  const attempts = new Map();
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const username = readLoginSession(req.get('authorization'));
    if (!username) return res.status(401).json({ error: 'Sign in again to check your password.' });
    const password = req.body?.password;
    if (typeof password !== 'string' || !password || password.length > 1024) {
      return res.status(400).json({ error: 'Enter your current password.' });
    }
    const now = Date.now();
    for (const [name, entry] of attempts) if (entry.until <= now) attempts.delete(name);
    const bucket = attempts.get(username) || { count: 0, until: now + 300000 };
    attempts.set(username, bucket);
    if (++bucket.count > 5) return res.status(429).json({ error: 'Wait five minutes before trying again.' });
    try {
      const { data, error } = await db.from('users').select('password,disabled').eq('username', username).single();
      if (error || !data || String(data.disabled) === 'true' || typeof data.password !== 'string') {
        return res.status(403).json({ error: 'Could not verify your account.' });
      }
      const candidate = Buffer.from(password);
      const stored = Buffer.from(data.password);
      const matches = candidate.length === stored.length && timingSafeEqual(candidate, stored);
      return res.json({ matches });
    } catch {
      return res.status(503).json({ error: 'Try again later.' });
    }
  };
};
