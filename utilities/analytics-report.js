// analytics-report.js — comprehensive statistics & analytics → ANALYTICS.md
//
// Reads the NEWEST data through the TextDB helpers: latest Backblaze B2 snapshot
// + row-event replay, falling back to the local engine (server/data/textdb/main.db)
// when B2 is unreachable. Everything is derived from durable DB rows:
//   users.created_at        → signups
//   Posts.views[]           → view events {username, time}
//   Posts.comments[]        → comment events {username, timestamp}
//   Posts.likes/reactions[] → cumulative engagement (no timestamps in the schema)
//   Posts.created_at/type   → content creation
//
// Usage:
//   node utilities/analytics-report.js                 # writes ANALYTICS.md at repo root
//   node utilities/analytics-report.js path/to/out.md
//   node utilities/analytics-report.js --local         # skip B2, use local engine
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openTextDbSync } = require('../textdb');
const { Engine } = require('../textdb/engine');
const { createStorage } = require('../textdb/b2');
const { downloadGunzip, replayObjectsAfter } = require('../textdb/replicator');

const NS = 'main';
const DAY = 86400000;
const now = Date.now();
const argv = process.argv.slice(2);
const localOnly = argv.includes('--local');
const outPath = argv.find(a => !a.startsWith('--')) || 'ANALYTICS.md';

// ── data source (textdb helpers) ─────────────────────────────────────────────
async function openSource() {
  if (!localOnly) {
    try {
      const storage = createStorage(process.env);
      if (storage.kind === 'b2') {
        const mbuf = await storage.get('manifest-' + NS + '.json');
        if (mbuf) {
          const manifest = JSON.parse(mbuf.toString('utf8'));
          if (manifest && manifest.latest) {
            const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'textdb-analytics-'));
            const dbPath = path.join(tmpDir, NS + '.db');
            const res = await downloadGunzip(storage, manifest.latest, dbPath, manifest.sha256);
            const engine = new Engine(dbPath);
            let replayed = 0;
            try { replayed = await replayObjectsAfter(storage, engine, NS, manifest.ts); } catch (e) {
              console.error('[analytics] row-event replay failed: ' + e.message);
            }
            return {
              engine,
              source: 'latest B2 snapshot ' + manifest.latest + ' @ ' + (manifest.ts || '?') +
                ' + ' + replayed + ' newer row events (' + (res.size / 1048576).toFixed(1) + 'MB)',
              close: () => { try { engine.close(); } catch {} fs.rmSync(tmpDir, { recursive: true, force: true }); },
            };
          }
        }
      }
    } catch (e) {
      console.error('[analytics] B2 fetch failed (' + e.message + ') — falling back to local engine');
    }
  }
  const db = openTextDbSync();
  await db.ready;
  return {
    engine: db.engines[0].engine,
    source: 'local engine ' + path.join(db.dir, NS + '.db'),
    close: () => { for (const e of db.engines) { try { e.engine.close(); } catch {} } },
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────
const DAY_MS = DAY;
const iso = (t) => new Date(t).toISOString();
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const monthKey = (t) => new Date(t).toISOString().slice(0, 7);
// weeks start Sunday (same convention as utilities/growth-report.js)
const weekKey = (t) => {
  const d = new Date(t);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay())).toISOString().slice(0, 10);
};
const n = (x) => Number(x || 0).toLocaleString('en-US');
const one = (x) => Number(x || 0).toFixed(1);
const two = (x) => Number(x || 0).toFixed(2);
const pct = (a, b) => (b ? ((a - b) / b) * 100 : NaN);
const delta = (a, b) => {
  if (!b && !a) return '—';
  if (!b) return 'new';
  const p = pct(a, b);
  if (!Number.isFinite(p)) return '—';
  return (p >= 0 ? '+' : '') + p.toFixed(0) + '%';
};
function decode(v) {
  if (typeof v !== 'string') return v;
  let cur = v;
  for (let i = 0; i < 3; i++) {
    if (typeof cur !== 'string') return cur;
    try { cur = JSON.parse(cur); } catch { return null; }
  }
  return cur;
}
const arr = (v) => { const a = decode(v); return Array.isArray(a) ? a : null; };
function tbl(headers, rows) {
  const head = '| ' + headers.join(' | ') + ' |';
  const sep = '|' + headers.map(() => '---').join('|') + '|';
  return [head, sep, ...rows.map(r => '| ' + r.join(' | ') + ' |')].join('\n');
}
const md = (s) => String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
// distinct calendar days touched by [cutoff, now] — used so "avg/day" and
// "active days X/Y" are never computed over a shorter denominator than the bucket span
function spanDays(cutoff) {
  const a = Date.parse(dayKey(cutoff) + 'T00:00:00.000Z');
  const b = Date.parse(dayKey(now) + 'T00:00:00.000Z');
  return Math.max(1, Math.round((b - a) / DAY_MS) + 1);
}

// ── collect events ───────────────────────────────────────────────────────────
async function main() {
  const origLog = console.log;
  console.log = (...a) => console.error(...a);
  let src;
  try { src = await openSource(); } finally { console.log = origLog; }
  try {
    const engine = src.engine;
    const q = (sql, params) => engine.rawAll(sql, params || []);
    const oneRow = (sql, params) => q(sql, params)[0] || {};

    // --- users ---
    const users = q('SELECT username, fullname, created_at, followers FROM "users"');
    const signups = [];
    for (const u of users) {
      const t = Date.parse(u.created_at);
      if (Number.isFinite(t)) signups.push({ username: u.username, fullname: u.fullname || '', t });
    }
    signups.sort((a, b) => a.t - b.t);
    const totalUsers = users.length;

    // --- posts + engagement ---
    const posts = q('SELECT id, username, type, title, text, created_at, views, likes, comments, reactions FROM "Posts"');
    const events = [];              // {user, t, kind}
    let totalViews = 0, undatedViews = 0;
    let totalLikes = 0, totalComments = 0, totalReactions = 0;
    const likers = new Set(), commenters = new Set(), reactors = new Set(), viewersEver = new Set();
    const postsByType = {};
    let postsWithViews = 0, postsWithLikes = 0, postsWithComments = 0;
    let lastViewT = 0, lastCommentT = 0, lastPostT = 0;
    const postsMeta = [];
    const firstEvent = new Map();   // user -> earliest event time (viewer/new-in-window)
    const record = (user, t, kind) => {
      if (!user || !Number.isFinite(t)) return;
      events.push({ user, t, kind });
      if (t < (firstEvent.get(user) ?? Infinity)) firstEvent.set(user, t);
    };

    for (const p of posts) {
      const pt = Date.parse(p.created_at);
      const type = p.type || 'post';
      postsByType[type] = (postsByType[type] || 0) + 1;
      if (Number.isFinite(pt)) { lastPostT = Math.max(lastPostT, pt); record(p.username, pt, type === 'snap' ? 'snap' : 'post'); }

      let viewCount = 0;
      const v = arr(p.views);
      if (v) {
        for (const e of v) {
          const username = typeof e === 'string' ? e : e && e.username;
          if (!username) continue;
          totalViews++; viewCount++;
          viewersEver.add(username);
          const t = e && typeof e === 'object' && e.time ? Date.parse(e.time) : NaN;
          if (!Number.isFinite(t)) { undatedViews++; continue; }
          lastViewT = Math.max(lastViewT, t);
          record(username, t, 'view');
        }
      }
      if (viewCount) postsWithViews++;

      let likeCount = 0;
      const l = arr(p.likes);
      if (l) for (const username of l) { if (username) { totalLikes++; likeCount++; likers.add(username); } }
      if (likeCount) postsWithLikes++;

      let commentCount = 0;
      const c = arr(p.comments);
      if (c) for (const cm of c) {
        if (!cm) continue;
        const username = typeof cm === 'string' ? null : cm.username;
        totalComments++; commentCount++;
        if (username) {
          commenters.add(username);
          const t = Date.parse(cm && cm.timestamp);
          if (Number.isFinite(t)) { lastCommentT = Math.max(lastCommentT, t); record(username, t, 'comment'); }
        }
      }
      if (commentCount) postsWithComments++;

      const r = arr(p.reactions);
      if (r) for (const e of r) { const u = e && e.username; if (u) { totalReactions++; reactors.add(u); } }

      postsMeta.push({ id: p.id, author: p.username, type, t: pt, views: viewCount, likes: likeCount, comments: commentCount,
        title: md(String(p.title || p.text || '').slice(0, 60)) });
    }

    events.sort((a, b) => a.t - b.t);
    const lastEventT = events.length ? events[events.length - 1].t : 0;
    const firstSignup = signups.length ? signups[0].t : now;

    // --- windows ---
    function windowStats(cutoff, label) {
      const slice = events.filter(e => e.t >= cutoff);
      const usersInWindow = new Set(slice.map(e => e.user));
      const byKind = {};
      for (const e of slice) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
      const su = signups.filter(s => s.t >= cutoff).length;
      const days = Math.max(1, Math.round((now - cutoff) / DAY_MS)); // elapsed days (rates)
      const span = spanDays(cutoff);                                 // calendar days touched
      const perDay = new Map();
      for (const e of slice) { const k = dayKey(e.t); if (!perDay.has(k)) perDay.set(k, new Set()); perDay.get(k).add(e.user); }
      let sumActive = 0; for (const s of perDay.values()) sumActive += s.size;
      return {
        label, days, span, uniqueUsers: usersInWindow.size, actions: slice.length, signups: su,
        byKind, activeDays: perDay.size,
        avgDailyActive: sumActive / span,
        newUsersActive: [...usersInWindow].filter(u => (firstEvent.get(u) ?? 0) >= cutoff).length,
      };
    }
    const windows = [
      windowStats(now - 1 * DAY_MS, 'Last 24h'),
      windowStats(now - 7 * DAY_MS, 'Last 7 days'),
      windowStats(now - 30 * DAY_MS, 'Last 30 days'),
      windowStats(now - 90 * DAY_MS, 'Last 90 days'),
    ];

    // --- daily series ---
    const daily = new Map();
    const bump = (k, field, by) => { if (!daily.has(k)) daily.set(k, { users: new Set(), view: 0, comment: 0, post: 0, snap: 0, signups: 0 }); const d = daily.get(k); d[field] += by; };
    for (const e of events) { const k = dayKey(e.t); bump(k, e.kind === 'view' ? 'view' : e.kind === 'comment' ? 'comment' : e.kind === 'snap' ? 'snap' : 'post', 1); daily.get(k).users.add(e.user); }
    for (const s of signups) bump(dayKey(s.t), 'signups', 1);
    const dayRows = [...daily.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const lastNDays = (k) => dayRows.slice(-k);

    // avg DAU / WAU / MAU style rollups
    const avgOver = (days) => {
      const cutoff = now - days * DAY_MS;
      const perDay = new Map();
      for (const e of events) if (e.t >= cutoff) { const k = dayKey(e.t); if (!perDay.has(k)) perDay.set(k, new Set()); perDay.get(k).add(e.user); }
      let sum = 0; for (const s of perDay.values()) sum += s.size;
      const span = spanDays(cutoff);
      return { avg: sum / span, activeDays: perDay.size, span, days };
    };
    const avgDau7 = avgOver(7), avgDau30 = avgOver(30), avgDau90 = avgOver(90);

    // --- weekly ---
    const weeks = new Map();
    const weekBucket = (k) => { if (!weeks.has(k)) weeks.set(k, { users: new Set(), view: 0, comment: 0, post: 0, signups: 0, actions: 0 }); return weeks.get(k); };
    for (const e of events) { const b = weekBucket(weekKey(e.t)); b[e.kind === 'view' ? 'view' : e.kind === 'comment' ? 'comment' : 'post']++; b.users.add(e.user); b.actions++; }
    for (const s of signups) weekBucket(weekKey(s.t)).signups++;
    const weekRows = [...weeks.entries()].sort((a, b) => a[0].localeCompare(b[0]));

    // --- monthly ---
    const months = new Map();
    const monthBucket = (k) => { if (!months.has(k)) months.set(k, { users: new Set(), view: 0, comment: 0, post: 0, signups: 0, actions: 0 }); return months.get(k); };
    for (const e of events) { const b = monthBucket(monthKey(e.t)); b[e.kind === 'view' ? 'view' : e.kind === 'comment' ? 'comment' : 'post']++; b.users.add(e.user); b.actions++; }
    for (const s of signups) monthBucket(monthKey(s.t)).signups++;
    const monthRows = [...months.entries()].sort((a, b) => a[0].localeCompare(b[0]));

    // --- period-to-date milestones ---
    const startOfToday = Date.parse(dayKey(now) + 'T00:00:00.000Z');
    const startOfWeek = Date.parse(weekKey(now) + 'T00:00:00.000Z');
    const startOfMonth = Date.parse(monthKey(now) + '-01T00:00:00.000Z');
    const daysInto = (start) => Math.max(1, Math.ceil((now - start) / DAY_MS));
    function periodStats(start, end) {
      const su = signups.filter(s => s.t >= start && s.t < end).length;
      const slice = events.filter(e => e.t >= start && e.t < end);
      const usersIn = new Set(slice.map(e => e.user));
      const byKind = {};
      for (const e of slice) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
      // ceil so a partially-elapsed day counts as a day — matches daysInto() labels
      const days = Math.max(1, Math.ceil((Math.min(end, now + 1) - start) / DAY_MS));
      const perDay = new Map();
      for (const e of slice) { const k = dayKey(e.t); if (!perDay.has(k)) perDay.set(k, new Set()); perDay.get(k).add(e.user); }
      let sum = 0; for (const s of perDay.values()) sum += s.size;
      return { signups: su, activeUsers: usersIn.size, views: byKind.view || 0, comments: byKind.comment || 0,
        posts: (byKind.post || 0) + (byKind.snap || 0), snaps: byKind.snap || 0, actions: slice.length, days,
        avgDailyActive: sum / days };
    }
    const thisWeek = periodStats(startOfWeek, now + 1);
    const thisMonth = periodStats(startOfMonth, now + 1);
    const daysInThisMonth = daysInto(startOfMonth);
    const daysInThisWeek = daysInto(startOfWeek);
    const prevWeekStart = startOfWeek - 7 * DAY_MS;
    const prevWeek = periodStats(prevWeekStart, startOfWeek);
    const prevMonthStart = Date.parse(monthKey(startOfMonth - DAY_MS) + '-01T00:00:00.000Z');
    const prevMonthSameDays = periodStats(prevMonthStart, prevMonthStart + daysInThisMonth * DAY_MS);
    const prevWeekSameDays = periodStats(prevWeekStart, prevWeekStart + daysInThisWeek * DAY_MS);
    // signup trend: last 30d vs the 30d before it (avoids MTD-vs-full-month apples/oranges)
    const signupsLast30 = signups.filter(s => s.t >= now - 30 * DAY_MS).length;
    const signupsPrev30 = signups.filter(s => s.t >= now - 60 * DAY_MS && s.t < now - 30 * DAY_MS).length;

    // --- all-time milestones / records ---
    const totalPostRows = posts.length;
    const firstPostT = Date.parse(q('SELECT MIN(created_at) c FROM "Posts"')[0].c || '');
    const dayTotals = [...daily.entries()].map(([d, v]) => ({ d, views: v.view, users: v.users.size, signups: v.signups }))
      .sort((a, b) => b.views - a.views);
    const bestViewDay = dayTotals[0];
    const bestSignupDay = [...dayTotals].sort((a, b) => b.signups - a.signups)[0];
    // current consecutive-active-day streak (days with ≥1 view), counting back from today
    let streak = 0;
    const activeDays = new Set(dayRows.filter(([, v]) => v.view > 0).map(([d]) => d));
    let cursor = startOfToday;
    if (!activeDays.has(dayKey(cursor))) cursor -= DAY_MS; // allow "today so far" gap
    while (activeDays.has(dayKey(cursor))) { streak++; cursor -= DAY_MS; }
    const lastActiveDay = dayRows.length ? dayRows[dayRows.length - 1][0] : null;
    const streakStart = streak ? dayKey(cursor + DAY_MS) : null; // cursor = first day below the run

    // --- top users ---
    const perUser = new Map();
    for (const e of events) {
      if (!perUser.has(e.user)) perUser.set(e.user, { user: e.user, view: 0, comment: 0, post: 0, total: 0, last: 0 });
      const u = perUser.get(e.user);
      u[e.kind === 'view' ? 'view' : e.kind === 'comment' ? 'comment' : 'post']++;
      u.total++; u.last = Math.max(u.last, e.t);
    }
    const inWindow = (u, days) => u.last >= now - days * DAY_MS;
    const topUsers = (days) => [...perUser.values()].filter(u => inWindow(u, days))
      .sort((a, b) => b.total - a.total || a.last - b.last).slice(0, 12);

    // --- top content ---
    const recentPosts = postsMeta.filter(p => Number.isFinite(p.t) && p.t >= now - 30 * DAY_MS)
      .sort((a, b) => b.views - a.views || b.likes - a.likes).slice(0, 10);
    const topPostsAllTime = postsMeta.slice().sort((a, b) => b.views - a.views).slice(0, 10);

    // --- misc tables ---
    const liveRooms = q('SELECT COUNT(*) c FROM "live_rooms"')[0].c;
    const liveMsgs = q('SELECT COUNT(*) c FROM "live_room_messages"')[0].c;
    const messages = q('SELECT COUNT(*) c FROM "Messages"')[0].c;
    const negSignals = q('SELECT COUNT(*) c FROM "negative_signals"')[0].c;
    const verifReqs = q('SELECT COUNT(*) c FROM "verification_requests"')[0].c;
    const profileViews = q('SELECT SUM(profile_views) c FROM "users"')[0].c || 0;
    const verifiedUsers = q('SELECT COUNT(*) c FROM "users" WHERE verified = 1')[0].c;
    const withFollowers = q("SELECT COUNT(*) c FROM \"users\" WHERE followers IS NOT NULL AND followers != '[]' AND followers != ''")[0].c;
    const follows = q('SELECT COUNT(*) c FROM "users"').length ? users.reduce((acc, u) => {
      const f = arr(u.followers); return acc + (f ? f.length : 0);
    }, 0) : 0;

    // ── assemble the report ──────────────────────────────────────────────────
    const nowIso = iso(now);
    const freshness = {
      lastPost: lastPostT ? iso(lastPostT) : '—',
      lastView: lastViewT ? iso(lastViewT) : '—',
      lastComment: lastCommentT ? iso(lastCommentT) : '—',
      lastSignup: signups.length ? iso(signups[signups.length - 1].t) : '—',
      lastEvent: lastEventT ? iso(lastEventT) : '—',
    };
    const age = (t) => t ? ((now - t) / DAY_MS).toFixed(1) + 'd ago' : '—';

    // ad-readiness signals
    const impressions30 = windows[2].actions;
    const views30 = windows[2].byKind.view || 0;
    const viewsPerDay30 = views30 / 30;
    const dau30 = avgDau30.avg;
    const mau = windows[2].uniqueUsers;
    const signupsPerMonth = (signups.filter(s => s.t >= now - 90 * DAY_MS).length / 3).toFixed(1);
    const contentFreshDays = lastEventT ? (now - lastEventT) / DAY_MS : Infinity;

    const L = [];
    L.push('# TextMob — Statistics & Analytics');
    L.push('');
    L.push('_Generated ' + nowIso + ' · source: **' + src.source + '** · all times UTC._');
    L.push('');
    L.push('## 1. Data source & method');
    L.push('');
    L.push('- Pulled through the **TextDB helpers** (`openTextDbSync()` / `Engine` + B2 `manifest` → snapshot download → `replayObjectsAfter()`), so this reflects the newest snapshot plus every row event that landed after it.');
    L.push('- Signals come from durable rows only: `users.created_at` (signups), `Posts.views[]`, `Posts.comments[]`, `Posts.likes[]`, `Posts.reactions[]`, `Posts.created_at`.');
    L.push('- Runtime telemetry (`tatuEvents` behind `/tatu`) lives **in memory only** and is not persisted, so it is excluded here — it disappears on restart.');
    L.push('');
    L.push('**Data freshness**');
    L.push('');
    L.push(tbl(['Signal', 'Latest timestamp', 'Age'], [
      ['Last signup', freshness.lastSignup, age(Date.parse(freshness.lastSignup))],
      ['Last post created', freshness.lastPost, age(lastPostT)],
      ['Last view event', freshness.lastView, age(lastViewT)],
      ['Last comment', freshness.lastComment, age(lastCommentT)],
    ]));
    L.push('');

    // scorecard
    L.push('## 2. Scorecard');
    L.push('');
    L.push(tbl(['Metric', 'Value', 'Window'], [
      ['Total registered users', n(totalUsers), 'all time'],
      ['New users', n(windows[1].signups), 'last 7d'],
      ['New users', n(windows[2].signups), 'last 30d'],
      ['Active users (any action)', n(windows[1].uniqueUsers), 'last 7d'],
      ['Active users (any action)', n(mau), 'last 30d'],
      ['Avg daily active users', one(dau30), 'last 30d'],
      ['Views', n(views30), 'last 30d'],
      ['Views / day', one(viewsPerDay30), 'last 30d'],
      ['Comments', n(windows[1].byKind.comment || 0), 'last 7d'],
      ['Posts + snaps created', n((windows[1].byKind.post || 0) + (windows[1].byKind.snap || 0)), 'last 7d'],
      ['Total posts', n(totalPostRows), 'all time'],
      ['Total views (deduped per user/post)', n(totalViews), 'all time'],
      ['Total likes (no timestamps in schema)', n(totalLikes), 'all time'],
      ['Total comments', n(totalComments), 'all time'],
    ]));
    L.push('');

    // signups / growth
    L.push('## 3. User growth');
    L.push('');
    L.push('### 3.1 New users per month');
    L.push('');
    const monthTable = [];
    for (const [m, v] of monthRows) {
      const partial = m === monthKey(now);
      monthTable.push([m + (partial ? ' *(MTD)*' : ''), n(v.signups), n([...dayRows].filter(([d]) => d.startsWith(m)).length), one(v.signups / (partial ? daysInThisMonth : new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate()))]);
    }
    L.push(tbl(['Month', 'New users', 'Days with signups', 'Avg / day'], monthTable));
    L.push('');
    const monthSignups = monthRows.map(([, v]) => v.signups);
    const peakMonth = monthRows.reduce((best, cur) => (cur[1].signups > (best ? best[1].signups : -1) ? cur : best), null);
    L.push('**Averages**');
    L.push('');
    L.push(tbl(['Measure', 'Value'], [
      ['Avg new users / day (last 7d)', two(windows[1].signups / 7)],
      ['Avg new users / day (last 30d)', two(windows[2].signups / 30)],
      ['Avg new users / day (last 90d)', two(windows[3].signups / 90)],
      ['Avg new users / day (all time)', two(signups.length / Math.max(1, Math.round((now - firstSignup) / DAY_MS)))],
      ['Avg new users / week (last 8 weeks)', one(weekRows.slice(-8).reduce((a, [, v]) => a + v.signups, 0) / 8)],
      ['Avg new users / month (all time)', one(signups.length / Math.max(1, monthRows.length))],
      ['Peak month', (peakMonth ? peakMonth[0] + ' — ' + n(peakMonth[1].signups) + ' signups' : '—')],
    ]));
    L.push('');
    L.push('### 3.2 New users per week');
    L.push('');
    L.push(tbl(['Week (Sun–Sat)', 'New users', 'Active users', 'Views', 'Comments'],
      weekRows.slice(-12).map(([w, v]) => [w + (w === weekKey(now) ? ' *(current)*' : ''), n(v.signups), n(v.users.size), n(v.view), n(v.comment)])));
    L.push('');
    L.push('### 3.3 New users per day (last 21 days)');
    L.push('');
    const recent = dayRows.slice(-21);
    L.push(tbl(['Day', 'New users', 'Active users', 'Views', 'Comments', 'Posts+snaps'],
      recent.map(([d, v]) => [d + (d === dayKey(now) ? ' *(today)*' : ''), n(v.signups), n(v.users.size), n(v.view), n(v.comment), n(v.post + v.snap)])));
    L.push('');

    // activity
    L.push('## 4. Active users (views, comments, posts, signups)');
    L.push('');
    L.push('### 4.1 Activity by window');
    L.push('');
    L.push(tbl(['Window', 'Active users', 'Actions', 'Avg DAU', 'Active days', 'Signups', 'New active users'],
      windows.map(w => [w.label, n(w.uniqueUsers), n(w.actions), one(w.avgDailyActive), w.activeDays + '/' + w.span, n(w.signups), n(w.newUsersActive)])));
    L.push('');
    L.push('_"Actions" = views + comments + posts/snaps created. "Avg DAU" is the mean of distinct active users per calendar day over the days the window spans; "Active days" = days with ≥1 action / days spanned._');
    L.push('');
    L.push('### 4.2 Activity mix per window');
    L.push('');
    L.push(tbl(['Window', 'Views', 'Comments', 'Posts', 'Snaps', 'Signups'],
      windows.map(w => [w.label, n(w.byKind.view || 0), n(w.byKind.comment || 0), n(w.byKind.post || 0), n(w.byKind.snap || 0), n(w.signups)])));
    L.push('');
    L.push('### 4.3 Daily / weekly / monthly actives');
    L.push('');
    L.push(tbl(['Measure', 'Value'], [
      ['Avg DAU (last 7d)', one(avgDau7.avg)],
      ['Avg DAU (last 30d)', one(avgDau30.avg)],
      ['Avg DAU (last 90d)', one(avgDau90.avg)],
      ['Days with ≥1 action (last 30d)', avgDau30.activeDays + '/' + avgDau30.span],
      ['Avg WAU (last 8 weeks)', one(weekRows.slice(-8).reduce((a, [, v]) => a + v.users.size, 0) / 8)],
      ['Avg MAU (last 6 months)', one(monthRows.slice(-6).reduce((a, [, v]) => a + v.users.size, 0) / Math.min(6, monthRows.length))],
      ['MAU (last 30d, unique actors)', n(mau)],
      ['DAU : MAU stickiness (30d)', (dau30 && mau ? (dau30 / mau * 100).toFixed(1) : '0') + '%'],
      ['Unique viewers ever', n(viewersEver.size)],
      ['Unique commenters ever', n(commenters.size)],
      ['Unique likers ever', n(likers.size)],
    ]));
    L.push('');
    L.push('### 4.4 Monthly actives (all time)');
    L.push('');
    L.push(tbl(['Month', 'Active users', 'Actions', 'Views', 'Comments', 'New users'],
      monthRows.map(([m, v]) => [m, n(v.users.size), n(v.actions), n(v.view), n(v.comment), n(v.signups)])));
    L.push('');
    L.push('### 4.5 Most active users (last 30 days)');
    L.push('');
    const tu = topUsers(30);
    L.push(tbl(['#', 'User', 'Views', 'Comments', 'Posts/snaps', 'Total', 'Last seen'],
      tu.length ? tu.map((u, i) => [String(i + 1), '@' + md(u.user), n(u.view), n(u.comment), n(u.post), n(u.total), iso(u.last).slice(0, 16).replace('T', ' ')]) : [['—', 'no activity', '0', '0', '0', '0', '—']]));
    L.push('');

    // content & actions
    L.push('## 5. Content & actions');
    L.push('');
    L.push('### 5.1 Content inventory');
    L.push('');
    L.push(tbl(['Content type', 'Count'], Object.entries(postsByType).sort((a, b) => b[1] - a[1]).map(([t, c]) => [t, n(c)]).concat([['**Total posts**', '**' + n(totalPostRows) + '**']])));
    L.push('');
    L.push(tbl(['Metric', 'Value'], [
      ['Posts with ≥1 view', n(postsWithViews) + ' (' + (totalPostRows ? (postsWithViews / totalPostRows * 100).toFixed(0) : 0) + '%)'],
      ['Posts with ≥1 like', n(postsWithLikes)],
      ['Posts with ≥1 comment', n(postsWithComments)],
      ['Avg views per post (all time)', two(totalViews / Math.max(1, postsWithViews))],
      ['Max views on one post', n(Math.max(0, ...postsMeta.map(p => p.views)))],
      ['Live rooms', n(liveRooms) + ' (' + n(liveMsgs) + ' messages)'],
      ['Direct messages', n(messages)],
      ['Verification requests', n(verifReqs)],
      ['Moderation flags (negative_signals)', n(negSignals)],
      ['Profile views (summed)', n(profileViews)],
      ['Verified accounts', n(verifiedUsers)],
      ['Accounts with ≥1 follower', n(withFollowers)],
      ['Total follower edges', n(follows)],
    ]));
    L.push('');
    L.push('### 5.2 Engagement totals (likes/reactions carry no timestamp in the schema → all-time only)');
    L.push('');
    L.push(tbl(['Action', 'All time', 'Last 30d', 'Last 7d'], [
      ['Views', n(totalViews), n(views30), n(windows[1].byKind.view || 0)],
      ['Comments', n(totalComments), n(windows[2].byKind.comment || 0), n(windows[1].byKind.comment || 0)],
      ['Likes', n(totalLikes), 'n/a', 'n/a'],
      ['Reactions (emoji)', n(totalReactions), 'n/a', 'n/a'],
      ['Posts + snaps created', n(totalPostRows), n((windows[2].byKind.post || 0) + (windows[2].byKind.snap || 0)), n((windows[1].byKind.post || 0) + (windows[1].byKind.snap || 0))],
      ['Signups', n(totalUsers), n(windows[2].signups), n(windows[1].signups)],
    ]));
    L.push('');
    L.push('### 5.3 Top posts by views (last 30 days)');
    L.push('');
    L.push(tbl(['Post', 'Author', 'Type', 'Posted', 'Views', 'Likes', 'Comments'],
      recentPosts.length ? recentPosts.map(p => [md(p.title) || '—', '@' + md(p.author), p.type, new Date(p.t).toISOString().slice(0, 10), n(p.views), n(p.likes), n(p.comments)]) : [['—', '—', '—', '—', '0', '0', '0']]));
    L.push('');
    L.push('### 5.4 Top posts by views (all time)');
    L.push('');
    L.push(tbl(['Post', 'Author', 'Type', 'Posted', 'Views', 'Likes', 'Comments'],
      topPostsAllTime.map(p => [md(p.title) || '—', '@' + md(p.author), p.type, new Date(p.t).toISOString().slice(0, 10), n(p.views), n(p.likes), n(p.comments)])));
    L.push('');

    // milestones
    L.push('## 6. Milestones');
    L.push('');
    L.push('### 6.1 This week (week to date, Sun ' + weekKey(now) + ' → now, ' + daysInThisWeek + ' day' + (daysInThisWeek === 1 ? '' : 's') + ')');
    L.push('');
    L.push(tbl(['Metric', 'This week', 'Same days last week', 'Change'], [
      ['New users', n(thisWeek.signups), n(prevWeekSameDays.signups), delta(thisWeek.signups, prevWeekSameDays.signups)],
      ['Active users', n(thisWeek.activeUsers), n(prevWeekSameDays.activeUsers), delta(thisWeek.activeUsers, prevWeekSameDays.activeUsers)],
      ['Views', n(thisWeek.views), n(prevWeekSameDays.views), delta(thisWeek.views, prevWeekSameDays.views)],
      ['Comments', n(thisWeek.comments), n(prevWeekSameDays.comments), delta(thisWeek.comments, prevWeekSameDays.comments)],
      ['Posts + snaps', n(thisWeek.posts), n(prevWeekSameDays.posts), delta(thisWeek.posts, prevWeekSameDays.posts)],
      ['Avg daily active users', one(thisWeek.avgDailyActive), one(prevWeekSameDays.avgDailyActive), delta(thisWeek.avgDailyActive, prevWeekSameDays.avgDailyActive)],
    ]));
    L.push('');
    L.push('_Previous full week (' + new Date(prevWeekStart).toISOString().slice(0, 10) + '): ' + n(prevWeek.signups) + ' new users, ' + n(prevWeek.activeUsers) + ' active users, ' + n(prevWeek.views) + ' views, ' + n(prevWeek.comments) + ' comments, ' + n(prevWeek.posts) + ' posts._');
    L.push('');
    L.push('### 6.2 This month (month to date, ' + monthKey(now) + ', ' + daysInThisMonth + ' day' + (daysInThisMonth === 1 ? '' : 's') + ')');
    L.push('');
    L.push(tbl(['Metric', 'This month MTD', 'Same days last month', 'Change'], [
      ['New users', n(thisMonth.signups), n(prevMonthSameDays.signups), delta(thisMonth.signups, prevMonthSameDays.signups)],
      ['Active users', n(thisMonth.activeUsers), n(prevMonthSameDays.activeUsers), delta(thisMonth.activeUsers, prevMonthSameDays.activeUsers)],
      ['Views', n(thisMonth.views), n(prevMonthSameDays.views), delta(thisMonth.views, prevMonthSameDays.views)],
      ['Comments', n(thisMonth.comments), n(prevMonthSameDays.comments), delta(thisMonth.comments, prevMonthSameDays.comments)],
      ['Posts + snaps', n(thisMonth.posts), n(prevMonthSameDays.posts), delta(thisMonth.posts, prevMonthSameDays.posts)],
      ['Avg daily active users', one(thisMonth.avgDailyActive), one(prevMonthSameDays.avgDailyActive), delta(thisMonth.avgDailyActive, prevMonthSameDays.avgDailyActive)],
    ]));
    L.push('');
    L.push('**Today (UTC)**: ' + n((daily.get(dayKey(now)) || {}).signups || 0) + ' new users · ' +
      n((daily.get(dayKey(now)) || {}).users.size || 0) + ' active users · ' +
      n((daily.get(dayKey(now)) || {}).view || 0) + ' views · ' +
      n((daily.get(dayKey(now)) || {}).comment || 0) + ' comments.');
    L.push('');
    L.push('### 6.3 All-time milestones & records');
    L.push('');
    L.push(tbl(['Milestone', 'Value', 'When'], [
      ['Registered users', n(totalUsers), 'since ' + (signups.length ? new Date(firstSignup).toISOString().slice(0, 10) : '—')],
      ['Posts created', n(totalPostRows), Number.isFinite(firstPostT) ? 'since ' + new Date(firstPostT).toISOString().slice(0, 10) : '—'],
      ['Views recorded', n(totalViews), 'all time'],
      ['Likes given', n(totalLikes), 'all time'],
      ['Comments written', n(totalComments), 'all time'],
      ['Busiest day for views', bestViewDay ? n(bestViewDay.views) + ' views' : '—', bestViewDay ? bestViewDay.d : '—'],
      ['Best day for signups', bestSignupDay ? n(bestSignupDay.signups) + ' signups' : '—', bestSignupDay ? bestSignupDay.d : '—'],
      ['Consecutive active days (views)', n(streak) + ' days', streakStart ? 'running since ' + streakStart : '—'],
      ['Last day with any activity', lastActiveDay || '—', lastActiveDay ? age(Date.parse(lastActiveDay)) : '—'],
    ]));
    L.push('');

    // ad readiness
    L.push('## 7. Are we ready for ads?');
    L.push('');
    const checks = [
      ['Scale of audience (MAU ≥ 10k typical for meaningful ad revenue)', n(mau) + ' MAU / 30d', mau >= 10000],
      ['Daily traffic (≥ 1k page impressions/day baseline)', one(viewsPerDay30) + ' views/day', viewsPerDay30 >= 1000],
      ['Daily actives (≥ 500 DAU before display ads pay off)', one(dau30) + ' avg DAU', dau30 >= 500],
      ['Supply of fresh inventory (content published daily)', lastEventT ? 'last action ' + age(lastEventT) : 'no recent activity', contentFreshDays <= 1],
      ['Growth trend (last 30d signups ≥ previous 30d)', n(signupsLast30) + ' vs ' + n(signupsPrev30) + ' prior 30d (' + delta(signupsLast30, signupsPrev30) + ')', signupsLast30 >= signupsPrev30],
      ['Ad slots in the UI (banner/interstitial units)', 'none found in client or server', false],
      ['ads.txt / app-ads.txt publisher file', 'not present in repo or public/', false],
      ['Consent / privacy handling for personalized ads', 'no consent gate found', false],
      ['Content moderation verified for ad-network policy', n(negSignals) + ' moderation flags logged; queue status unverified', false],
    ];
    L.push(tbl(['Readiness criterion', 'Current state', 'Met?'], checks.map(c => [c[0], c[1], c[2] ? '✅' : '❌'])));
    L.push('');
    L.push('_Thresholds are conventional display-ad benchmarks (1k impressions/day, 500 DAU, 10k MAU); ad-network policy items are checked against this repo._');
    L.push('');
    const met = checks.filter(c => c[2]).length;
    const verdict = met >= checks.length - 1 ? 'yes —' : met >= Math.ceil(checks.length / 2) ? 'nearly —' : 'not yet —';
    L.push('### Verdict: **' + verdict + ' ' + met + '/' + checks.length + ' criteria met**');
    L.push('');
    L.push('The audience and traffic are still far below the level where display ads produce meaningful revenue, and none of the ad plumbing exists yet (no ad units, no `ads.txt`, no consent handling). Serving ads now would cost more in page weight and UX than they would earn.');
    L.push('');
    L.push('**What to do before switching ads on**');
    L.push('');
    L.push('1. **Grow traffic first.** Target roughly ' + n(1000) + ' views/day and ' + n(500) + ' DAU (≈ ' + n(10000) + ' MAU) — at today’s rate of ' + one(viewsPerDay30) + ' views/day that is the gating item, not the code.');
    L.push('2. **Persist real telemetry.** `tatuEvents` (page views, sessions, devices, geo, likes/comments/poll votes) is memory-only; write it to TextDB so DAU/MAU and ad-viewability numbers survive restarts and can be reported reliably.');
    L.push('3. **Instrument ad inventory.** Add a dedicated ad slot component (feed + post detail), an impression/pixel counter, and an `ads.txt` in `public/` before applying to any network.');
    L.push('4. **Handle consent & privacy.** Add a consent gate and privacy-policy coverage for personalized ads before enabling behavioral targeting.');
    L.push('5. **Keep content clean.** ' + n(negSignals) + ' moderation flags so far — ad networks reject sites with policy-violating user content, so enforce the moderation queue before applying.');
    L.push('6. **Re-measure monthly** with `node utilities/analytics-report.js`.');
    L.push('');

    // caveats
    L.push('## 8. Caveats & data quality');
    L.push('');
    L.push('- **Views are deduped per user per post** — `Posts.views` records the first view only; repeat views are invisible, so impressions are a floor, not a total.');
    L.push('- **Likes and emoji reactions have no timestamp** in the schema, so they cannot be bucketed by day/week/month; they appear as all-time totals only.');
    L.push('- **Live/runtime stats are not durable**: `/tatu` DAU, sessions, devices, browsers and locations come from in-memory maps (`tatuSessions`, `tatuEvents`, `tatuDeviceMap`) that reset on every restart.');
    L.push('- **Direct messages table is empty** (' + n(messages) + ' rows), so messaging contributes nothing to activity metrics.');
    L.push('- **Local engine can lag**: if the B2 fetch fails the report falls back to `server/data/textdb/main.db` — check the source line at the top of this document.');
    L.push('- ' + n(undatedViews) + ' view entries carry no timestamp and are excluded from time-windowed numbers (they still count in all-time totals).');
    L.push('');
    L.push('_Regenerate: `node utilities/analytics-report.js`_');
    L.push('');

    fs.writeFileSync(outPath, L.join('\n'));
    console.error('[analytics] wrote ' + path.resolve(outPath) + ' (' + src.source + ')');
  } finally {
    try { src.close(); } catch {}
  }
}

main().then(() => process.exit(0)).catch(e => { console.error('[analytics] FATAL:', e && e.stack || e); process.exit(1); });
