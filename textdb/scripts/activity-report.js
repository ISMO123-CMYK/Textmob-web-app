// activity-report.js — trailing-window activity report straight out of TextDB
// (local SQLite engine, optionally the latest Backblaze B2 snapshot).
//
// Reports, for the last N days (default 7):
//   • new users (signups) — users.created_at
//   • active users — distinct viewers with at least one view in the window
//   • most active users, ranked by post views + snap views
//
// Views live in Posts.views: an array of { username, time } written by the
// `post_view` socket event (unique per user per post). Snaps are ordinary Posts
// rows with type='snap', so snap views are the same array on those rows.
//
// Usage:
//   node textdb/scripts/activity-report.js                # local engine (fast path)
//   node textdb/scripts/activity-report.js --from-b2      # fetch latest B2 snapshot + newer row events
//   node textdb/scripts/activity-report.js --days 14 --top 25
//   node textdb/scripts/activity-report.js --json
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openTextDbSync } = require('../index');
const { Engine } = require('../engine');
const { createStorage } = require('../b2');
const { downloadGunzip, replayObjectsAfter } = require('../replicator');

const NS = 'main';

// ── args ─────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const opts = { days: 7, top: 15, json: false, fromB2: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const parts = a.slice(2).split('=');
  const key = parts[0];
  const val = parts.length > 1 ? parts[1] : argv[++i];
  if (key === 'days') opts.days = Math.max(1, Number(val) || 7);
  else if (key === 'top') opts.top = Math.max(1, Number(val) || 15);
  else if (key === 'json') { opts.json = true; i--; }
  else if (key === 'from-b2') { opts.fromB2 = true; i--; }
  else if (key === 'help' || key === 'h') {
    console.log('Usage: node textdb/scripts/activity-report.js [--days N] [--top N] [--from-b2] [--json]');
    process.exit(0);
  }
}

// ── data source ─────────────────────────────────────────────────────────────
async function openSource() {
  if (!opts.fromB2) {
    const db = openTextDbSync();
    await db.ready;
    return {
      engine: db.engines[0].engine,
      source: 'local engine ' + path.join(db.dir, NS + '.db'),
      close: () => { for (const e of db.engines) { try { e.engine.close(); } catch {} } },
    };
  }

  // Fetch the newest snapshot from Backblaze, then replay any row events that
  // landed after it (same restore path as textdb/index.js).
  const storage = createStorage(process.env);
  if (storage.kind !== 'b2') throw new Error('TEXTDB_B2_* env vars missing — cannot fetch from Backblaze');
  const mbuf = await storage.get('manifest-' + NS + '.json');
  if (!mbuf) throw new Error('no manifest-' + NS + '.json in bucket ' + (storage.bucket || ''));
  const manifest = JSON.parse(mbuf.toString('utf8'));
  if (!manifest.latest) throw new Error('manifest has no latest snapshot pointer');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'textdb-report-'));
  const dbPath = path.join(tmpDir, NS + '.db');
  await downloadGunzip(storage, manifest.latest, dbPath, manifest.sha256);
  const engine = new Engine(dbPath);
  let replayed = 0;
  try {
    replayed = await replayObjectsAfter(storage, engine, NS, manifest.ts);
  } catch (e) {
    console.error('[activity] row-event replay failed (report may miss the last minutes): ' + e.message);
  }
  return {
    engine,
    source: 'B2 snapshot ' + manifest.latest + ' @ ' + manifest.ts + ' + ' + replayed + ' newer row events',
    snapshotTs: manifest.ts,
    close: () => { try { engine.close(); } catch {} fs.rmSync(tmpDir, { recursive: true, force: true }); },
  };
}

function hasTable(engine, table) {
  try { return !!engine.rawGet("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table]); }
  catch { return false; }
}
function hasColumn(engine, table, col) {
  try { return engine.rawAll('PRAGMA table_info("' + table + '")').some(c => c.name === col); }
  catch { return false; }
}

// ── report ──────────────────────────────────────────────────────────────────
async function main() {
  // init chatter ("[textdb] storage: …", restore logs) must not corrupt --json
  const origLog = console.log;
  if (opts.json) console.log = (...args) => console.error(...args);
  let src;
  try { src = await openSource(); } finally { console.log = origLog; }
  try {
    const engine = src.engine;
    const now = Date.now();
    const cutoff = now - opts.days * 86400000;
    const cutoffIso = new Date(cutoff).toISOString();
    const nowIso = new Date(now).toISOString();

    // new users
    const newUsers = [];
    if (hasTable(engine, 'users')) {
      const cols = engine.rawAll('PRAGMA table_info("users")').map(c => c.name);
      const sel = ['username', 'fullname', 'created_at'].filter(c => cols.includes(c)).join(', ');
      for (const u of engine.rawAll('SELECT ' + sel + ' FROM "users"', [])) {
        const t = u.created_at ? Date.parse(u.created_at) : NaN;
        if (Number.isFinite(t) && t >= cutoff) newUsers.push({ username: u.username, fullname: u.fullname || '', created_at: u.created_at, t });
      }
    }
    newUsers.sort((a, b) => a.t - b.t);
    const signupsByDay = {};
    for (const u of newUsers) {
      const day = u.created_at.slice(0, 10);
      signupsByDay[day] = (signupsByDay[day] || 0) + 1;
    }

    // views (post + snap) inside the window
    const perUser = new Map();
    let postViews = 0, snapViews = 0, undatedViews = 0;
    const postViewers = new Set(), snapViewers = new Set();
    const windowDays = {};
    if (hasTable(engine, 'Posts') && hasColumn(engine, 'Posts', 'views')) {
      for (const p of engine.rawAll('SELECT id, type, views FROM "Posts"', [])) {
        let views;
        try { views = JSON.parse(p.views); } catch { continue; }
        if (!Array.isArray(views)) continue;
        const isSnap = p.type === 'snap';
        for (const v of views) {
          const username = typeof v === 'string' ? v : v && v.username;
          if (!username) continue;
          const t = v && v.time ? Date.parse(v.time) : NaN;
          if (!Number.isFinite(t)) { undatedViews++; continue; } // no timestamp → can't place in the window
          if (t < cutoff || t > now) continue;
          if (isSnap) { snapViews++; snapViewers.add(username); }
          else { postViews++; postViewers.add(username); }
          const day = new Date(t).toISOString().slice(0, 10);
          windowDays[day] = windowDays[day] || { posts: 0, snaps: 0 };
          if (isSnap) windowDays[day].snaps++; else windowDays[day].posts++;
          let e = perUser.get(username);
          if (!e) { e = { username, post_views: 0, snap_views: 0, total: 0 }; perUser.set(username, e); }
          if (isSnap) e.snap_views++; else e.post_views++;
          e.total++;
        }
      }
    }

    const activeUsers = [...perUser.values()].sort((a, b) => b.total - a.total || a.username.localeCompare(b.username));
    const activeSet = new Set([...postViewers, ...snapViewers]);

    const report = {
      window: { days: opts.days, from: cutoffIso, to: nowIso },
      source: src.source,
      signups: {
        count: newUsers.length,
        byDay: signupsByDay,
        users: newUsers.map(u => ({ username: u.username, fullname: u.fullname, created_at: u.created_at })),
      },
      activity: {
        activeUsers: activeSet.size,
        postViews: postViews,
        snapViews: snapViews,
        totalViews: postViews + snapViews,
        postViewers: postViewers.size,
        snapViewers: snapViewers.size,
        viewsWithoutTimestamp: undatedViews,
        byDay: windowDays,
      },
      mostActiveUsers: activeUsers.slice(0, opts.top),
    };

    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    const pad = (s, n) => String(s).padEnd(n);
    const num = (n) => String(n).padStart(6);
    const line = '─'.repeat(74);
    const out = [];
    out.push(line);
    out.push(' TextDB activity report — last ' + opts.days + ' days');
    out.push(' source : ' + src.source);
    out.push(' window : ' + cutoffIso + '  →  ' + nowIso);
    out.push(line);

    out.push('');
    out.push('NEW USERS (signups in window)');
    out.push('  count : ' + report.signups.count);
    const days = Object.keys(signupsByDay).sort();
    for (const d of days) out.push('    ' + d + '  ' + signupsByDay[d]);
    if (!days.length) out.push('    (none)');
    if (report.signups.users.length) {
      out.push('  users :');
      for (const u of report.signups.users) {
        out.push('    ' + u.created_at.slice(0, 10) + '  @' + u.username + (u.fullname ? '  ' + u.fullname : ''));
      }
    }

    out.push('');
    out.push('VIEWS IN WINDOW');
    out.push('  active users (viewed ≥1 post or snap) : ' + report.activity.activeUsers);
    out.push('  post views : ' + num(postViews) + '   distinct viewers: ' + postViewers.size);
    out.push('  snap views : ' + num(snapViews) + '   distinct viewers: ' + snapViewers.size);
    out.push('  all views  : ' + num(postViews + snapViews));
    if (undatedViews) out.push('  (excluded ' + undatedViews + ' view entries with no timestamp)');

    out.push('');
    out.push('MOST ACTIVE USERS — top ' + report.mostActiveUsers.length + ' by views');
    out.push('  ' + pad('#', 4) + pad('user', 22) + pad('post views', 12) + pad('snap views', 12) + 'total');
    report.mostActiveUsers.forEach((u, i) => {
      out.push('  ' + pad(String(i + 1), 4) + pad('@' + u.username, 22) + pad(u.post_views, 12) + pad(u.snap_views, 12) + u.total);
    });
    if (!report.mostActiveUsers.length) out.push('  (no views recorded in the window)');
    out.push(line);

    console.log(out.join('\n'));
  } finally {
    try { src.close(); } catch {}
  }
}

main()
  .then(() => process.exit(0))
  .catch(e => { console.error('[activity] FATAL:', e && e.stack || e); process.exit(1); });
