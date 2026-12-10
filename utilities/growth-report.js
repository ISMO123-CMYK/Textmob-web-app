require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { createStorage } = require('../textdb/b2');
const { downloadGunzip } = require('../textdb/replicator');

const DAY = 86400000;
const now = Date.now();
const localDb = path.join(__dirname, '..', 'server', 'data', 'textdb', 'main.db');

async function resolveDb() {
  const explicit = process.env.GROWTH_DB || process.argv[2];
  if (explicit) {
    const p = path.resolve(explicit);
    if (!fs.existsSync(p)) throw new Error('GROWTH_DB not found: ' + p);
    console.log('Using local DB: ' + p);
    return p;
  }
  const storage = createStorage(process.env);
  if (storage.kind === 'b2') {
    try {
      let manifest = null;
      try {
        const raw = await storage.get('manifest-main.json');
        if (raw) manifest = JSON.parse(raw.toString('utf8'));
      } catch (e) {
        console.log('manifest-main.json unreadable: ' + e.message);
      }
      if (!manifest || !manifest.latest) {
        const files = await storage.list('snapshots/main/');
        files.sort((a, b) => b.name.localeCompare(a.name));
        if (!files.length) throw new Error('no snapshots under snapshots/main/');
        manifest = { latest: files[0].name, sha256: null, ts: null, size: files[0].size };
      }
      const dest = path.join(os.tmpdir(), 'textdb-snapshots', 'growth-' + Date.now() + '.db');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const t0 = Date.now();
      const res = await downloadGunzip(storage, manifest.latest, dest, manifest.sha256);
      console.log('Snapshot: ' + manifest.latest + (manifest.ts ? ' (taken ' + manifest.ts + ')' : ''));
      console.log('Downloaded ' + (res.size / 1048576).toFixed(1) + 'MB in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's | sha256 ' + res.sha256.slice(0, 16) + '...');
      return dest;
    } catch (e) {
      console.log('B2 snapshot download failed (' + e.message + ')');
      console.log('Falling back to local (possibly stale) DB: ' + localDb);
    }
  } else {
    console.log('No B2 credentials in .env — using local (possibly stale) DB: ' + localDb);
  }
  return localDb;
}

function loadEvents(db) {
  const events = [];
  const posts = [];
  for (const r of db.prepare('SELECT id, username AS author, type, title, text, created_at, views FROM Posts WHERE views IS NOT NULL').all()) {
    let arr; try { arr = JSON.parse(r.views); } catch { continue; }
    if (!Array.isArray(arr) || !arr.length) continue;
    let n = 0;
    for (const v of arr) {
      if (!v || !v.username) continue;
      const t = typeof v.time === 'number' ? v.time : Date.parse(v.time || '');
      if (isNaN(t)) continue;
      events.push({ user: v.username, t, post: r.id, author: r.author });
      n++;
    }
    if (n) posts.push({ id: r.id, author: r.author, type: r.type, title: r.title, text: r.text, created_at: r.created_at, events: n });
  }
  events.sort((a, b) => a.t - b.t);
  return { events, posts };
}

function bucketDaily(events) {
  const m = new Map();
  for (const e of events) {
    const k = new Date(e.t).toISOString().slice(0, 10);
    if (!m.has(k)) m.set(k, { users: new Set(), views: 0 });
    m.get(k).users.add(e.user);
    m.get(k).views++;
  }
  return m;
}

function windowStats(events, firstSeen, cutoffMs, label) {
  const slice = events.filter(e => e.t >= cutoffMs);
  const users = new Set(slice.map(e => e.user));
  const daily = bucketDaily(slice);
  let sum = 0; for (const d of daily.values()) sum += d.users.size;
  let newViewers = 0;
  for (const u of users) if (firstSeen.get(u) >= cutoffMs) newViewers++;
  return {
    window: label,
    uniqueViewers: users.size,
    viewEvents: slice.length,
    activeDays: daily.size,
    avgDaily: daily.size ? (sum / daily.size).toFixed(1) : '0.0',
    newViewers,
  };
}

(async () => {
  const dbPath = await resolveDb();
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const { events, posts } = loadEvents(db);
  db.close();

  if (!events.length) {
    console.log('No view events found.');
    return;
  }
  const lastEvent = events[events.length - 1].t;
  const firstSeen = new Map();
  for (const e of events) if (!firstSeen.has(e.user) || e.t < firstSeen.get(e.user)) firstSeen.set(e.user, e.t);

  const c = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

  console.log('\n=== GROWTH REPORT — post_view audience ===');
  console.log('DB: ' + dbPath);
  console.log('Latest view event: ' + c(lastEvent) + ' (' + ((now - lastEvent) / 3600000).toFixed(1) + 'h ago)');
  console.log('Total view events: ' + events.length + ' | unique viewers ever: ' + firstSeen.size + ' | posts with views: ' + posts.length);

  const windows = [
    windowStats(events, firstSeen, now - DAY, 'last 24h'),
    windowStats(events, firstSeen, now - 7 * DAY, 'last 7d'),
    windowStats(events, firstSeen, now - 30 * DAY, 'last 30d'),
    windowStats(events, firstSeen, now - 60 * DAY, 'last 60d'),
  ];
  console.log('\n--- Window summary (newViewers = first-ever view in window) ---');
  console.table(windows);

  const dailyAll = [...bucketDaily(events).entries()]
    .map(([day, v]) => ({ day, uniqueViewers: v.users.size, viewEvents: v.views }))
    .sort((a, b) => a.day.localeCompare(b.day));
  console.log('\n--- Daily (last 30 active days) ---');
  console.table(dailyAll.slice(-30));

  const weekStart = (t) => {
    const d = new Date(t);
    const w = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay()));
    return w.toISOString().slice(0, 10);
  };
  const weekMap = new Map();
  for (const e of events) {
    const k = weekStart(e.t);
    if (!weekMap.has(k)) weekMap.set(k, { users: new Set(), views: 0 });
    weekMap.get(k).users.add(e.user);
    weekMap.get(k).views++;
  }
  const weeks = [...weekMap.entries()].map(([week, v]) => {
    let neu = 0;
    for (const u of v.users) if (weekStart(firstSeen.get(u)) === week) neu++;
    return { week, wau: v.users.size, viewEvents: v.views, newViewers: neu };
  }).sort((a, b) => a.week.localeCompare(b.week));
  console.log('\n--- Weekly (last 8 weeks) ---');
  console.table(weeks.slice(-8));

  const monthMap = new Map();
  for (const e of events) {
    const k = new Date(e.t).toISOString().slice(0, 7);
    if (!monthMap.has(k)) monthMap.set(k, { users: new Set(), views: 0 });
    monthMap.get(k).users.add(e.user);
    monthMap.get(k).views++;
  }
  const months = [...monthMap.entries()].map(([month, v]) => {
    let neu = 0;
    for (const u of v.users) if (new Date(firstSeen.get(u)).toISOString().slice(0, 7) === month) neu++;
    return { month, mau: v.users.size, viewEvents: v.views, newViewers: neu };
  }).sort((a, b) => a.month.localeCompare(b.month));
  console.log('\n--- Monthly ---');
  console.table(months);

  const postViewers = new Map();
  for (const e of events) {
    if (!postViewers.has(e.post)) postViewers.set(e.post, { users: new Set(), views: 0, users7: new Set(), views7: 0 });
    const p = postViewers.get(e.post);
    p.users.add(e.user);
    p.views++;
    if (e.t >= now - 7 * DAY) { p.users7.add(e.user); p.views7++; }
  }
  const postMeta = new Map(posts.map(p => [p.id, p]));
  const snippet = (p) => p ? (String(p.title || p.text || '').replace(/\s+/g, ' ').slice(0, 48) || '—') : '—';
  const topAll = [...postViewers.entries()]
    .map(([id, v]) => {
      const m = postMeta.get(id) || {};
      return { id: String(id).slice(0, 8), author: m.author, type: m.type, posted: String(m.created_at || '').slice(0, 10), uniqueViewers: v.users.size, viewEvents: v.views, post: snippet(m) };
    })
    .sort((a, b) => b.uniqueViewers - a.uniqueViewers);
  console.log('\n--- Top posts by unique viewers (all time, top 10) ---');
  console.table(topAll.slice(0, 10));

  const top7 = [...postViewers.entries()]
    .filter(([, v]) => v.users7.size > 0)
    .map(([id, v]) => {
      const m = postMeta.get(id) || {};
      return { id: String(id).slice(0, 8), author: m.author, type: m.type, posted: String(m.created_at || '').slice(0, 10), uniqueViewers7d: v.users7.size, viewEvents7d: v.views7, post: snippet(m) };
    })
    .sort((a, b) => b.uniqueViewers7d - a.uniqueViewers7d);
  console.log('\n--- Top posts by unique viewers (last 7d, top 10) ---');
  console.table(top7.slice(0, 10));

  const viewerMap = new Map();
  for (const e of events) {
    if (!viewerMap.has(e.user)) viewerMap.set(e.user, { views: 0, views30: 0, views7: 0, first: e.t, last: e.t, posts: new Set() });
    const u = viewerMap.get(e.user);
    u.views++; u.last = Math.max(u.last, e.t); u.posts.add(e.post);
    if (e.t >= now - 30 * DAY) u.views30++;
    if (e.t >= now - 7 * DAY) u.views7++;
  }
  const topViewers = [...viewerMap.entries()]
    .sort((a, b) => b[1].views30 - a[1].views30 || b[1].views - a[1].views)
    .slice(0, 15)
    .map(([user, u]) => ({ username: user, views30d: u.views30, views7d: u.views7, viewsTotal: u.views, postsViewed: u.posts.size, firstView: c(u.first), lastView: c(u.last) }));
  console.log('\n--- Top viewers (last 30d, top 15) ---');
  console.table(topViewers);

  const activeViewers7 = [...viewerMap.values()].filter(u => u.last >= now - 7 * DAY).length;
  const activeViewers30 = [...viewerMap.values()].filter(u => u.last >= now - 30 * DAY).length;
  console.log('\nViewers active in last 7d: ' + activeViewers7 + ' | last 30d: ' + activeViewers30);
  console.log('\nNOTE: Posts.views dedupes by username per post — counts are first-time views only (repeat views are not recorded).');
})().catch(e => { console.error('growth-report failed:', e.message); process.exitCode = 1; });
