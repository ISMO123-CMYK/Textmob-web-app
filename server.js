require("dotenv").config();
const express = require("express");
const http = require("http");
const multer = require("multer");
const { createClient } = require("@supabase/supabase-js");
const axios = require("axios");
const socketIo = require("socket.io");
const path = require("path");
const fs = require("fs").promises;
const cors = require("cors");
const fetch = require("node-fetch");
const cloudinary = require("cloudinary").v2;
const DevPay = require("./utilities/devpay");
const crypto = require("crypto");
const compression = require("compression");
const { uploadMedia, destroyMedia } = require("./server/media");
const runtime = require("./server/runtime");

// Initialize database clients.
// TEXTDB_ENABLED (default: on) -> TextDB (single SQLite + Backblaze B2 durability)
//                                 supabase + supabase2 both point at the same TextDB
// TEXTDB_ENABLED=false        -> original Supabase clients (untouched projects)
// Louda ALWAYS uses its own real Supabase project (LOUDA_SUPABASE_*), never TextDB.
let textDb = null;
let supabase;
let supabase2;
const loudaSupabase = createClient(process.env.LOUDA_SUPABASE_URL, process.env.LOUDA_SUPABASE_KEY);
if (process.env.TEXTDB_ENABLED === 'false') {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_KEY;
  supabase = createClient(supabaseUrl, supabaseKey);

  const supabaseUr = process.env.SUPABASE_2_URL;
  const supabaseKe = process.env.SUPABASE_2_KEY;
  supabase2 = createClient(supabaseUr, supabaseKe);
  console.log('[db] Supabase mode (TEXTDB_ENABLED=false)');
} else {
  const { openTextDbSync } = require('./textdb');
  textDb = openTextDbSync();
  textDb.start();
  supabase = textDb.supabase;
  supabase2 = textDb.supabase; // single database — both legacy clients share one engine
  console.log('[db] TextDB active (single SQLite + B2 durability, supabase-compatible shim)');
  // Loud guard: an empty DB on a deployed host almost always means the B2
  // credentials are missing, so the snapshot was never restored (no logins).
  textDb.ready.then(() => {
    try {
      const n = textDb.engines[0].engine.rawAll('SELECT COUNT(*) n FROM "users"')[0].n;
      if (!n) console.error('[textdb] *** DATABASE IS EMPTY *** TEXTDB_B2_* env vars are probably missing on this host, so the B2 snapshot was not restored. Logins WILL fail. Set TEXTDB_B2_KEY_ID / TEXTDB_B2_APP_KEY / TEXTDB_B2_BUCKET and redeploy.');
      else console.log('[textdb] restored/loaded OK — users: ' + n);
    } catch (e) {
      console.error('[textdb] *** could not verify users table:', e.message);
    }
  }).catch(() => {});
}

// Default avatar for the whole app (mirrors client/src/utils/defaultAvatar.js).
// Inline SVG data URI — no external provider dependency.
const DEFAULT_AVATAR =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#e5e7eb"/><circle cx="32" cy="24" r="10" fill="#9ca3af"/><path d="M14 52c3-10 10-14 18-14s15 4 18 14" fill="#9ca3af"/></svg>'
  );

// Hourly worker to expire verification requests
async function runVerificationCleanup() {
  console.log('[WORKER] Checking for expired verifications...');
  try {
    const now = new Date().toISOString();
    const { data: expiredRequests, error: fetchError } = await supabase
      .from('verification_requests')
      .select('user_id')
      .lt('verified_until', now)
      .eq('status', 'ACCEPTED');

    if (fetchError) throw fetchError;
    if (!expiredRequests || expiredRequests.length === 0) return;

    const { error: updateReqError } = await supabase
      .from('verification_requests')
      .update({ status: 'EXPIRED', updated_at: now })
      .lt('verified_until', now)
      .eq('status', 'ACCEPTED');

    if (updateReqError) throw updateReqError;

    const userIds = expiredRequests.map(r => r.user_id);
    const { error: updateUserError } = await supabase
      .from('users')
      .update({ verified: false })
      .in('id', userIds);

    if (updateUserError) throw updateUserError;

    console.log(`[WORKER] Expired ${userIds.length} verifications.`);
  } catch (err) {
    console.error('[WORKER] Error cleaning verifications:', err);
  }
}

// Run once on startup
runVerificationCleanup();
// Then run every hour
setInterval(runVerificationCleanup, 60 * 60 * 1000); // 1 hour

// ─── Periodic hashtag weight decay ──────────────────────────────────
// Every 24 hours, decay all hashtag weights toward 1.0 (neutral) so old interests fade.
function decayHashtagWeights() {
  if (!memoryDb || !memoryDb.isReady) return;
  const DECAY = 0.95;
  let decayed = 0;
  for (const user of memoryDb.users) {
    const hw = user.feed_prefs?.hashtagWeights;
    if (!hw || Object.keys(hw).length === 0) continue;
    let changed = false;
    for (const tag of Object.keys(hw)) {
      if (hw[tag] > 1.0) {
        const next = Math.max(1.0, hw[tag] * DECAY);
        if (next !== hw[tag]) { hw[tag] = next; changed = true; }
      } else if (hw[tag] < 1.0) {
        const next = Math.min(1.0, hw[tag] / DECAY);
        if (next !== hw[tag]) { hw[tag] = next; changed = true; }
      }
    }
    if (changed) {
      decayed++;
      supabase.from("users").update({ feed_prefs: user.feed_prefs })
        .eq("username", user.username).catch(() => {});
    }
  }
  if (decayed > 0) console.log(`[hashtag-decay] decayed weights for ${decayed} users`);
}
setInterval(decayHashtagWeights, 24 * 60 * 60 * 1000); // every 24 hours

// ─── Phone number utilities ───
// VERIPHONE_API_KEY is read from the environment (set it in Render Dashboard → Environment).
const VERIPHONE_API_KEY = process.env.VERIPHONE_API_KEY;
let warnedNoPhoneKey = false;

function normalizePhone(raw) {
  if (!raw) return '';
  let cleaned = raw.replace(/[\s\-\(\)]+/g, '');
  if (cleaned.startsWith('0')) {
    cleaned = '+234' + cleaned.slice(1);
  } else if (!cleaned.startsWith('+')) {
    cleaned = '+' + cleaned;
  }
  return cleaned;
}

async function verifyPhoneWithAPI(phone) {
  if (!phone) return { valid: false, error: 'Phone number is required' };
  if (!VERIPHONE_API_KEY) {
    if (!warnedNoPhoneKey) {
      console.warn('[PhoneVerify] VERIPHONE_API_KEY is not set — skipping phone verification. Set it in the Render environment.');
      warnedNoPhoneKey = true;
    }
    return { valid: true };
  }
  try {
    const normalized = normalizePhone(phone);
    const res = await fetch(
      'https://api.veriphone.io/v2/verify?' + new URLSearchParams({
        key: VERIPHONE_API_KEY,
        phone: normalized,
      })
    );
    const data = await res.json();
    if (data.status === 'error') {
      return { valid: false, error: data.message || 'Phone verification failed' };
    }
    const isValid = data.phone_valid === true && data.carrier && data.carrier !== '';
    if (!isValid) {
      return { valid: false, error: 'Phone number is not valid' };
    }
    return { valid: true, normalized, data };
  } catch (err) {
    console.error('Phone verification error:', err);
    return { valid: false, error: 'Phone verification service unavailable' };
  }
}
// ─── End Phone utilities ───

const passwords = require('./server/passwords');
const moderator = name => ['ibg','ismailg','textmobofficial'].includes(String(name).toLowerCase());
const app = express();
if (process.env.RENDER==='true') app.set('trust proxy',1);
app.disable('x-powered-by');
// A credential can authorize account deletion. Never serialize it in an API response.
app.set('json replacer', (key, value) => key === 'password' ? undefined : value);
// gzip every JSON response — this is the single largest bytes-on-the-wire win
// (compression was never installed before, so every API payload went out raw).
// Level 4 is noticeably cheaper on Render's 0.1 CPU than the default level 6.
app.use(compression({ level: Number(process.env.COMPRESSION_LEVEL || 4), threshold: 1024 }));
const webCors = { origin: (origin,cb) => cb(null,!origin || require('./server/sessions').trusted(origin)), credentials:true };
app.use(cors(webCors));
const server = http.createServer(app); // attach raw HTTP server
const io = socketIo(server, { cors: webCors });
app.use(express.json({limit:'2mb'}));
const sessions = require('./server/sessions')(supabase);
sessions.attach(app,io);
const PORT = process.env.PORT || 5000;

app.get('/_healthz', (req, res) => {
  res.json({
    ok: true,
    db: process.env.TEXTDB_ENABLED === 'false' ? 'supabase' : 'textdb',
    dbReady: textDb ? !!textDb.isReady : true,
    uptime: process.uptime(),
    memory: runtime.memorySnapshot(),
  });
});
app.get('/_db-stats', async (req, res) => {
  if (!textDb) return res.json({ db: 'supabase' });
  if (!textDb.isReady && req.query.wait !== '1') {
    return res.json({ db: 'textdb', ready: false, boot: textDb.boot, memory: runtime.memorySnapshot() });
  }
  try { await textDb.ready; } catch {}
  res.json(textDb.stats());
});
app.get('/_memory', (req, res) => {
  res.json(runtime.memorySnapshot(textDb ? {
    dbReady: !!textDb.isReady,
    lru: textDb.lru.stats(),
    outbox: textDb.outbox.stats(),
  } : {}));
});
// TextDB admin dashboard (password gate + HMAC token, see textdb/admin.js)
if (textDb) {
  const { createAdminRouter } = require('./textdb/admin');
  app.use('/blackbaze-admin', createAdminRouter(textDb));
}

// Initialize Global State
// MemoryDB DISABLED (archived at archive/memorydb/MemoryDB.js).
// All 40+ call sites are guarded with `memoryDb && memoryDb.isReady` and fall
// back to TextDB queries. Restore: move file back + re-enable here.
const memoryDb = null;
const onlineUsers = {};
const liveSessions = new Map();
const liveChunkBuffers = new Map();
const liveRooms = globalThis.__liveRooms || (globalThis.__liveRooms = new Map());
const socketJoins = globalThis.__socketJoins || (globalThis.__socketJoins = new Map());
const TMP_DIR = path.join(process.cwd(), "tmp-live");

// ── Mobcoin economy ──────────────────────────────────────────────────────────
// Scaled down from the old 499-per-5-likes rate (× 100/499 ≈ 1/5) across all
// rewards and coin costs. Withdrawal minimum / Naira rate are unchanged.
const MOBCOIN_MILESTONE_LIKES = 5;
const MOBCOIN_MILESTONE_REWARD = 100;
const MOBCOIN_SIGNUP_BONUS = 100;
const MOBCOIN_ROOM_UNLOCK_COST = 100;
const MOBCOIN_ROOM_HOST_SHARE = 10;
const MOBCOIN_BOOST_COST_PER_POINT = 100;
const MOBCOIN_EARLY_TESTER_BONUS = 100;

// The asilfcismail admin dashboard shows stored user passwords. These admin-only
// responses bypass the global password-stripping JSON replacer; regular API
// responses continue to redact `password`.
function sendAdminJson(res, body, status = 200) {
  return res.status(status).type("application/json").send(JSON.stringify(body,(name,value) => name==='password' ? passwords.reveal(value) : value));
}

// ---- TATU: in-memory activity tracking store ----
const tatuSessions = new Map(); // key: `${username}|${sessionStart}` -> { username, date, firstSeen, lastSeen, totalSeconds }
const tatuEvents = []; // { username, event, metadata, timestamp }
const tatuCurrentSession = {}; // username -> session key (for heartbeats)
const tatuDeviceMap = new Map(); // username -> latest device info
const tatuLocationMap = new Map(); // username -> { country, region, timezone, ip }
const TATU_MAX_EVENTS = Number(process.env.TATU_MAX_EVENTS || 5000);
const TATU_MAX_SESSIONS = Number(process.env.TATU_MAX_SESSIONS || 5000);

function trimTatuSessions() {
  if (tatuSessions.size <= TATU_MAX_SESSIONS) return 0;
  let removed = 0;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [key, s] of tatuSessions) {
    if (tatuSessions.size <= TATU_MAX_SESSIONS) break;
    const last = new Date(s.lastSeen).getTime();
    if (!Number.isFinite(last) || last < cutoff) {
      tatuSessions.delete(key);
      if (tatuCurrentSession[s.username] === key) delete tatuCurrentSession[s.username];
      removed++;
    }
  }
  while (tatuSessions.size > TATU_MAX_SESSIONS) {
    const key = tatuSessions.keys().next().value;
    if (key === undefined) break;
    const s = tatuSessions.get(key);
    tatuSessions.delete(key);
    if (s && tatuCurrentSession[s.username] === key) delete tatuCurrentSession[s.username];
    removed++;
  }
  return removed;
}

const TZ_COUNTRY_MAP = {
  'Africa/Lagos': 'Nigeria', 'Africa/Accra': 'Ghana', 'Africa/Nairobi': 'Kenya',
  'Africa/Cairo': 'Egypt', 'Africa/Johannesburg': 'South Africa', 'Africa/Casablanca': 'Morocco',
  'Africa/Algiers': 'Algeria', 'Africa/Tunis': 'Tunisia', 'Africa/Khartoum': 'Sudan',
  'Africa/Addis_Ababa': 'Ethiopia', 'Africa/Dar_es_Salaam': 'Tanzania', 'Africa/Dakar': 'Senegal',
  'America/New_York': 'United States', 'America/Chicago': 'United States', 'America/Denver': 'United States',
  'America/Los_Angeles': 'United States', 'America/Phoenix': 'United States', 'America/Anchorage': 'United States',
  'America/Toronto': 'Canada', 'America/Vancouver': 'Canada', 'America/Montreal': 'Canada',
  'America/Mexico_City': 'Mexico', 'America/Sao_Paulo': 'Brazil', 'America/Buenos_Aires': 'Argentina',
  'America/Bogota': 'Colombia', 'America/Santiago': 'Chile', 'America/Lima': 'Peru',
  'Europe/London': 'United Kingdom', 'Europe/Paris': 'France', 'Europe/Berlin': 'Germany',
  'Europe/Madrid': 'Spain', 'Europe/Rome': 'Italy', 'Europe/Amsterdam': 'Netherlands',
  'Europe/Brussels': 'Belgium', 'Europe/Stockholm': 'Sweden', 'Europe/Oslo': 'Norway',
  'Europe/Copenhagen': 'Denmark', 'Europe/Zurich': 'Switzerland', 'Europe/Moscow': 'Russia',
  'Europe/Istanbul': 'Turkey', 'Europe/Athens': 'Greece', 'Europe/Lisbon': 'Portugal',
  'Europe/Dublin': 'Ireland', 'Europe/Warsaw': 'Poland', 'Europe/Prague': 'Czech Republic',
  'Europe/Kyiv': 'Ukraine', 'Europe/Bucharest': 'Romania', 'Europe/Vienna': 'Austria',
  'Europe/Budapest': 'Hungary', 'Europe/Helsinki': 'Finland',
  'Asia/Tokyo': 'Japan', 'Asia/Shanghai': 'China', 'Asia/Beijing': 'China',
  'Asia/Hong_Kong': 'Hong Kong', 'Asia/Seoul': 'South Korea', 'Asia/Kolkata': 'India',
  'Asia/Mumbai': 'India', 'Asia/Delhi': 'India', 'Asia/Bangkok': 'Thailand',
  'Asia/Singapore': 'Singapore', 'Asia/Kuala_Lumpur': 'Malaysia', 'Asia/Jakarta': 'Indonesia',
  'Asia/Manila': 'Philippines', 'Asia/Ho_Chi_Minh': 'Vietnam', 'Asia/Taipei': 'Taiwan',
  'Asia/Dubai': 'UAE', 'Asia/Riyadh': 'Saudi Arabia', 'Asia/Tehran': 'Iran',
  'Asia/Baghdad': 'Iraq', 'Asia/Tel_Aviv': 'Israel', 'Asia/Beirut': 'Lebanon',
  'Asia/Amman': 'Jordan', 'Asia/Kuwait': 'Kuwait', 'Asia/Doha': 'Qatar',
  'Asia/Muscat': 'Oman', 'Asia/Bahrain': 'Bahrain',
  'Australia/Sydney': 'Australia', 'Australia/Melbourne': 'Australia', 'Australia/Perth': 'Australia',
  'Australia/Brisbane': 'Australia', 'Australia/Adelaide': 'Australia',
  'Pacific/Auckland': 'New Zealand', 'Pacific/Honolulu': 'United States',
  'UTC': 'Unknown', 'GMT': 'United Kingdom'
};

function inferLocation(tz) {
  if (!tz) return { country: 'Unknown', timezone: tz || 'Unknown' };
  const country = TZ_COUNTRY_MAP[tz] || 'Other';
  const region = tz.split('/')[1]?.replace(/_/g, ' ') || '';
  return { country, region, timezone: tz };
}

let tatuSessionSeq = 0;
const tatuPageViewCounts = {}; // path -> count

function tatuPageView(path) {
  const clean = path.split('?')[0].split('#')[0] || '/';
  tatuPageViewCounts[clean] = (tatuPageViewCounts[clean] || 0) + 1;
}

app.post("/tatu", express.json(), (req, res) => {
  try {
    const { username, event, metadata } = req.body || {};
    if (!event) return res.status(400).json({ error: "event is required" });

    const now = new Date();
    const ts = now.toISOString();

    if (username) {
      if (event === "app_open") {
        const key = `${username}|${++tatuSessionSeq}|${now.getTime()}`;
        tatuSessions.set(key, { username, date: ts.slice(0, 10), firstSeen: ts, lastSeen: ts, totalSeconds: 0, sessionId: key });
        tatuCurrentSession[username] = key;
        trimTatuSessions();
        if (metadata?.device) {
          tatuDeviceMap.set(username, metadata.device);
          tatuLocationMap.set(username, {
            ...inferLocation(metadata.device.timezone),
            ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'Unknown'
          });
        }
        if (metadata?.path) tatuPageView(metadata.path);
      } else if (event === "page_view" && metadata?.path) {
        tatuPageView(metadata.path);
      } else if (event === "heartbeat" && tatuCurrentSession[username]) {
        const s = tatuSessions.get(tatuCurrentSession[username]);
        if (s) s.lastSeen = ts;
      } else if (event === "app_close" && tatuCurrentSession[username]) {
        const s = tatuSessions.get(tatuCurrentSession[username]);
        if (s) {
          s.lastSeen = ts;
          if (metadata?.elapsedSeconds) s.totalSeconds += Math.floor(metadata.elapsedSeconds);
        }
        delete tatuCurrentSession[username];
      }
    }

    tatuEvents.push({ username: username || null, event, metadata: metadata || {}, timestamp: ts });
    if (tatuEvents.length > TATU_MAX_EVENTS) tatuEvents.splice(0, tatuEvents.length - Math.floor(TATU_MAX_EVENTS / 2));

    res.json({ ok: true });
  } catch (e) {
    console.error("/tatu error:", e);
    res.status(500).json({ error: "Internal error" });
  }
});

// GET /tatu — HTML dashboard or ?json=1 for raw data
app.get("/tatu", (req, res) => {
  const nowMs = Date.now();
  let dau = 0, wau = 0, mau = 0;
  const todaysUsers = new Set();

  // Aggregate per-user stats from sessions
  const userStats = {};
  const todaysSessions = [];
  let totalSessionsAll = 0;

  for (const s of tatuSessions.values()) {
    totalSessionsAll++;
    const lastMs = new Date(s.lastSeen).getTime();
    const dayDiff = (nowMs - lastMs) / 86400000;
    if (dayDiff < 1) { dau++; todaysUsers.add(s.username); }
    if (dayDiff < 7) wau++;
    if (dayDiff < 30) mau++;

    if (!userStats[s.username]) userStats[s.username] = { sessions: 0, totalSeconds: 0, firstSeen: s.firstSeen, lastSeen: s.lastSeen };
    userStats[s.username].sessions++;
    userStats[s.username].totalSeconds += s.totalSeconds || 0;
    if (s.firstSeen < userStats[s.username].firstSeen) userStats[s.username].firstSeen = s.firstSeen;
    if (s.lastSeen > userStats[s.username].lastSeen) userStats[s.username].lastSeen = s.lastSeen;

    // Add ongoing session's live time
    if (tatuCurrentSession[s.username] === s.sessionId) {
      const liveSec = Math.floor((nowMs - new Date(s.firstSeen).getTime()) / 1000);
      userStats[s.username].totalSeconds += liveSec - s.totalSeconds;
    }

    if (s.date === new Date().toISOString().slice(0, 10)) todaysSessions.push(s);
  }

  // Page view stats (from tracked count)
  const topPaths = Object.entries(tatuPageViewCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);

  // Device breakdown
  const deviceCounts = { desktop: 0, mobile: 0, tablet: 0 };
  const browserCounts = {};
  const osCounts = {};
  tatuDeviceMap.forEach(d => {
    if (d.deviceType) deviceCounts[d.deviceType] = (deviceCounts[d.deviceType] || 0) + 1;
    if (d.browser) browserCounts[d.browser] = (browserCounts[d.browser] || 0) + 1;
    if (d.os) osCounts[d.os] = (osCounts[d.os] || 0) + 1;
  });

  // Location breakdown
  const locationCounts = {};
  tatuLocationMap.forEach(l => {
    const c = l.country || 'Unknown';
    locationCounts[c] = (locationCounts[c] || 0) + 1;
  });
  const topLocations = Object.entries(locationCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);

  // Engagement stats
  const engagementStats = { likes: 0, comments: 0, poll_votes: 0, post_views: 0, post_creates: 0, follows: 0 };
  tatuEvents.forEach(e => {
    if (e.event === 'post_like') engagementStats.likes++;
    else if (e.event === 'post_comment') engagementStats.comments++;
    else if (e.event === 'poll_vote') engagementStats.poll_votes++;
    else if (e.event === 'post_view') engagementStats.post_views++;
    else if (e.event === 'post_create') engagementStats.post_creates++;
    else if (e.event === 'follow') engagementStats.follows++;
  });

  if (req.query.json) {
    return res.json({
      dau, wau, mau, activeUsers: [...todaysUsers], totalEvents: tatuEvents.length,
      totalSessions: totalSessionsAll, userStats, recentEvents: tatuEvents.slice(-50).reverse(),
      topPaths, devices: deviceCounts, browsers: browserCounts, os: osCounts,
      locations: topLocations, engagement: engagementStats
    });
  }

  function fmtTime(iso) { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function fmtDuration(sec) {
    if (!sec || sec < 0) return '0s';
    const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = Math.floor(sec % 60);
    return (h ? h + 'h ' : '') + (m ? m + 'm ' : '') + s + 's';
  }

  // Build per-user sessions list (sessions nested under user)
  const usersSorted = Object.entries(userStats).sort((a, b) => b[1].totalSeconds - a[1].totalSeconds);

  let usersHtml = '';
  for (const [uname, stats] of usersSorted) {
    const dev = tatuDeviceMap.get(uname);
    const loc = tatuLocationMap.get(uname);
    const userSessions = [...tatuSessions.values()].filter(s => s.username === uname).sort((a, b) => new Date(b.firstSeen) - new Date(a.firstSeen));
    const userEvents = tatuEvents.filter(e => e.username === uname);
    const userPageViews = userEvents.filter(e => e.event === 'page_view');
    const pageViewCount = userPageViews.length;

    let sessionsHtml = '';
    for (const s of userSessions) {
      const live = tatuCurrentSession[uname] === s.sessionId;
      const dur = live ? Math.floor((nowMs - new Date(s.firstSeen).getTime()) / 1000) : s.totalSeconds;
      const sessionEvents = userEvents.filter(e => {
        const et = new Date(e.timestamp).getTime();
        const st = new Date(s.firstSeen).getTime();
        const end = new Date(s.lastSeen).getTime();
        return et >= st && et <= end + 60000;
      });

      let evtsHtml = '';
      for (const e of sessionEvents) {
        const meta = e.metadata && Object.keys(e.metadata).length ? JSON.stringify(e.metadata).slice(0, 100) : '';
        evtsHtml += `<div class="evt-row">
          <span class="evt-time">${fmtTime(e.timestamp)}</span>
          <span class="tag tag-${e.event}">${e.event}</span>
          <span class="evt-meta">${meta}</span>
        </div>`;
      }

      sessionsHtml += `<details class="session-details">
        <summary class="session-summary">
          <span>${fmtTime(s.firstSeen)}</span>
          <span class="dur">${fmtDuration(dur)}</span>
          ${live ? '<span class="live-dot"></span>' : ''}
          <span class="evt-count">${sessionEvents.length} events</span>
        </summary>
        <div class="session-events">
          ${evtsHtml || '<div class="empty">No events in this session</div>'}
        </div>
      </details>`;
    }

    const isLive = !!tatuCurrentSession[uname];
    const totalDur = fmtDuration(stats.totalSeconds);
    const deviceStr = dev ? `${dev.deviceType || '—'} · ${dev.browser || '—'} · ${dev.os || '—'}` : '—';
    const modelStr = dev?.model || '—';
    const screenStr = dev?.screen || '—';
    const locStr = loc ? `${loc.country}${loc.region ? ', ' + loc.region : ''}` : '—';

    usersHtml += `<details class="user-card">
      <summary class="user-summary">
        <span class="user-name">@${uname} ${isLive ? '<span class="live-dot"></span>' : ''}</span>
        <span class="user-stat">${stats.sessions} sessions</span>
        <span class="user-stat">${totalDur}</span>
        <span class="user-stat">${pageViewCount} pages</span>
      </summary>
      <div class="user-details">
        <div class="info-grid">
          <div><span class="il">Device</span><span class="iv">${deviceStr}</span></div>
          <div><span class="il">Model</span><span class="iv">${modelStr}</span></div>
          <div><span class="il">Screen</span><span class="iv">${screenStr}</span></div>
          <div><span class="il">Location</span><span class="iv">${locStr}</span></div>
        </div>
        <div class="session-list">
          ${sessionsHtml}
        </div>
      </div>
    </details>`;
  }
  if (!usersHtml) usersHtml = '<div class="empty">No users yet</div>';

  const pathHtml = topPaths.map(([p, c]) => {
    const label = p === '/' ? 'Home' : p.replace('/snaps', 'Snaps').replace('/activity', 'Activity').replace('/connections', 'Connections').replace('/wallet', 'Wallet').replace('/menu', 'Menu').replace('/make-post', 'Post').replace('/@', 'Profile');
    return `<div class="path-row"><span>${label}</span><span class="num">${c}</span></div>`;
  }).join('') || '<div class="empty">No page views yet</div>';

  const devHtml = Object.entries(deviceCounts).filter(([, c]) => c > 0).map(([k, c]) =>
    `<span class="chip">${k}: ${c}</span>`
  ).join('') || '<span class="chip">—</span>';
  const browserHtml = Object.entries(browserCounts).filter(([, c]) => c > 0).map(([k, c]) =>
    `<span class="chip">${k}: ${c}</span>`
  ).join('') || '';
  const osHtml = Object.entries(osCounts).filter(([, c]) => c > 0).map(([k, c]) =>
    `<span class="chip">${k}: ${c}</span>`
  ).join('') || '';
  const locHtml = topLocations.map(([c, n]) =>
    `<span class="chip">${c}: ${n}</span>`
  ).join('') || '';

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tatu</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#0f0f13; color:#e4e4e7; font-size:14px; }
  .wrap { max-width:640px; margin:0 auto; padding:12px; }
  .header { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:4px; margin-bottom:16px; }
  .header h1 { font-size:22px; font-weight:700; }
  .header .sub { color:#52525b; font-size:11px; }
  .cards { display:flex; gap:8px; margin-bottom:12px; flex-wrap:wrap; }
  .card { background:#18181f; border-radius:10px; padding:10px 14px; flex:1; min-width:70px; border:1px solid #27272a; }
  .card .n { font-size:22px; font-weight:700; color:#60a5fa; line-height:1.2; }
  .card .l { font-size:10px; color:#71717a; text-transform:uppercase; letter-spacing:.3px; margin-top:2px; }
  .chips { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:12px; }
  .chip { background:#18181f; border:1px solid #27272a; border-radius:20px; padding:3px 10px; font-size:11px; color:#a1a1aa; }
  .eng-row { display:flex; gap:8px; margin-bottom:12px; flex-wrap:wrap; }
  .eng-item { background:#18181f; border-radius:8px; padding:8px 12px; flex:1; min-width:60px; border:1px solid #1f1f28; text-align:center; }
  .eng-item .n { font-size:18px; font-weight:700; color:#60a5fa; }
  .eng-item .l { font-size:10px; color:#71717a; }
  .path-row { display:flex; justify-content:space-between; align-items:center; padding:8px 10px; background:#18181f; border-radius:6px; margin-bottom:3px; font-size:13px; border:1px solid #1f1f28; }
  .path-row .num { color:#60a5fa; font-weight:600; }

  /* User card (collapsible) */
  .user-card { margin-bottom:8px; border-radius:10px; border:1px solid #27272a; background:#18181f; overflow:hidden; }
  .user-summary { display:flex; align-items:center; gap:10px; padding:10px 12px; cursor:pointer; list-style:none; font-size:13px; }
  .user-summary::-webkit-details-marker { display:none; }
  .user-summary::before { content:'▶'; color:#52525b; font-size:10px; transition:transform .15s; }
  details[open] > .user-summary::before { transform:rotate(90deg); }
  .user-name { font-weight:600; min-width:80px; display:flex; align-items:center; gap:4px; }
  .user-stat { color:#71717a; font-size:11px; }
  .user-details { border-top:1px solid #27272a; padding:10px 12px; }
  .info-grid { display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-bottom:10px; }
  .info-grid > div { display:flex; gap:4px; }
  .il { color:#52525b; font-size:11px; min-width:48px; }
  .iv { color:#d4d4d8; font-size:11px; }

  /* Session (collapsible inside user) */
  .session-list { display:flex; flex-direction:column; gap:4px; }
  .session-details { border-radius:6px; border:1px solid #1f1f28; background:#14141c; overflow:hidden; }
  .session-summary { display:flex; align-items:center; gap:8px; padding:7px 10px; cursor:pointer; list-style:none; font-size:12px; }
  .session-summary::-webkit-details-marker { display:none; }
  .session-summary::before { content:'▸'; color:#52525b; font-size:10px; transition:transform .15s; }
  details[open] > .session-summary::before { transform:rotate(90deg); }
  .session-summary .dur { color:#a1a1aa; min-width:50px; }
  .session-summary .evt-count { color:#52525b; font-size:10px; margin-left:auto; }
  .session-events { border-top:1px solid #1f1f28; padding:4px 0; }
  .live-dot { display:inline-block; width:6px; height:6px; border-radius:50%; background:#22c55e; animation:pulse 1.5s infinite; }
  @keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:.4; } }

  /* Event rows */
  .evt-row { display:flex; align-items:center; gap:6px; padding:4px 10px; font-size:11px; border-bottom:1px solid #15151e; }
  .evt-row:last-child { border-bottom:none; }
  .evt-time { color:#52525b; min-width:40px; font-size:10px; }
  .tag { padding:1px 6px; border-radius:4px; font-size:10px; font-weight:600; white-space:nowrap; }
  .tag-app_open { background:#064e3b; color:#6ee7b7; }
  .tag-app_close { background:#451a03; color:#fdba74; }
  .tag-heartbeat { background:#1e3a5f; color:#93c5fd; }
  .tag-page_view { background:#3b0764; color:#d8b4fe; }
  .tag-scroll_depth { background:#1c1917; color:#a8a29e; }
  .tag-post_view { background:#064e3b; color:#6ee7b7; }
  .tag-post_like { background:#4c0519; color:#fda4af; }
  .tag-post_comment { background:#14532d; color:#86efac; }
  .tag-post_react { background:#4a044e; color:#d8b4fe; }
  .tag-poll_vote { background:#1e3a5f; color:#93c5fd; }
  .tag-post_create { background:#451a03; color:#fdba74; }
  .tag-follow { background:#0f766e; color:#5eead4; }
  .tag-profile_view { background:#1c1917; color:#a8a29e; }
  .tag-snap_view { background:#3b0764; color:#e9d5ff; }
  .evt-meta { color:#3f3f46; font-size:10px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; text-align:right; max-width:140px; }
  .empty { text-align:center; color:#3f3f46; padding:12px; font-size:12px; }
  .footer { text-align:center; color:#27272a; font-size:10px; margin-top:20px; padding-bottom:16px; }
</style></head>
<body>
<div class="wrap">
  <div class="header">
    <h1>Tatu</h1>
    <div class="sub">${tatuEvents.length} events · ${totalSessionsAll} sessions · ${tatuDeviceMap.size} users</div>
  </div>

  <div class="cards">
    <div class="card"><div class="n">${dau}</div><div class="l">Active today</div></div>
    <div class="card"><div class="n">${wau}</div><div class="l">This week</div></div>
    <div class="card"><div class="n">${mau}</div><div class="l">This month</div></div>
  </div>

  <div class="chips">
    <span class="chip">Devices: ${Object.values(deviceCounts).reduce((a, b) => a + b, 0) || 0}</span>
    ${devHtml}${browserHtml}${osHtml}${locHtml}
  </div>

  <div class="eng-row">
    <div class="eng-item"><div class="n">${engagementStats.post_views}</div><div class="l">Post views</div></div>
    <div class="eng-item"><div class="n">${engagementStats.likes}</div><div class="l">Likes</div></div>
    <div class="eng-item"><div class="n">${engagementStats.comments + engagementStats.poll_votes}</div><div class="l">Comments</div></div>
    <div class="eng-item"><div class="n">${engagementStats.follows}</div><div class="l">Follows</div></div>
  </div>

  <div class="section-title" style="font-size:12px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:.4px;margin:14px 0 8px;">Top pages</div>
  <div style="margin-bottom:12px;">${pathHtml}</div>

  <div class="section-title" style="font-size:12px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:.4px;margin:14px 0 8px;">Users</div>
  ${usersHtml}

  <p class="footer">Tatu · data resets on restart · refreshes every 10s</p>
</div>
<script>setTimeout(function(){ location.reload(); }, 10000);</script>
</body></html>`;
  res.set('Content-Type', 'text/html');
  res.send(html);
});

app.get('/api/louda-unread', async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.json({ unread: 0 });

    // 1. Find the Textmob user's profile to get their phone number
    const { data: tmUser } = await supabase
      .from('users')
      .select('phone')
      .eq('username', username)
      .single();

    const tmPhone = tmUser?.phone;

    // 2. Find the user on Louda
    // First, try by exact username
    let { data: loudaUser } = await loudaSupabase
      .from('users')
      .select('id, contacts, username, phone')
      .eq('username', username)
      .maybeSingle();

    // If not found by username, try by phone
    if (!loudaUser && tmPhone) {
      const raw = tmPhone.replace(/[\s\-\(\)\+]+/g, '');
      const formats = [tmPhone];
      if (raw.startsWith('234')) formats.push('0' + raw.slice(3));
      if (raw.startsWith('0')) formats.push('+234' + raw.slice(1));

      const { data: loudaByPhone } = await loudaSupabase
        .from('users')
        .select('id, contacts, username, phone')
        .or(`phone.in.(${formats.map(f => `"${f}"`).join(',')})`)
        .maybeSingle();

      if (loudaByPhone) {
        loudaUser = loudaByPhone;
        // Found on Louda by phone! Update their Louda username to match Textmob
        if (loudaUser.username !== username) {
          console.log(`[SYNC] Updating Louda user ${loudaUser.id} username from ${loudaUser.username} to ${username}`);
          await loudaSupabase
            .from('users')
            .update({ username: username })
            .eq('id', loudaUser.id);
          loudaUser.username = username;
        }
      }
    }

    if (!loudaUser) {
      return res.json({ unreadCount: 0 });
    }

    // If found by username but phone matches and username was different (edge case)
    if (loudaUser.username !== username && tmPhone && loudaUser.phone === tmPhone) {
      console.log(`[SYNC] Updating Louda user ${loudaUser.id} username from ${loudaUser.username} to ${username}`);
      await loudaSupabase
        .from('users')
        .update({ username: username })
        .eq('id', loudaUser.id);
    }

    return await calculateUnread(loudaUser, res);

  } catch (err) {
    console.error('Louda unread error:', err);
    res.status(500).json({ unreadCount: 0 });
  }
});

async function calculateUnread(loudaUser, res) {
  const loudaUserId = loudaUser.id;
  let totalUnread = 0;

  // 1. Sum unread counts from contacts (1-on-1 chats)
  if (loudaUser.contacts && Array.isArray(loudaUser.contacts)) {
    loudaUser.contacts.forEach(c => {
      totalUnread += (c.unread_count || 0);
    });
  }

  // 2. Count unread messages from groups
  const { data: groups, error: groupsErr } = await loudaSupabase
    .from('groups')
    .select('messages')
    .contains('members_ids', [loudaUserId]);

  if (!groupsErr && groups) {
    groups.forEach(g => {
      if (g.messages && Array.isArray(g.messages)) {
        const unreadInGroup = g.messages.filter(m => {
          const isFromMe = String(m.from) === String(loudaUserId);
          if (isFromMe) return false;
          const readBy = m.read_by || [];
          const hasRead = readBy.some(r => (typeof r === 'object' ? r.userId : r) === String(loudaUserId));
          return !hasRead;
        }).length;
        totalUnread += unreadInGroup;
      }
    });
  }

  return res.json({ unreadCount: totalUnread });
}
// --- Live buffer settings ---
const CHUNK_MS = 250;
const LIVE_WINDOW_SECS = 60; // larger window = more history for stable playback
const LIVE_WINDOW_MS = LIVE_WINDOW_SECS * 1000;

function createLiveSessionState() {
  return {
    initChunk: null,          // first WebM header/init chunk
    mediaChunks: [],          // { ts, data }
    activeStreams: new Set(),
    lastSeenAt: Date.now()
  };
}

function getLiveSessionState(postId) {
  if (!liveSessions.has(postId)) {
    liveSessions.set(postId, createLiveSessionState());
  }
  if (!liveChunkBuffers.has(postId)) {
    liveChunkBuffers.set(postId, createLiveSessionState());
  }

  const session = liveSessions.get(postId);
  const bufferState = liveChunkBuffers.get(postId);

  // keep both maps in sync if you still reference both elsewhere
  if (!session.initChunk && bufferState.initChunk) session.initChunk = bufferState.initChunk;
  if (session.mediaChunks.length === 0 && bufferState.mediaChunks.length > 0) {
    session.mediaChunks = bufferState.mediaChunks.slice();
  }

  return session;
}

function trimLiveMedia(state) {
  const cutoff = Date.now() - LIVE_WINDOW_MS;
  state.mediaChunks = state.mediaChunks.filter(c => c.ts >= cutoff);
}

function pushLiveChunk(postId, chunk) {
  if (!chunk || chunk.length === 0) return;

  const state = getLiveSessionState(postId);
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);

  state.lastSeenAt = Date.now();

  // First chunk becomes the init/header chunk.
  // If the stream restarts, you can reset this explicitly from your encoder logic.
  if (!state.initChunk) {
    state.initChunk = buf;
    liveChunkBuffers.set(postId, state);
    return;
  }

  state.mediaChunks.push({
    ts: Date.now(),
    data: buf
  });

  trimLiveMedia(state);
  liveChunkBuffers.set(postId, state);
}

function cleanupDeadStream(state, res) {
  try {
    state.activeStreams.delete(res);
  } catch (e) { /* ignore */ }
  try {
    res.end();
  } catch (e) { /* ignore */ }
}

// Live streaming is temporarily offline while it's rebuilt. Every live
// endpoint reads this one flag — flip it back to true to restore them.
const LIVE_STREAMING_ENABLED = false;
const LIVE_SOON_MESSAGE =
  "Live streaming is currently in building progress. It'll be back soon.";

app.post(
  "/api/live-chunk-upload/:postId",
  express.raw({ type: "*/*", limit: "100mb" }),
  (req, res) => {
    if (!LIVE_STREAMING_ENABLED) {
      return res.status(503).json({ error: "live_disabled", message: LIVE_SOON_MESSAGE });
    }
    try {
      const { postId } = req.params;
      const chunk = req.body;

      if (!chunk || chunk.length === 0) {
        return res.status(400).json({ error: "Empty chunk" });
      }

      pushLiveChunk(postId, chunk);

      const state = getLiveSessionState(postId);

      // Push the chunk to connected viewers
      for (const clientRes of [...state.activeStreams]) {
        try {
          clientRes.write(chunk);
        } catch (e) {
          cleanupDeadStream(state, clientRes);
        }
      }

      res.json({ ok: true });
    } catch (err) {
      console.error("live-chunk-upload error:", err);
      res.status(500).json({ error: err.message });
    }
  }
);

app.get("/api/live-stream/:postId", (req, res) => {
  if (!LIVE_STREAMING_ENABLED) {
    return res.status(503).json({ error: "live_disabled", message: LIVE_SOON_MESSAGE });
  }
  try {
    const { postId } = req.params;
    const state = liveSessions.get(postId) || liveChunkBuffers.get(postId);

    if (!state || !state.initChunk) {
      return res.status(404).json({ error: "Live session not found" });
    }

    res.writeHead(200, {
      "Content-Type": "video/webm",
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": "*"
    });

    // Send init/header first
    res.write(state.initChunk);

    // Keep only the near-latest tail
    trimLiveMedia(state);

    for (const item of state.mediaChunks) {
      try {
        res.write(item.data);
      } catch (e) {
        // ignore write failure on initial burst; cleanup happens below
      }
    }

    state.activeStreams.add(res);

    const cleanup = () => cleanupDeadStream(state, res);

    req.on("close", cleanup);
    req.on("aborted", cleanup);
    res.on("close", cleanup);
    res.on("error", cleanup);
  } catch (err) {
    console.error("live-stream error:", err);
    try {
      res.status(500).json({ error: err.message });
    } catch (e) { /* ignore */ }
  }
});
// Optional: endpoint to check stream health / metadata
app.get("/api/live-info/:postId", (req, res) => {
  if (!LIVE_STREAMING_ENABLED) {
    return res.status(503).json({ error: "live_disabled", message: LIVE_SOON_MESSAGE });
  }
  try {
    const { postId } = req.params;
    const state = liveSessions.get(postId);
    if (!state) return res.status(404).json({ error: "Not found" });

    res.json({
      ok: true,
      hasInit: state.initChunk !== null,
      initCount: state.initChunk ? 1 : 0,
      mediaChunkCount: state.mediaChunks.length,
      viewerCount: state.activeStreams.size,
      lastSeenAt: state.lastSeenAt,
      windowSecs: LIVE_WINDOW_SECS
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const authorMobcoinsCache = new Map();

// ── Disabled User Guard ──────────────────────────────────────────────────────
// Small TTL cache so the guard can sit in front of every write without adding
// a Supabase round-trip to each one. Unknown users are never cached (a signup
// must not inherit a stale "disabled" verdict).
const DISABLED_CACHE_TTL = 15 * 1000;
const disabledUserCache = new Map();

async function isUserDisabled(username) {
  if (!username) return true;
  const key = String(username);
  const cached = disabledUserCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;

  const { data: user } = await supabase
    .from("users")
    .select("disabled")
    .eq("username", username)
    .maybeSingle();
  // disabled is TEXT in DB: "true" or "false"
  if (!user) return true;
  const value = String(user.disabled) === "true";
  if (disabledUserCache.size >= 5000) disabledUserCache.delete(disabledUserCache.keys().next().value);
  disabledUserCache.set(key, { value, expires: Date.now() + DISABLED_CACHE_TTL });
  return value;
}

// Called whenever the admin toggle flips the flag so the guard reacts at once.
function invalidateDisabledCache(username) {
  if (username) disabledUserCache.delete(String(username));
}

// ── Disabled Guard Middleware ────────────────────────────────────────────────
// Enforces the ban server-side instead of trusting the client (web AppWrapper
// and the mobile DisabledScreen both poll /api/check-disabled, but a modified
// client could ignore it). Only WRITE verbs are blocked: reads stay open, and
// a small allowlist keeps auth, admin and payment flows working.
const GUARD_ALLOWLIST = [
  /^\/login$/i,
  /^\/signup$/i,
  /^\/forgot-password$/i,
  /^\/verify-reset-code$/i,
  /^\/reset-password$/i,
  /^\/api\/check-disabled/i,
  /^\/api\/verify-user/i,
  /^\/api\/admin\b/i,
  /^\/asilfcismail/i,
  // Unsubscribe (enabled:false) must keep working for everyone.
  /^\/register-token/i,
  /^\/api\/push-opened/i,
  // Louda callbacks carry louda ids, never a Textmob username.
  /^\/api\/louda\//i,
  /^\/api\/devpay\b/i,
  /webhook/i,
];

function guardDisabled(req, res, next) {
  try {
    const method = (req.method || "GET").toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();

    const path = req.path || req.url || "";
    if (GUARD_ALLOWLIST.some((re) => re.test(path))) return next();

    const b = req.body || {};
    const username =
      b.username ||
      b.currentUsername ||
      b.commenterUsername ||
      b.senderUsername ||
      b.fromId ||
      b.sender ||
      req.query?.username ||
      req.params?.username;
    // Multipart bodies are still empty here (multer runs inside the route) —
    // those routes carry their own isUserDisabled() check.
    if (!username) return next();

    isUserDisabled(username)
      .then((disabled) => {
        if (disabled) {
          return res.status(403).json({ error: "Account disabled. Cannot perform actions." });
        }
        next();
      })
      .catch(() => next()); // a failed check must never break the request
  } catch (e) {
    next();
  }
}

// --- HLS Proxy Middleware ---
// Redirects HLS requests from Express (port 5000) to NMS (port 8000)
app.get("/live/:postId/:file", async (req, res) => {
  if (!LIVE_STREAMING_ENABLED) {
    return res.status(503).json({ error: "live_disabled", message: LIVE_SOON_MESSAGE });
  }
  try {
    const { postId, file } = req.params;
    const nmsUrl = `http://localhost:8000/live/${postId}/${file}`;

    const response = await axios({
      method: 'get',
      url: nmsUrl,
      responseType: 'stream'
    });

    res.set(response.headers);
    response.data.pipe(res);
  } catch (err) {
    res.status(404).send("HLS Segment not found");
  }
});

// Legacy external keepalive pingers. They ran at boot + every minute, hitting
// third-party Render apps (including this one) and burning network/CPU on the
// same 0.1 CPU that serves users. Off unless explicitly enabled for diagnostics.
if (process.env.ENABLE_PINGERS === 'true') {
  const domains = [
    'https://textmob-web-app-dxqt.onrender.com/healthz',
    'https://textmob-web-app.onrender.com',
    'https://louda-back-end.onrender.com',
    'https://astrasearch-r1re.onrender.com',
    'https://mylex.onrender.com',
    'https://asilfcismail.onrender.com'
  ];
  const pingDomains = async () => {
    for (const domain of domains) {
      try {
        const response = await fetch(domain, { method: 'GET', timeout: 10000 });
        console.log(`[ping] ${domain} - ${response.status}`);
      } catch (error) {
        console.error(`[ping] ${domain} - ${error.message}`);
      }
    }
  };
  setInterval(pingDomains, 60000).unref();
  setTimeout(pingDomains, 5000).unref();
  setInterval(async () => {
    try { await fetch('https://asilfcismail.onrender.com'); } catch (_) {}
  }, 5 * 60 * 1000).unref();
}
// mailer.js
const { createMailTransport } = require("./server/mailTransport");

// Gmail HTTPS on Render Free, SMTP where outbound mail ports are available.
const transporter = createMailTransport();

// Only verify the SMTP connection at boot when explicitly requested. On Render
// free the outbound 465/587 ports are blocked, so verify() would just hang in
// the background (and log a failure on every deploy).
if (process.env.VERIFY_SMTP === 'true') {
  transporter.verify().then(() => {
    console.log("✔️ Mailer ready");
  }).catch(err => {
    console.warn("⚠️ Mailer verify failed (will still attempt sends):", err && err.message ? err.message : err);
  });
}

const { sendResetMail } = require('./server/resetMail');
const deliverResetMail = message => sendResetMail({ transporter }, message);

/**
 * Fire-and-forget email sender.
 * Does NOT await transporter.sendMail — caller will not be delayed.
 *
 * @param {string} to - recipient email address (or comma-separated list)
 * @param {string} subject - email subject
 * @param {string} message - main message HTML/text (we inject into template)
 */
// ── NOTIFICATION PREFERENCES ────────────────────────────────────────────────
const DEFAULT_NOTIFICATION_PREFS = {
  likes: { inApp: true, email: true },
  comments: { inApp: true, email: true },
  mentions: { inApp: true, email: true },
  followers: { inApp: true, email: true },
  newPost: { inApp: true, email: false }, // default email off to avoid spam
  messages: { inApp: true, email: true },
  mobcoins: { inApp: true, email: true },
  events: { inApp: true, email: true },
  discussions: { inApp: true, email: false }
};

// ---------------------------------------------------------------------------
// Structured notification payload (`notif.data`).
//
// Every notification carries the pieces a renderer (Activity screen, push
// toast, web Activity feed) needs to draw media, hashtags and avatars without
// a second fetch, plus the ids needed to route a tap and to reply in place.
//
//   kind        'post' | 'comment' | 'reply' | 'mention' | 'like' | 'follow'
//               | 'group' | 'status' | 'message' | 'gift' | 'mobcoins' | ...
//   text        plain body (comment text / post snippet)
//   image       media url (post photo, replied message image)
//   sticker     sticker url
//   video       video url
//   tags        hashtags seen in the content
//   mentions    @usernames seen in the content
//   postId, commentId, parentId   routing targets
//   replyToUsername               the author of the message being replied to
//   replyable     true when an inline Reply affordance should be offered
//   actor       { username, fullname, profile_pic }
//   reaction / amount / groupId / groupName / statusId    event specifics
// ---------------------------------------------------------------------------
const NOTIF_DATA_KEYS = [
  "kind", "text", "image", "sticker", "video",
  "tags", "mentions",
  "postId", "commentId", "parentId", "replyToUsername", "replyable",
  "reaction", "amount", "groupId", "groupName", "statusId",
  "roomId", "roomTitle",
];

function buildNotifData(data) {
  if (!data || typeof data !== "object") return undefined;
  const out = {};
  for (const key of NOTIF_DATA_KEYS) {
    const v = data[key];
    if (v === undefined || v === null) continue;
    if (typeof v === "string") {
      if (v) out[key] = v.slice(0, 500);
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[key] = v;
    } else if (Array.isArray(v)) {
      const arr = v.filter((x) => x !== undefined && x !== null && x !== "")
        .slice(0, 12).map((x) => String(x).slice(0, 80));
      if (arr.length) out[key] = arr;
    }
  }
  const a = data.actor;
  if (a && typeof a === "object") {
    out.actor = {
      username: a.username ? String(a.username).slice(0, 60) : "",
      fullname: a.fullname ? String(a.fullname).slice(0, 80) : "",
      profile_pic: a.profile_pic ? String(a.profile_pic).slice(0, 400) : "",
    };
  }
  if (!out.kind && typeof data.kind === "string") out.kind = data.kind;
  return Object.keys(out).length ? out : undefined;
}

// Structured payload for anything attached to a post: pulls the first media
// (split into image/video), the text snippet and hashtags so the Activity row
// can render a real preview instead of a generic sentence.
function postNotifData(post, extra = {}) {
  if (!post) return extra || {};
  const media0 = (Array.isArray(post.media) && post.media[0]) || post.image || "";
  const isVideo = post.type === "video" || /\.(mp4|mov|webm|m4v|m3u8)(\?|$)/i.test(media0);
  const tags = Array.isArray(post.hashtags) ? post.hashtags
    : (Array.isArray(post.tags) ? post.tags : []);
  return Object.assign({
    kind: "post",
    postId: post.id,
    text: String(post.text || post.title || "").slice(0, 300),
    image: media0 && !isVideo ? media0 : "",
    video: media0 && isVideo ? media0 : "",
    tags,
    replyable: true,
  }, extra);
}

/**
 * Universal notification trigger that respects user preferences.
 * @param {string} recipient - target username
 * @param {string} type - 'likes', 'comments', 'newPost', etc.
 * @param {object} options - { msg, title, link, subject, html, sender,
 *                            senderPic, data }
 *   options.title overrides the default push/toast title.
 *   options.data  is the structured payload documented above.
 */
async function triggerNotification(recipient, type, options = {}) {
  try {
    const { data: user, error } = await supabase
      .from("users")
      .select("email, notification_prefs, fullname")
      .eq("username", recipient)
      .single();

    if (error || !user) return;

    const prefs = user.notification_prefs || DEFAULT_NOTIFICATION_PREFS;
    const typePrefs = prefs[type] || DEFAULT_NOTIFICATION_PREFS[type] || { inApp: true, email: true };

    // 1. In-App Notification
    if (typePrefs.inApp && options.msg) {
      const data = buildNotifData(options.data);
      await addNotification(recipient, {
        id: Date.now() + Math.random(),
        title: options.title || "",
        message: options.msg,
        read: false,
        link: options.link || "/",
        timestamp: new Date().toISOString(),
        type: type,
        sender: options.sender,
        senderPic: options.senderPic,
        data: data || { kind: type },
      });
    }

    // 2. Email Notification
    if (typePrefs.email && user.email && options.subject && options.html) {
      sendNotificationEmail(user.email, options.subject, options.html);
    }
  } catch (err) {
    console.error(`[triggerNotification] failed for ${recipient}/${type}:`, err);
  }
}

function sendNotificationEmail(to, subject, message) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Textmob</title></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f8fafc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
          <tr>
            <td align="center" style="padding:32px 24px 8px;">
              <h1 style="margin:0;font-size:22px;font-weight:700;color:#2563eb;letter-spacing:-0.3px;">textmob</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px 16px;">
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td style="border-bottom:1px solid #e5e7eb;height:1px;line-height:1px;font-size:1px;">&nbsp;</td></tr></table>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 24px 24px;font-size:15px;line-height:1.6;color:#0f172a;">
              ${message}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:0 24px 32px;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="background-color:#2563eb;border-radius:8px;">
                    <a href="https://textmob.web.app" style="display:inline-block;padding:12px 32px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">Open Textmob</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td style="border-bottom:1px solid #e5e7eb;height:1px;line-height:1px;font-size:1px;">&nbsp;</td></tr></table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:0 24px 32px;font-size:12px;color:#9ca3af;line-height:1.5;">
              <a href="https://textmob.web.app/settings/notifications" style="color:#2563eb;text-decoration:none;font-weight:500;">Notification Settings</a>
              <span style="color:#d1d5db;margin:0 8px;">|</span>
              Textmob &middot; Lagos, Nigeria<br>
              &copy; 2026 Textmob. All rights reserved.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const mailOptions = {
    from: `"Textmob" <${process.env.SMTP_USER}>`,
    to: to,
    subject: subject,
    html: html
  };

  // Fire-and-forget: we don't await this promise. We handle success/error in then/catch.
  transporter.sendMail(mailOptions)
    .then(info => {
      console.log("[mail] Notification accepted", info.messageId);
    })
    .catch(err => {
      // Log but do not throw — caller won't be affected
      console.error("[mail] Notification failed", err?.code || "unknown");
    });
}

// Self-keepalive pinger removed (was hitting the app every 5 min from inside
// the same process). Enable with ENABLE_PINGERS=true only when debugging.

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// --- DevPay SDK Initialization ---
const devpay = new DevPay({
  appId: process.env.DEVPAY_APP_ID,
  secret: process.env.DEVPAY_SECRET,
  gatewayUrl: process.env.DEVPAY_GATEWAY_URL,
});


// Must run before every route below it (Express resolves the stack in order).
app.use(guardDisabled);
require('./server/accountDeletion')({
  app, db: supabase, textDb,
  async invalidate(username,id) {
    await sessions.revoke(id);
    await supabase.from('app_opens').delete().eq('username',username);
    invalidateDisabledCache(username);
    authorMobcoinsCache.delete(username);
    tatuLocationMap.delete(username);
    tatuDeviceMap.delete(username);
    delete tatuCurrentSession[username];
    for (const [id, session] of tatuSessions) if (session.username === username) tatuSessions.delete(id);
    for (let i = tatuEvents.length - 1; i >= 0; i--) {
      if (tatuEvents[i].username === username) tatuEvents.splice(i, 1);
    }
  },
  notify(email, date) {
    sendNotificationEmail(email, 'Textmob account deletion scheduled',
      '<p>Your account has been disabled. Deletion is scheduled for ' + date +
      '. If you did not request this, contact sharpbrainspublishers@gmail.com immediately. Never send your password.</p>');
  },
  async cleanup(profile, records) {
    const media = new Set([profile.profile_pic_public_id]);
    for (const post of records.Posts || []) {
      if (Array.isArray(post.media_public_ids)) for (const id of post.media_public_ids) media.add(id);
    }
    for (const id of media) if (typeof id === 'string' && id) await destroyMedia(id);
  },
});

// ---------------------------------------------------------------------------
// POST /api/louda/status-notify
// Louda status uploads live in the Louda backend, so the client tells us who
// was invited. Recipients may be Textmob usernames or raw phone numbers (Louda
// contacts only carry phones) — phones are resolved here in one query.
// Emits the same in-app row + push as every other Activity notification.
// body: { username, recipients: string[], statusId?, caption?, media? }
// ---------------------------------------------------------------------------
const PHONEISH = /^\+?[\d][\d\s\-()]{5,}$/;

app.post('/api/louda/status-notify', async (req, res) => {
  try {
    const { username, recipients, statusId, caption, media } = req.body || {};
    if (!username) return res.status(400).json({ error: 'username required' });
    if (await isUserDisabled(username)) return res.status(403).json({ error: 'Account disabled' });

    const list = (Array.isArray(recipients) ? recipients : [])
      .map((r) => String(r || '').trim())
      .filter(Boolean)
      .slice(0, 200);
    if (!list.length) return res.json({ ok: true, sent: 0 });

    const usernames = new Set(list.filter((r) => !PHONEISH.test(r)));
    const phones = new Set();
    for (const p of list.filter((r) => PHONEISH.test(r))) {
      const raw = p.replace(/[\s\-()]/g, '');
      phones.add(p);
      phones.add(raw);
      if (raw.startsWith('234')) phones.add('0' + raw.slice(3));
      if (raw.startsWith('0')) phones.add('+234' + raw.slice(1));
      if (raw.startsWith('234')) phones.add('+234' + raw.slice(3));
    }

    if (phones.size) {
      const { data: byPhone } = await supabase
        .from('users')
        .select('username, phone')
        .in('phone', Array.from(phones));
      (byPhone || []).forEach((u) => { if (u.username) usernames.add(u.username); });
    }

    const trimmedCaption = caption ? String(caption).slice(0, 160) : '';
    let sent = 0;
    for (const recipient of usernames) {
      if (recipient === username) continue;
      try {
        await triggerNotification(recipient, 'statuses', {
          title: 'New status',
          msg: trimmedCaption
            ? `${username} posted a status: "${trimmedCaption}"`
            : `${username} posted a new status`,
          link: '/chats',
          sender: username,
          data: {
            kind: 'status',
            statusId: statusId ? String(statusId) : undefined,
            image: media ? String(media) : undefined,
            text: trimmedCaption,
            replyable: true,
            actor: { username },
          },
        });
        sent++;
      } catch (e) {
        console.error('[status-notify] failed for', recipient, e && e.message);
      }
    }

    res.json({ ok: true, sent });
  } catch (err) {
    console.error('[status-notify] error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});
async function updateMobcoins(userId, amount, notify = true, reason = "Mobcoin update", link = "/wallet", extraMsg = "") {
  const { data: user, error: userErr } = await supabase
    .from("users")
    .select("mobcoins, email, fullname, username")
    .eq("username", userId)
    .single();

  if (userErr || !user) throw new Error("User not found");

  const newBalance = (user.mobcoins || 0) + amount;

  const { error: updateErr } = await supabase
    .from("users")
    .update({ mobcoins: newBalance })
    .eq("username", userId);

  if (updateErr) throw new Error("Failed to update Mobcoins");

  if (notify) {
    const message =
      amount > 0
        ? `You received ${amount} Mobcoins.`
        : `You spent ${Math.abs(amount)} Mobcoins.`;

    triggerNotification(userId, 'mobcoins', {
      msg: extraMsg || `${message} (${reason})`,
      title: 'Mobcoin update',
      data: { kind: 'mobcoins', amount },
      link: link,
      subject: "Mobcoin Activity",
      html: `
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi <strong>${user.fullname || user.username}</strong>,</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">There has been an update to your Mobcoin balance:</p>
          <p style="margin:0 0 16px;padding:12px 16px;background-color:#f8fafc;border-radius:8px;font-size:14px;line-height:1.6;color:#0f172a;">${extraMsg || message}</p>
          <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;"><em>Reason:</em> ${reason}</p>
          `
    });
  }

  return newBalance;
}
// Multer config: limit size and only accept images/videos
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|mp4|mov|avi|quicktime|octet-stream|webm|ogg|mpeg|mp3|wav|m4a|aac|x-m4a|mp4|video|audio/;
    const ext = path.extname(file.originalname).toLowerCase();
    const mimetype = (file.mimetype || '').toLowerCase();
    if (allowedTypes.test(ext) || allowedTypes.test(mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("File type not allowed"));
    }
  },
});
app.get('/', function (req, res) {
  const legacyIndex = path.join(__dirname, 'public', 'newindex.html');
  if (require('fs').existsSync(legacyIndex)) return res.sendFile(legacyIndex);
  res.status(200).json({ ok: true, service: 'textmob-api', db: 'textdb' });
})

// In-memory array to store reset codes
const resetCodes = [];
function validateReset(identifier,code) {
  if (typeof identifier !== 'string') return null;
  const row = resetCodes.find(item => item.identifier===identifier.trim() && item.expiresAt>Date.now());
  if (!row) return null;
  if (row.resetCode===code) return row;
  row.failures=(row.failures||0)+1;
  if (row.failures>=5) resetCodes.splice(resetCodes.indexOf(row),1);
  return null;
}

// Function to clean expired codes
const cleanExpiredCodes = () => {
  const now = Date.now();
  const valid = resetCodes.filter(code => code.expiresAt > now);
  resetCodes.length = 0;
  resetCodes.push(...valid);
};

// --- TURN Server Credentials (Metered.live) ---
// Verify if user exists in database
app.get("/api/verify-user", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Username required" });

    const { data: user, error } = await supabase
      .from("users")
      .select("username")
      .eq("username", username)
      .maybeSingle();

    if (error) {
      console.error("[VERIFY-USER ERROR]", error);
      return res.status(500).json({ error: "Database error" });
    }

    res.json({ exists: !!user });
  } catch (err) {
    console.error("[VERIFY-USER CRITICAL ERROR]", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// --- GET /legacy-usernames -------------------------------------------------
// Returns the exact list of usernames that contain characters a URL-safe
// mention regex like /@[\w.-]+/ cannot match (spaces, emojis, accents, etc).
// Clients use this list to build a precise alternation so those @mentions
// still link to the correct profile. Cache for 60s (list is tiny; users
// rarely get added/renamed).
let legacyUsernamesCache = null;
let legacyUsernamesExpiry = 0;
app.get("/legacy-usernames", async (req, res) => {
  try {
    if (legacyUsernamesCache && Date.now() < legacyUsernamesExpiry) {
      return res.json({ usernames: legacyUsernamesCache });
    }
    const { data: rows, error } = await supabase.from("users").select("username");
    if (error) throw error;
    const usernames = (rows || [])
      .map(r => r && r.username)
      .filter(u => u && !/^[\w.-]+$/.test(u)); // needs special mention handling
    legacyUsernamesCache = usernames;
    legacyUsernamesExpiry = Date.now() + 60 * 1000;
    res.json({ usernames });
  } catch (err) {
    console.error("[LEGACY-USERNAMES ERROR]", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.get("/api/check-disabled", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Username required" });

    const { data: user, error } = await supabase
      .from("users")
      .select("disabled")
      .eq("username", username)
      .maybeSingle();

    if (error) return res.status(500).json({ error: "Database error" });
    if (!user) return res.json({ disabled: false });

    res.json({ disabled: String(user.disabled) === "true" });
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});

// Login Endpoint (Modified to include phone)
app.post("/login", async (req, res) => {
  try {
    const { identifier, password } = req.body;


    if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier || !password || password.length > 1024) {
      console.warn("[LOGIN FAILED] Missing credentials");
      return res.status(400).json({ error: "Identifier and password are required" });
    }

    const cleanId = identifier.trim();
    if (!cleanId || /[,()*%]/.test(cleanId)) return res.status(400).json({error:'Invalid identifier or password'});

    // Use ilike for case-insensitive matching on username and email
    const { data: user, error: userError } = await supabase
      .from("users")
      .select("*")
      .or(`username.ilike.${cleanId},fullname.ilike.${cleanId},email.ilike.${cleanId},phone.ilike.${cleanId}`)
      .single();

    if (userError && userError.code !== "PGRST116") {
      console.error("[LOGIN ERROR] Supabase error:", userError);
      return res.status(500).json({ error: "Database error" });
    }

    if (!user) {
      console.warn(`[LOGIN FAILED] User not found for identifier: "${cleanId}"`);
      return res.status(400).json({ error: "Invalid identifier or password" });
    }

    if (![user.username,user.fullname,user.email,user.phone].some(v=>v && String(v).toLowerCase()===cleanId.toLowerCase()) || !passwords.matches(password,user.password)) {
      console.warn(`[LOGIN FAILED] Password mismatch for user: "${user.username}"`);
      return res.status(400).json({ error: "Invalid identifier or password" });
    }

    if (String(user.disabled) === 'true') {
      return res.status(403).json({ error: 'Account disabled. Contact Textmob support for help.' });
    }

    console.log(`[LOGIN SUCCESS] User: "${user.username}"`);

    Promise.resolve(
      sendNotificationEmail(
        user.email,
        "New Login Detected on Textmob",
        `
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi <strong>${user.fullname || user.username}</strong>,</p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">We noticed a new login to your Textmob account.</p>
      <p style="margin:0;padding:16px;background-color:#f8fafc;border-radius:8px;font-size:14px;line-height:1.6;color:#64748b;">
        If this was <strong>you</strong>, no action is needed.<br>
        If this was <strong>not you</strong>, please secure your account immediately.
      </p>
    `
      )
    ).catch(e => console.error("Email notification failed:", e));

    const { password: ignoredPassword, ...profile } = user;
    if (passwords.legacy(user.password) && process.env.TEXTMOB_PASSWORD_KEY) {
      const upgraded = await supabase.from('users').update({password:passwords.seal(password)})
        .eq('id',user.id).eq('password',user.password).select('id').single();
      if (upgraded.error || !upgraded.data) return res.status(409).json({error:'Please sign in again.'});
    }
    const callSession = await sessions.issue(user);
    const web = req.get('X-Textmob-Web') === '1';
    if (web) sessions.cookie(res,callSession,req.body.remember !== false);
    res.set("Cache-Control", "no-store").json({ message: "Login successful", user: profile, callSession:web ? undefined : callSession });
  } catch (error) {
    console.error("[LOGIN CRITICAL ERROR]:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Forgot Password Endpoint
app.post("/forgot-password", async (req, res) => {
  try {
    const { identifier } = req.body;

    const account = typeof identifier === 'string' ? identifier.trim() : '';
    if (!account || account.length > 254 || /[,()\r\n]/.test(account)) {
      return res.status(400).json({ error: "Enter your username or email." });
    }

    const query = supabase.from("users").select("id, fullname, email");
    const { data: matches, error } = await (account.includes('@')
      ? query.eq("email", account.toLowerCase())
      : query.or(`username.eq.${account},fullname.eq.${account},phone.eq.${account}`)).limit(2);
    if (error || !Array.isArray(matches)) {
      console.error('[reset] Account lookup failed', error?.code);
      return res.status(503).json({ error: "Account lookup unavailable. Try again later." });
    }
    if (matches.length !== 1 || !matches[0].email) {
      console.warn('[reset] Lookup:', !matches.length ? 'no match' : matches.length > 1 ? 'multiple matches' : 'missing email');
      return res.status(404).json({ error: "Couldn't identify one account. Try your username." });
    }
    const user = matches[0];
    const resetCode = crypto.randomInt(1000, 10000).toString();
    const sent = await deliverResetMail({
      to: user.email,
      subject: "Password Reset Request — Textmob",
      html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Password Reset — Textmob</title></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
        <tr><td align="center" style="padding:32px 24px 8px;">
          <h1 style="margin:0;font-size:22px;font-weight:700;color:#2563eb;letter-spacing:-0.3px;">textmob</h1>
        </td></tr>
        <tr><td style="padding:0 24px 16px;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td style="border-bottom:1px solid #e5e7eb;height:1px;line-height:1px;font-size:1px;">&nbsp;</td></tr></table></td></tr>
        <tr><td style="padding:8px 24px 24px;font-size:15px;line-height:1.6;color:#0f172a;">
          <p style="margin:0 0 16px;">Hi ${escapeHtml(user.fullname)},</p>
          <p style="margin:0 0 16px;">We received a request to reset your Textmob password. Your verification code is:</p>
          <p style="margin:0 0 16px;font-size:32px;font-weight:700;color:#2563eb;letter-spacing:4px;text-align:center;">${resetCode}</p>
          <p style="margin:0 0 16px;padding:12px;background-color:#f8fafc;border-radius:8px;font-size:13px;color:#64748b;">This code is valid for 15 minutes. If you didn't request this, please ignore this email.</p>
          <p style="margin:0;color:#64748b;font-size:14px;">Best regards,<br>Textmob Team</p>
        </td></tr>
        <tr><td style="padding:0 24px 24px;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td style="border-bottom:1px solid #e5e7eb;height:1px;line-height:1px;font-size:1px;">&nbsp;</td></tr></table></td></tr>
        <tr><td align="center" style="padding:0 24px 32px;font-size:12px;color:#9ca3af;line-height:1.5;">
          <a href="https://textmob.web.app/settings/notifications" style="color:#2563eb;text-decoration:none;font-weight:500;">Notification Settings</a>
          <span style="color:#d1d5db;margin:0 8px;">|</span>
          Textmob &middot; Lagos, Nigeria<br>
          &copy; 2026 Textmob. All rights reserved.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
    });
    if (!sent) return res.status(503).json({ error: "Could not send the reset email. Try again later." });

    cleanExpiredCodes();
    for (let i = resetCodes.length - 1; i >= 0; i--) {
      if (resetCodes[i].userId === user.id) resetCodes.splice(i, 1);
    }
    resetCodes.push({ userId: user.id, resetCode, expiresAt: Date.now() + 15 * 60 * 1000, identifier: account });
    if (resetCodes.length > 1000) resetCodes.splice(0, resetCodes.length - 1000);
    res.json({ message: "Password reset email accepted for delivery" });
  } catch {
    console.error("[reset] Could not process request");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Verify Reset Code Endpoint
app.post("/verify-reset-code", async (req, res) => {
  try {
    const { identifier, code } = req.body;

    if (!identifier || !code) {
      return res.status(400).json({ error: "Identifier and code are required" });
    }

    cleanExpiredCodes();
    const resetEntry = validateReset(identifier,code);

    if (!resetEntry) {
      return res.status(400).json({ error: "Invalid or expired reset code" });
    }

    res.json({ message: "Reset code verified successfully" });
  } catch (error) {
    console.error("Verify Reset Code Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Reset Password Endpoint
app.post("/reset-password", async (req, res) => {
  try {
    const { identifier, code, newPassword } = req.body;

    if (!identifier || !code || typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 1024) {
      return res.status(400).json({ error: "Identifier, code, and new password are required" });
    }

    cleanExpiredCodes();
    const resetEntry = validateReset(identifier,code);

    if (!resetEntry) {
      return res.status(400).json({ error: "Invalid or expired reset code" });
    }

    resetCodes.splice(resetCodes.indexOf(resetEntry), 1);
    // Update password
    const { error: updateError } = await supabase
      .from("users")
      .update({ password: passwords.seal(newPassword) })
      .eq("id", resetEntry.userId);

    if (updateError) {
      console.error("Error updating password:", updateError);
      return res.status(500).json({ error: "Failed to reset password" });
    }

    await sessions.revoke(resetEntry.userId);


    // Send confirmation email
    const { data: user } = await supabase
      .from("users")
      .select("fullname, email")
      .eq("id", resetEntry.userId)
      .single();

    if (user?.email) await deliverResetMail({
      to: user.email,
      subject: "Password Reset Successful — Textmob",
      html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Password Reset — Textmob</title></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f8fafc;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
        <tr><td align="center" style="padding:32px 24px 8px;">
          <h1 style="margin:0;font-size:22px;font-weight:700;color:#2563eb;letter-spacing:-0.3px;">textmob</h1>
        </td></tr>
        <tr><td style="padding:0 24px 16px;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td style="border-bottom:1px solid #e5e7eb;height:1px;line-height:1px;font-size:1px;">&nbsp;</td></tr></table></td></tr>
        <tr><td style="padding:8px 24px 24px;font-size:15px;line-height:1.6;color:#0f172a;">
          <p style="margin:0 0 16px;">Hi ${escapeHtml(user.fullname)},</p>
          <p style="margin:0 0 16px;">Your Textmob password has been successfully reset.</p>
          <p style="margin:0;padding:12px;background-color:#f8fafc;border-radius:8px;font-size:13px;color:#64748b;">If this wasn't you, please contact us immediately at gidadoismail24@gmail.com.</p>
        </td></tr>
        <tr><td style="padding:0 24px 24px;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td style="border-bottom:1px solid #e5e7eb;height:1px;line-height:1px;font-size:1px;">&nbsp;</td></tr></table></td></tr>
        <tr><td align="center" style="padding:0 24px 32px;font-size:12px;color:#9ca3af;line-height:1.5;">
          <a href="https://textmob.web.app/settings/notifications" style="color:#2563eb;text-decoration:none;font-weight:500;">Notification Settings</a>
          <span style="color:#d1d5db;margin:0 8px;">|</span>
          Textmob &middot; Lagos, Nigeria<br>
          &copy; 2026 Textmob. All rights reserved.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
    });

    res.json({ message: "Password reset successful" });
  } catch (error) {
    console.error("Reset Password Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});
app.get('/auth', function (req, res) {
  res.redirect('https://textmob.web.app/auth')
})

app.get('/foryou', function (req, res) {
  res.redirect('/')
})
app.get('/messages', function (req, res) {
  res.redirect('https://textmob.web.app/chats')
})
app.get('/accountscenter', function (req, res) {
  res.redirect('https://textmob.web.app/accountscenter')
})

/**
 * server.js
 * Full sitemap + bot-SEO routes for Textmob on Render
 *
 * Requirements / env:
 *   - NODE 18+ (global fetch available)
 *   - Set SITE_URL or SPA_HOST to "https://asilfcismail.onrender.com"
 *   - Optionally set SITEMAP_REFRESH_KEY for protecting the refresh endpoint
 *   - Replace supabase / supabase2 with your actual Supabase clients
 *
 * How to use:
 *   - Place in your Express app root (or replace your current server.js)
 *   - npm install express
 *   - Start with node server.js (Render will handle)
 */

// ---------- CONFIG ----------
const SPA_HOST = process.env.SITE_URL || process.env.SPA_HOST || "https://asilfcismail.onrender.com";
const SITE_URL = SPA_HOST;
const MAX_URLS_PER_SITEMAP = parseInt(process.env.MAX_URLS_PER_SITEMAP || "50000", 10);
const CACHE_TTL_MS = 1000 * 60 * 5; // 5 minutes cache TTL
const SITEMAP_REFRESH_KEY = process.env.SITEMAP_REFRESH_KEY || ""; // set in Render secrets for safety


// ---------- HELPERS ----------
const BOT_REGEXES = [
  /Googlebot/i,
  /Googlebot-Image/i,
  /Bingbot/i,
  /Baiduspider/i,
  /YandexBot/i,
  /Slurp/i,
  /DuckDuckBot/i,
  /facebookexternalhit/i,
  /Twitterbot/i
];
function isBotReq(req) {
  const ua = (req.headers["user-agent"] || "");
  const q = req.query || {};
  if (q.render === "1" || q._escaped_fragment_ === "1") return true;
  return BOT_REGEXES.some(r => r.test(ua));
}
const escapeHtml = s =>
  (s === undefined || s === null) ? "" : String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// simple in-memory cache
const cach = new Map();
function cacheGet(key) {
  const rec = cach.get(key);
  if (!rec) return null;
  if (Date.now() - rec.ts > CACHE_TTL_MS) {
    cach.delete(key);
    return null;
  }
  return rec.value;
}
function cacheSet(key, value) {
  if (cach.size >= 1000 && !cach.has(key)) cach.delete(cach.keys().next().value);
  cach.set(key, { ts: Date.now(), value });
}
function cacheClear(pattern) {
  if (!pattern) return cach.clear();
  for (const k of Array.from(cach.keys())) if (k.includes(pattern)) cach.delete(k);
}

// ---------- BOT-FACING PROFILE: /u/:username ----------
app.get("/u/:username", async (req, res) => {
  try {
    const raw = req.params.username || "";
    const username = raw.split("@").pop().trim();
    if (!username) return res.status(400).send("Invalid username");

    // humans -> redirect to SPA @username
    if (!isBotReq(req)) {
      return res.redirect(302, `${SPA_HOST}/@${encodeURIComponent(username)}`);
    }

    const cacheKey = `profile:${username}`;
    const cached = cacheGet(cacheKey);
    if (cached) {
      res.set("Content-Type", "text/html; charset=utf-8");
      return res.send(cached);
    }

    // fetch user row (adjust selected fields if necessary)
    const { data: user, error } = await supabase
      .from("users")
      .select("id,fullname,username,profile_pic,biography,profile_type,followers,following,created_at,created_at")
      .eq("username", username)
      .single();

    if (error || !user) {
      const nf = `<!doctype html><html><head><meta charset="utf-8"/><title>User not found</title><meta name="robots" content="noindex,nofollow"/></head><body><h1>User not found</h1></body></html>`;
      return res.status(404).send(nf);
    }

    const profileUrl = `${SPA_HOST}/@${encodeURIComponent(user.username)}`;

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "Person",
      "name": user.fullname || user.username,
      "url": profileUrl,
      "image": user.profile_pic || "",
      "description": (user.biography || "").slice(0, 300)
    };

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(user.fullname || user.username)} • Textmob</title>
  <meta name="description" content="${escapeHtml((user.biography || "").slice(0, 160))}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${profileUrl}">
  <meta property="og:type" content="profile">
  <meta property="og:title" content="${escapeHtml(user.fullname || user.username)} • Textmob">
  <meta property="og:description" content="${escapeHtml((user.biography || "").slice(0, 160))}">
  <meta property="og:image" content="${escapeHtml(user.profile_pic || '')}">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  <style>
    body{font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial;line-height:1.4;color:#0f172a;background:#fff;margin:0;padding:24px;}
    .card{max-width:900px;margin:24px auto;padding:24px;border-radius:12px;border:1px solid #e6eef8;box-shadow:0 8px 24px rgba(15,23,42,0.04);}
    .meta{display:flex;gap:20px;align-items:center;}
    img.avatar{width:96px;height:96px;border-radius:12px;object-fit:cover;border:1px solid #edf2f7;}
    h1{margin:0 0 8px;font-size:22px;color:#0b1320;}
    p.bio{margin:6px 0 12px;color:#334155;}
    .stats{color:#475569;font-size:14px}
    a.cta{display:inline-block;margin-top:14px;padding:10px 14px;border-radius:8px;text-decoration:none;background:#0ea5a4;color:#fff;font-weight:600;}
  </style>
</head>
<body>
  <div class="card">
    <div class="meta">
      <img class="avatar" src="${escapeHtml(user.profile_pic || '')}" alt="${escapeHtml(user.username)}"/>
      <div>
        <h1>${escapeHtml(user.fullname || user.username)}</h1>
        <div class="stats">Followers: ${Array.isArray(user.followers) ? user.followers.length : 0} • Following: ${Array.isArray(user.following) ? user.following.length : 0}</div>
      </div>
    </div>
    <p class="bio">${escapeHtml(user.biography || "This user hasn't written a bio yet.")}</p>
    <a class="cta" href="${profileUrl}">Open @${escapeHtml(user.username)} on Textmob</a>
  </div>
</body>
</html>`;

    cacheSet(cacheKey, html);
    res.set("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (err) {
    console.error("Profile SEO error", err);
    res.status(500).send("Server error");
  }
});

// ---------- BOT-FACING POST: /p/:id ----------
app.get("/p/:id", async (req, res) => {
  try {
    const id = req.params.id;
    if (!id) return res.status(400).send("Invalid id");

    if (!isBotReq(req)) {
      return res.redirect(302, `${SPA_HOST}/post/${encodeURIComponent(id)}`);
    }

    const cacheKey = `post:${id}`;
    const cached = cacheGet(cacheKey);
    if (cached) {
      res.set("Content-Type", "text/html; charset=utf-8");
      return res.send(cached);
    }

    const { data: post, error } = await supabase2
      .from("Posts")
      .select("*")
      .eq("id", id)
      .single();

    if (error || !post) {
      return res.status(404).send(`<!doctype html><html><head><title>Post not found</title><meta name="robots" content="noindex,nofollow"/></head><body><h1>Post not found</h1></body></html>`);
    }

    const postUrl = `${SPA_HOST}/post/${post.id || id}`;
    let jsonLd;
    if (post.type === "event") {
      jsonLd = {
        "@context": "https://schema.org",
        "@type": "Event",
        "name": post.title || `Event by ${post.username}`,
        "description": (post.text || "").slice(0, 300),
        "startDate": post.startDate || null,
        "endDate": post.endDate || null,
        "location": { "@type": "Place", "name": "Online" },
        "url": postUrl
      };
    } else {
      jsonLd = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": post.title || `Post by ${post.username}`,
        "author": { "@type": "Person", "name": post.username },
        "datePublished": post.created_at || undefined,
        "image": (Array.isArray(post.media) && post.media[0]) || undefined,
        "articleBody": (post.text || "").slice(0, 300),
        "url": postUrl
      };
    }

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml((post.title || "").slice(0, 60) || `Post by ${post.username}`)} • Textmob</title>
  <meta name="description" content="${escapeHtml((post.text || "").slice(0, 160))}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${postUrl}">
  <meta property="og:type" content="${post.type === 'event' ? 'article' : 'article'}">
  <meta property="og:title" content="${escapeHtml((post.title || "").slice(0, 60) || `Post by ${post.username}`)}">
  <meta property="og:description" content="${escapeHtml((post.text || "").slice(0, 160))}">
  <meta property="og:image" content="${escapeHtml((post.media && post.media[0]) || '')}">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  <style>
    body{font-family:Inter,system-ui,Roboto,-apple-system;line-height:1.45;color:#0b1220;background:#fff;margin:0;padding:20px;}
    .wrap{max-width:900px;margin:28px auto;padding:20px;border-radius:12px;border:1px solid #eef2ff;background:#ffffff;}
    h1{margin:0 0 10px;font-size:20px;color:#0b1320;}
    .by{color:#475569;margin-bottom:12px;}
    .content{color:#334155;font-size:15px;margin-bottom:14px;white-space:pre-wrap;}
    img.media{max-width:100%;height:auto;border-radius:8px;margin-top:8px;border:1px solid #edf2f7;}
    a.cta{display:inline-block;margin-top:14px;padding:10px 14px;border-radius:8px;text-decoration:none;background:#0ea5a4;color:#fff;font-weight:600;}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>${escapeHtml(post.title || `Post by ${post.username}`)}</h1>
    <div class="by">By <strong>${escapeHtml(post.username)}</strong> • ${new Date(post.created_at || Date.now()).toLocaleString()}</div>
    <div class="content">${escapeHtml(post.text || "")}</div>
    ${Array.isArray(post.media) ? post.media.map(m => `<img class="media" src="${escapeHtml(m)}" alt="post media" />`).join("") : ""}
    <p><a class="cta" href="${postUrl}">Open post on Textmob</a></p>
  </div>
</body>
</html>`;

    cacheSet(cacheKey, html);
    res.set("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (err) {
    console.error("Post SEO error", err);
    res.status(500).send("Server error");
  }
});

// ---------- SITEMAP INDEX: /sitemap.xml ----------
function escapeXml(s) {
  if (!s && s !== 0) return "";
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function urlEntry({ loc, lastmod, changefreq, priority }) {
  let xml = "<url>";
  xml += `<loc>${escapeXml(loc)}</loc>`;
  if (lastmod) xml += `<lastmod>${escapeXml(new Date(lastmod).toISOString())}</lastmod>`;
  if (changefreq) xml += `<changefreq>${escapeXml(changefreq)}</changefreq>`;
  if (typeof priority !== "undefined") xml += `<priority>${escapeXml(String(priority))}</priority>`;
  xml += "</url>\n";
  return xml;
}
// ── POST /profile/:username/change-password ───────────────────────────────────
// Validates current password, then updates to new one.
// Uses the same password hashing you use in /login and /signup.

app.post("/profile/:username/change-password", async (req, res) => {
  try {
    const { username } = req.params;
    const { currentPassword, newPassword } = req.body;

    if (!username || !currentPassword || typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 1024) {
      return res.status(400).json({ error: "All fields are required" });
    }

    // 1. Fetch the user's current hashed password
    const { data: user, error: fetchErr } = await supabase
      .from("users")
      .select("password")
      .eq("username", username)
      .single();

    if (fetchErr || !user) {
      return res.status(404).json({ error: "User not found" });
    }

    // 2. Verify current password
    if (!passwords.matches(currentPassword,user.password)) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    // 3. Update to new password
    const { error: updateErr } = await supabase
      .from("users")
      .update({ password: passwords.seal(newPassword) })
      .eq("username", username);

    if (updateErr) {
      return res.status(500).json({ error: "Failed to update password" });
    }
    await sessions.revoke(req.accountId);

    res.json({ success: true, message: "Password updated successfully" });
  } catch (err) {
    console.error("/change-password error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
app.get("/sitemap.xml", async (req, res) => {
  try {
    const cacheKey = "sitemap_index";
    const cached = cacheGet(cacheKey);
    if (cached) {
      res.set("Content-Type", "application/xml");
      return res.send(cached);
    }

    // counts (head queries)
    const [{ count: postsCountObj }, { count: usersCountObj }] = await Promise.all([
      supabase2.from("Posts").select("id", { count: "exact", head: true }),
      supabase.from("users").select("username", { count: "exact", head: true })
    ]);

    const postsCount = (postsCountObj && postsCountObj.count) || 0;
    const usersCount = (usersCountObj && usersCountObj.count) || 0;

    const postPages = Math.max(1, Math.ceil(postsCount / MAX_URLS_PER_SITEMAP));
    const userPages = Math.max(1, Math.ceil(usersCount / MAX_URLS_PER_SITEMAP));
    const nowIso = new Date().toISOString();

    let indexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

    for (let i = 1; i <= postPages; i++) {
      indexXml += `<sitemap><loc>${escapeXml(`${SITE_URL}/sitemap-posts-${i}.xml`)}</loc><lastmod>${nowIso}</lastmod></sitemap>\n`;
    }
    for (let i = 1; i <= userPages; i++) {
      indexXml += `<sitemap><loc>${escapeXml(`${SITE_URL}/sitemap-users-${i}.xml`)}</loc><lastmod>${nowIso}</lastmod></sitemap>\n`;
    }

    indexXml += `<sitemap><loc>${escapeXml(`${SITE_URL}/sitemap-static.xml`)}</loc><lastmod>${nowIso}</lastmod></sitemap>\n`;

    indexXml += "</sitemapindex>";
    cacheSet(cacheKey, indexXml);
    res.set("Content-Type", "application/xml");
    res.send(indexXml);
  } catch (err) {
    console.error("sitemap index error", err);
    res.status(500).send("<?xml version=\"1.0\" encoding=\"UTF-8\"?><error>Server error</error>");
  }
});

// ---------- SITEMAP CHUNK BUILDERS ----------
async function buildSitemapChunk(type, page) {
  const cacheKey = `sitemap_${type}_${page}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const limit = MAX_URLS_PER_SITEMAP;
  const from = (page - 1) * limit;
  const to = from + limit - 1;
  let rows = [];

  if (type === "posts") {
    const { data, error } = await supabase2
      .from("Posts")
      .select("id,created_at,created_at,title")
      .order("created_at", { ascending: false })
      .range(from, to);
    if (error) throw error;
    rows = data || [];
  } else {
    const { data, error } = await supabase
      .from("users")
      .select("username,created_at,created_at,fullname")
      .order("created_at", { ascending: false })
      .range(from, to);
    if (error) throw error;
    rows = data || [];
  }

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

  if (type === "posts") {
    for (const r of rows) {
      const loc = `${SITE_URL}/p/${encodeURIComponent(r.id)}`;
      const lastmod = r.created_at || r.created_at;
      xml += urlEntry({ loc, lastmod, changefreq: "weekly", priority: 0.7 });
    }
  } else {
    for (const r of rows) {
      const username = (r.username || "").split("@").pop().trim();
      const loc = `${SITE_URL}/u/${encodeURIComponent(username)}`;
      const lastmod = r.created_at || r.created_at;
      xml += urlEntry({ loc, lastmod, changefreq: "weekly", priority: 0.8 });
    }
  }

  xml += "</urlset>";
  cacheSet(cacheKey, xml);
  return xml;
}

app.get("/sitemap-posts-:page.xml", async (req, res) => {
  try {
    const page = parseInt(req.params.page || "1", 10);
    if (isNaN(page) || page < 1) return res.status(400).send("Invalid page");
    const xml = await buildSitemapChunk("posts", page);
    res.set("Content-Type", "application/xml");
    res.send(xml);
  } catch (err) {
    console.error("sitemap posts error", err);
    res.status(500).send("<?xml version=\"1.0\" encoding=\"UTF-8\"?><error>Server error</error>");
  }
});

app.get("/sitemap-users-:page.xml", async (req, res) => {
  try {
    const page = parseInt(req.params.page || "1", 10);
    if (isNaN(page) || page < 1) return res.status(400).send("Invalid page");
    const xml = await buildSitemapChunk("users", page);
    res.set("Content-Type", "application/xml");
    res.send(xml);
  } catch (err) {
    console.error("sitemap users error", err);
    res.status(500).send("<?xml version=\"1.0\" encoding=\"UTF-8\"?><error>Server error</error>");
  }
});

app.get("/sitemap-static.xml", (req, res) => {
  const cacheKey = "sitemap_static";
  const cached = cacheGet(cacheKey);
  if (cached) {
    res.set("Content-Type", "application/xml");
    return res.send(cached);
  }
  const SPA = SPA_HOST;
  const nowIso = new Date().toISOString();
  const staticUrls = [
    { loc: SPA + "/", lastmod: nowIso, changefreq: "daily", priority: "1.0" },
    { loc: SPA + "/about.html", lastmod: nowIso, changefreq: "monthly", priority: "0.9" },
    { loc: SPA + "/terms.html", lastmod: nowIso, changefreq: "monthly", priority: "0.6" },
    { loc: SPA + "/privacy.html", lastmod: nowIso, changefreq: "monthly", priority: "0.6" },
    { loc: SPA + "/auth", lastmod: nowIso, changefreq: "monthly", priority: "0.7" }
  ];
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  for (const u of staticUrls) {
    xml += urlEntry(u);
  }
  xml += "</urlset>";
  cacheSet(cacheKey, xml);
  res.set("Content-Type", "application/xml");
  res.send(xml);
});

// ---------- SITEMAP REFRESH (cache clear) ----------
app.post("/sitemap-refresh", (req, res) => {
  const key = (req.query.key || req.headers["x-refresh-key"] || "");
  if (SITEMAP_REFRESH_KEY && key !== SITEMAP_REFRESH_KEY) {
    return res.status(403).json({ error: "Forbidden" });
  }
  cacheClear("");
  return res.json({ ok: true, message: "Sitemap cache cleared" });
});
// ── GET /follow-status ──────────────────────────────────────
app.get("/follow-status", async (req, res) => {
  try {
    const from = String(req.query.from || "").trim();
    const to = String(req.query.to || "").trim();
    if (!from || !to) return res.status(400).json({ error: "Missing from or to" });
    if (from === to) return res.status(400).json({ error: "Cannot check status with yourself" });

    res.set("Cache-Control", "no-store");

    const { data: target, error } = await supabase
      .from("users")
      .select("profile_type, friends, followers")
      .eq("username", to)
      .single();

    if (error || !target) return res.status(404).json({ error: "User not found" });

    const profileType = (target.profile_type || "individual").toLowerCase();
    const isOrg = profileType !== "individual";
    const isFriend = Array.isArray(target.friends) && target.friends.includes(from);
    const isFollowing = Array.isArray(target.followers) && target.followers.includes(from);
    // Treat either edge as connected. This keeps the button correct when an
    // account was converted between Individual and Organisation.
    const connected = isOrg ? (isFollowing || isFriend) : (isFriend || isFollowing);

    const status = isOrg
      ? (connected ? "following" : "not_following")
      : (connected ? "friended" : "not_friended");

    const label = {
      following: "Following",
      not_following: "Follow",
      friended: "Friends",
      not_friended: "Add Friend",
    }[status];

    res.json({ profileType, status, label, following: isFollowing, friended: isFriend });
  } catch (err) {
    console.error("/follow-status error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});


// ── POST /follow ────────────────────────────────────────────
// body: { username, currentUsername, action: "follow"|"unfollow" }
app.post("/follow", async (req, res) => {
  try {
    const { username, currentUsername, action } = req.body;
    if (await isUserDisabled(currentUsername || username)) return res.status(403).json({ error: "Account disabled" });

    // ── input checks ──────────────────────────────────────
    if (!username || !currentUsername || !action)
      return res.status(400).json({ error: "Missing required fields" });
    if (username === currentUsername)
      return res.status(400).json({ error: "Cannot follow yourself" });
    let normAction = action === "friend" ? "follow" : action === "unfriend" ? "unfollow" : action;
    if (!["follow", "unfollow"].includes(normAction))
      return res.status(400).json({ error: "Invalid action. Use follow or unfollow" });

    // ── fetch both users ──────────────────────────────────
    const [{ data: target }, { data: actor }] = await Promise.all([
      supabase.from("users").select("username, profile_type, followers, following, friends").eq("username", username).single(),
      supabase.from("users").select("username, profile_type, followers, following, friends").eq("username", currentUsername).single(),
    ]);

    if (!target) return res.status(404).json({ error: `User '${username}' not found` });
    if (!actor) return res.status(404).json({ error: `User '${currentUsername}' not found` });

    // ── make sure target is actually an org/non-individual ─
    const profileType = (target.profile_type || "individual").toLowerCase();
    if (profileType === "individual")
      return res.status(400).json({ error: "Use /friend for individual profiles" });

    // ── build updated arrays ──────────────────────────────
    let targetFollowers = Array.isArray(target.followers) ? [...target.followers] : [];
    let actorFollowing = Array.isArray(actor.following) ? [...actor.following] : [];
    let targetFriends = Array.isArray(target.friends) ? [...target.friends] : [];
    let actorFriends = Array.isArray(actor.friends) ? [...actor.friends] : [];
    const wasFollowing = targetFollowers.includes(currentUsername);

    if (normAction === "follow") {
      // idempotent — only add if not already present
      if (!targetFollowers.includes(currentUsername)) targetFollowers.push(currentUsername);
      if (!actorFollowing.includes(username)) actorFollowing.push(username);
    } else {
      // idempotent — filter is safe even if not present
      targetFollowers = targetFollowers.filter(u => u !== currentUsername);
      actorFollowing = actorFollowing.filter(u => u !== username);
      // Clean up any legacy friend edge left over from a profile-type change.
      targetFriends = targetFriends.filter(u => u !== currentUsername);
      actorFriends = actorFriends.filter(u => u !== username);
    }

    // ── persist both atomically ───────────────────────────
    const [{ error: e1 }, { error: e2 }, { error: e3 }, { error: e4 }] = await Promise.all([
      supabase.from("users").update({ followers: targetFollowers }).eq("username", username),
      supabase.from("users").update({ following: actorFollowing }).eq("username", currentUsername),
      supabase.from("users").update({ friends: targetFriends }).eq("username", username),
      supabase.from("users").update({ friends: actorFriends }).eq("username", currentUsername),
    ]);

    if (e1 || e2 || e3 || e4) {
      console.error("/follow DB error:", e1 || e2 || e3 || e4);
      return res.status(500).json({ error: "Failed to update follow state" });
    }

    // Update memoryDB for both users
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { followers: targetFollowers, friends: targetFriends });
      memoryDb.updateUser(currentUsername, { following: actorFollowing, friends: actorFriends });
    }

    if (normAction === "follow" && !wasFollowing) {
      triggerNotification(username, 'followers', {
        msg: `${currentUsername} started following you`,
        title: 'New follower',
        link: `/@${currentUsername}`,
        sender: currentUsername,
        data: { kind: 'follow', actor: { username: currentUsername } },
        subject: "New Follower on Textmob",
        html: `
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${username},</p>
            <p style="margin:0;font-size:15px;line-height:1.6;color:#0f172a;"><strong>@${currentUsername}</strong> is now following you on Textmob.</p>
          `
      });
    }

    const status = normAction === "follow" ? "following" : "not_following";
    const label = normAction === "follow" ? "Following" : "Follow";

    try { if (normAction === "follow") { tatuEvents.push({ username: currentUsername, event: "follow", metadata: { target: username, type: "org" }, timestamp: new Date().toISOString() }); if (tatuEvents.length > TATU_MAX_EVENTS) tatuEvents.splice(0, tatuEvents.length - Math.floor(TATU_MAX_EVENTS / 2)); } } catch (_) { }
    res.json({ status, label, profileType });
  } catch (err) {
    console.error("/follow error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});


// ── POST /friend ────────────────────────────────────────────
// body: { username, currentUsername, action: "friend"|"unfriend" }
app.post("/friend", async (req, res) => {
  try {
    const { username, currentUsername, action } = req.body;

    // ── input checks ──────────────────────────────────────
    if (!username || !currentUsername || !action)
      return res.status(400).json({ error: "Missing required fields" });
    if (username === currentUsername)
      return res.status(400).json({ error: "Cannot friend yourself" });
    let normAction = action === "follow" ? "friend" : action === "unfollow" ? "unfriend" : action;
    if (!["friend", "unfriend"].includes(normAction))
      return res.status(400).json({ error: "Invalid action. Use friend or unfriend" });

    // ── fetch both users ──────────────────────────────────
    const [{ data: target }, { data: actor }] = await Promise.all([
      supabase.from("users").select("username, profile_type, friends, followers").eq("username", username).single(),
      supabase.from("users").select("username, profile_type, friends, following").eq("username", currentUsername).single(),
    ]);

    if (!target) return res.status(404).json({ error: `User '${username}' not found` });
    if (!actor) return res.status(404).json({ error: `User '${currentUsername}' not found` });

    // ── make sure target is actually an individual ────────
    const profileType = (target.profile_type || "individual").toLowerCase();
    if (profileType !== "individual")
      return res.status(400).json({ error: "Use /follow for organisation profiles" });

    // ── build updated arrays ──────────────────────────────
    let targetFriends = Array.isArray(target.friends) ? [...target.friends] : [];
    let actorFriends = Array.isArray(actor.friends) ? [...actor.friends] : [];
    let targetFollowers = Array.isArray(target.followers) ? [...target.followers] : [];
    let actorFollowing = Array.isArray(actor.following) ? [...actor.following] : [];
    const wasFriend = targetFriends.includes(currentUsername);

    if (normAction === "friend") {
      // idempotent — only add if not already present
      if (!targetFriends.includes(currentUsername)) targetFriends.push(currentUsername);
      if (!actorFriends.includes(username)) actorFriends.push(username);
    } else {
      // idempotent — filter is safe even if not present
      targetFriends = targetFriends.filter(u => u !== currentUsername);
      actorFriends = actorFriends.filter(u => u !== username);
      // Clean up any legacy follow edge left over from a profile-type change.
      targetFollowers = targetFollowers.filter(u => u !== currentUsername);
      actorFollowing = actorFollowing.filter(u => u !== username);
    }

    // ── persist both atomically ───────────────────────────
    const [{ error: e1 }, { error: e2 }, { error: e3 }, { error: e4 }] = await Promise.all([
      supabase.from("users").update({ friends: targetFriends }).eq("username", username),
      supabase.from("users").update({ friends: actorFriends }).eq("username", currentUsername),
      supabase.from("users").update({ followers: targetFollowers }).eq("username", username),
      supabase.from("users").update({ following: actorFollowing }).eq("username", currentUsername),
    ]);

    if (e1 || e2 || e3 || e4) {
      console.error("/friend DB error:", e1 || e2 || e3 || e4);
      return res.status(500).json({ error: "Failed to update friend state" });
    }

    // Update memoryDB for both users
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { friends: targetFriends, followers: targetFollowers });
      memoryDb.updateUser(currentUsername, { friends: actorFriends, following: actorFollowing });
    }

    if (normAction === "friend" && !wasFriend) {
      triggerNotification(username, 'followers', {
        msg: `${currentUsername} added you as a friend`,
        title: 'New friend',
        link: `/@${currentUsername}`,
        sender: currentUsername,
        data: { kind: 'friend', actor: { username: currentUsername } },
        subject: "New Friend on Textmob",
        html: `
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${username},</p>
            <p style="margin:0;font-size:15px;line-height:1.6;color:#0f172a;"><strong>@${currentUsername}</strong> added you as a friend on Textmob.</p>
          `
      });
    }

    const status = normAction === "friend" ? "friended" : "not_friended";
    const label = normAction === "friend" ? "Friends" : "Add Friend";

    res.json({ status, label, profileType });
  } catch (err) {
    console.error("/friend error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── Block / Unblock user ───
app.post("/block", async (req, res) => {
  try {
    const { username, targetUsername, action } = req.body;
    if (!username || !targetUsername || !action)
      return res.status(400).json({ error: "Missing required fields" });
    if (username === targetUsername)
      return res.status(400).json({ error: "Cannot block yourself" });
    if (!["block", "unblock"].includes(action))
      return res.status(400).json({ error: "action must be 'block' or 'unblock'" });

    const { data: user, error: userErr } = await supabase
      .from("users")
      .select("id, blocked_users")
      .eq("username", username)
      .single();
    if (userErr || !user) return res.status(404).json({ error: "User not found" });

    const current = Array.isArray(user.blocked_users) ? [...user.blocked_users] : [];
    let next;
    if (action === "block") {
      next = current.includes(targetUsername) ? current : [...current, targetUsername];
    } else {
      next = current.filter(u => u !== targetUsername);
    }

    const { error: updateErr } = await supabase
      .from("users")
      .update({ blocked_users: next })
      .eq("id", user.id);
    if (updateErr) throw updateErr;

    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { blocked_users: next });
    }

    res.json({ ok: true, blocked_users: next });
  } catch (err) {
    console.error("/block error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── Get blocked list ───
app.get("/blocked-users", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "username required" });
    const { data: user } = await supabase
      .from("users")
      .select("blocked_users")
      .eq("username", username)
      .single();
    const blocked = user?.blocked_users || [];
    if (!blocked.length) return res.json([]);
    const { data: profiles } = await supabase
      .from("users")
      .select("username, fullname, profile_pic")
      .in("username", blocked);
    res.json(profiles || []);
  } catch (err) {
    console.error("/blocked-users error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Signup Endpoint (With Profile Picture)
app.post("/signup", upload.single("profilePic"), async (req, res) => {
  try {
    const {
      fullName,
      username,
      email,
      phone,
      password,
      userType,
      biography,
      profile_type,
      disabled,
      categories,
    } = req.body;

    if (!fullName || !username || typeof password !== 'string' || !password || password.length > 1024) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    if (moderator(username)) return res.status(409).json({error:'Reserved username'});
    // Username format validation for NEW users (existing users keep their handles)
    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
      return res.status(400).json({ error: "Username must be 3-30 characters (lowercase letters, numbers, underscores only)" });
    }

    // A username and an email may match two different rows. A .single()
    // lookup used to treat that case (and database failures) as no match.
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!/^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$/.test(normalizedEmail)) {
      return res.status(400).json({ error: "Enter a valid email address" });
    }
    const { data: matches, error: lookupError } = await supabase
      .from("users")
      .select("id")
      .or(`username.eq.${username},email.eq.${normalizedEmail}`)
      .limit(1);
    if (lookupError || !Array.isArray(matches)) {
      return res.status(503).json({ error: "Could not check account availability. Please try again." });
    }
    if (matches.length) {
      return res.status(400).json({ error: "Username or Email already taken" });
    }

    // Verify phone number before allowing registration
    if (phone && phone.trim()) {
      const phoneCheck = await verifyPhoneWithAPI(phone);
      if (!phoneCheck.valid) {
        return res.status(400).json({ error: phoneCheck.error || 'Invalid phone number' });
      }
    } else {
      return res.status(400).json({ error: "Phone number is required" });
    }

    let profilePicUrl = null;

    if (req.file) {
      const uploadResult = await uploadMedia(req.file.buffer, { folder: "profile-pictures" });
      profilePicUrl = uploadResult.secure_url;
    }

    const { error: insertError } = await supabase
      .from("users")
      .insert([
        {
          fullname: fullName ? fullName.trimEnd() : "Anonymous",
          username: username ? username.split("@").pop().trimEnd() : `user_${Date.now()}`,
          email: normalizedEmail,
          phone: phone ? phone.trimEnd() : "nophone",
          password: passwords.seal(password),
          profile_pic: profilePicUrl || DEFAULT_AVATAR,
          followers: [],
          following: [],
          friends: [],
          notifications: [],
          biography: biography || "Biography not set",
          // Every new account starts as an organisation. The type can still be
          // changed later from Accounts Center without being advertised.
          profile_type: profile_type || "Organisation",
          disabled: false,
          categories: Array.isArray(categories) ? categories.filter(c => POST_CATEGORIES.includes(c)) : [],
          feed_prefs: {
            contentTypeWeights: {},
            mutedCreators: [],
            exploreThreshold: 0.3
          },
          notification_prefs: {
            likes: { inApp: true, email: true },
            comments: { inApp: true, email: true },
            mentions: { inApp: true, email: true },
            followers: { inApp: true, email: true },
            messages: { inApp: true, email: true },
            mobcoins: { inApp: true, email: true },
            discussions: { inApp: true, email: false }
          },
        },
      ]);
    if (insertError) {
      console.error("Error inserting user:", insertError);
      return res.status(500).json({ error: "Failed to create account" });
    }

    await sendNotificationEmail(
      normalizedEmail,
      "Welcome to Textmob!",
      `
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi <strong>${escapeHtml(fullName)}</strong>,</p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Welcome to Textmob — your space to connect, share, and grow with friends and communities around the world.</p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Your email will keep you updated on everything that matters to you on Textmob.</p>
      <p style="margin:0;padding:12px;background-color:#f8fafc;border-radius:8px;font-size:13px;color:#64748b;">If you did not sign up for Textmob, please contact us at <a href="mailto:gidadoismail24@gmail.com" style="color:#2563eb;text-decoration:underline;">gidadoismail24@gmail.com</a>.</p>
      `
    );

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      const cleanUsername = username.split('@').pop().trimEnd();
      const newUser = {
        fullname: fullName ? fullName.trimEnd() : "Anonymous",
        username: cleanUsername,
        email: normalizedEmail,
        phone: phone ? phone.trimEnd() : "nophone",
        password: passwords.seal(password),
        profile_pic: profilePicUrl || DEFAULT_AVATAR,
        followers: [],
        following: [],
        friends: [],
        notifications: [],
        biography: biography || "Biography not set",
        profile_type: profile_type || "Organisation",
        disabled: false,
        categories: Array.isArray(categories) ? categories.filter(c => POST_CATEGORIES.includes(c)) : [],
        feed_prefs: { contentTypeWeights: {}, categoryWeights: {}, mutedCreators: [], exploreThreshold: 0.3 },
        notification_prefs: {
          likes: { inApp: true, email: true },
          comments: { inApp: true, email: true },
          mentions: { inApp: true, email: true },
          followers: { inApp: true, email: true },
          messages: { inApp: true, email: true },
          mobcoins: { inApp: true, email: true },
          discussions: { inApp: true, email: false }
        },
      };
      memoryDb.users.push(newUser);
    }

    await updateMobcoins(username.split('@').pop().trimEnd(), +MOBCOIN_SIGNUP_BONUS, true, `You Just Received ${MOBCOIN_SIGNUP_BONUS} Mobcoins As a new User on Textmob`);
    res.json({ message: "Signup successful! You can now log in." });
  } catch (error) {
    console.error("Signup Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});
// ─── SmartSearchEngine: token-by-token, key-by-key, AI-like search ───
class SmartSearchEngine {
  constructor(maxDocs = 10000) {
    this.maxDocs = Math.max(100, Number(maxDocs) || 10000);
    this.docsById = new Map();  // id -> doc (insertion order = recency, bounded)
    this.tokenIndex = new Map(); // token -> Set<docId>
    this.prefixIndex = new Map(); // 1-4 char prefix -> Set<docId>
  }

  get size() { return this.docsById.size; }

  clear() {
    this.docsById.clear();
    this.tokenIndex.clear();
    this.prefixIndex.clear();
  }

  tokenize(text) {
    return String(text || "").toLowerCase().split(/\W+/).filter(Boolean);
  }

  _unindex(doc) {
    for (const token of doc.tokens || []) {
      const set = this.tokenIndex.get(token);
      if (set) { set.delete(doc.id); if (!set.size) this.tokenIndex.delete(token); }
    }
    for (const prefix of doc.prefixes || []) {
      const set = this.prefixIndex.get(prefix);
      if (set) { set.delete(doc.id); if (!set.size) this.prefixIndex.delete(prefix); }
    }
  }

  _evictOldest() {
    while (this.docsById.size >= this.maxDocs) {
      const oldestId = this.docsById.keys().next().value;
      if (oldestId === undefined) break;
      const oldest = this.docsById.get(oldestId);
      if (oldest) this._unindex(oldest);
      this.docsById.delete(oldestId);
    }
  }

  indexDocument(docId, text, metadata = {}) {
    const newText = String(text || "");
    const existing = this.docsById.get(docId);
    if (existing) {
      // Refresh recency so active users/posts stay in the bounded index.
      this.docsById.delete(docId);
      this.docsById.set(docId, existing);
      if (existing.text === newText) {
        existing.metadata = metadata;
        return;
      }
      this._unindex(existing);
      this.docsById.delete(docId);
    }
    this._evictOldest();
    const doc = { id: docId, text: newText, metadata, tokens: [], prefixes: [] };
    const seenPrefixes = new Set();
    for (const token of new Set(this.tokenize(newText))) {
      doc.tokens.push(token);
      let tokenSet = this.tokenIndex.get(token);
      if (!tokenSet) { tokenSet = new Set(); this.tokenIndex.set(token, tokenSet); }
      tokenSet.add(docId);
      for (let i = 1; i <= Math.min(4, token.length); i++) {
        const prefix = token.slice(0, i);
        if (seenPrefixes.has(prefix)) continue;
        seenPrefixes.add(prefix);
        doc.prefixes.push(prefix);
        let prefixSet = this.prefixIndex.get(prefix);
        if (!prefixSet) { prefixSet = new Set(); this.prefixIndex.set(prefix, prefixSet); }
        prefixSet.add(docId);
      }
    }
    this.docsById.set(docId, doc);
  }

  // Score how well a document's text matches a single query token
  scoreToken(docText, queryToken) {
    const lowered = docText.toLowerCase();
    const words = this.tokenize(lowered);
    let best = 0;

    // Exact full text match
    if (lowered === queryToken) return 100;
    // Exact token match
    if (words.includes(queryToken)) return 90;
    // Starts with (on any word)
    for (const w of words) {
      if (w === queryToken) return 90;
      if (w.startsWith(queryToken)) best = Math.max(best, 60);
      if (w.includes(queryToken)) best = Math.max(best, 35);
    }
    // Contains in full text
    if (lowered.includes(queryToken)) best = Math.max(best, 25);
    // Character-by-character progressive match
    for (let i = 2; i <= queryToken.length; i++) {
      const partial = queryToken.slice(0, i);
      for (const w of words) {
        if (w.startsWith(partial)) {
          best = Math.max(best, 10 + i * 2);
        }
      }
    }
    return best;
  }

  search(query) {
    const queryTokens = this.tokenize(query);
    if (!queryTokens.length) return [];

    // Phase 1: Find candidate doc IDs using prefix/token index
    const firstToken = queryTokens[0];
    let candidates = new Set();

    // Try exact token match first, then prefix
    const exact = this.tokenIndex.get(firstToken);
    if (exact) {
      candidates = new Set(exact);
    } else {
      // Find via prefix index
      for (let len = Math.min(4, firstToken.length); len >= 1; len--) {
        const prefix = firstToken.slice(0, len);
        const set = this.prefixIndex.get(prefix);
        if (set) {
          candidates = new Set(set);
          break;
        }
      }
    }

    // If no candidates found via index, scan all docs
    if (!candidates.size) {
      for (const d of this.docsById.values()) candidates.add(d.id);
    }

    // Phase 2: Score each candidate doc against all query tokens
    const results = [];

    for (const docId of candidates) {
      const doc = this.docsById.get(docId);
      if (!doc) continue;

      let totalScore = 0;
      let matchedTokens = 0;
      const docText = doc.text;

      for (let ti = 0; ti < queryTokens.length; ti++) {
        const token = queryTokens[ti];
        const tokenWeight = 1.0 - (ti * 0.08); // earlier tokens weigh more
        const tokenScore = this.scoreToken(docText, token);
        if (tokenScore > 0) {
          matchedTokens++;
          totalScore += tokenScore * tokenWeight;
        }
      }

      // Bonus if ALL query tokens matched
      if (matchedTokens === queryTokens.length) {
        totalScore *= 1.5;
      }

      if (totalScore > 0) {
        results.push({ doc, score: Math.round(totalScore * 100) / 100 });
      }
    }

    // Phase 3: Sort by score descending
    results.sort((a, b) => b.score - a.score);
    return results;
  }
}

// Search engine instances (bounded so thousands of users/posts can't grow the
// heap forever; DB LIKE queries remain the source-of-truth fallback).
const USER_SEARCH_MAX_DOCS = Number(process.env.USER_SEARCH_MAX_DOCS || 20000);
const POST_SEARCH_MAX_DOCS = Number(process.env.POST_SEARCH_MAX_DOCS || 6000);
const userSearchEngine = new SmartSearchEngine(USER_SEARCH_MAX_DOCS);
const postSearchEngine = new SmartSearchEngine(POST_SEARCH_MAX_DOCS);

// Pre-populate user search engine
async function indexUsers() {
  const { data, error } = await supabase
    .from('users')
    .select('id, fullname, username, biography, profile_pic')
    .limit(USER_SEARCH_MAX_DOCS);

  if (error) {
    console.error("Error fetching users:", error);
    return;
  }

  (data || []).forEach(user => {
    if (!user || !user.username) return;
    const docText = `${user.username} ${user.fullname || ''} ${user.biography || ''}`;
    userSearchEngine.indexDocument(user.username, docText, { id: user.id, username: user.username, fullname: user.fullname, profile_pic: user.profile_pic, biography: user.biography });
  });
}

// Pre-populate post search engine
async function indexPosts() {
  const { data, error } = await supabase2
    .from('Posts')
    .select('id, username, text, created_at, type, hashtags, categories')
    .order('created_at', { ascending: false })
    .limit(POST_SEARCH_MAX_DOCS);

  if (error) {
    console.error("Error fetching posts:", error);
    return;
  }

  (data || []).forEach(post => {
    if (!post) return;
    const docText = `${post.text || ''} ${post.username || ''} ${Array.isArray(post.hashtags) ? post.hashtags.join(' ') : ''} ${Array.isArray(post.categories) ? post.categories.join(' ') : ''}`;
    postSearchEngine.indexDocument(String(post.id), docText, { id: post.id, username: post.username, text: post.text, created_at: post.created_at, type: post.type });
  });
}

// Initialize search engines after boot has settled (they used to run
// immediately at require time and fight TextDB restore for CPU/IO), then
// refresh infrequently. Runs are serialized so overlapping timers can't stack.
let searchReindexRunning = false;
async function reindexSearch() {
  if (searchReindexRunning) return;
  searchReindexRunning = true;
  try { await indexUsers(); } catch (e) { console.error("[SearchEngine] indexUsers error:", e && e.message); }
  try { await indexPosts(); } catch (e) { console.error("[SearchEngine] indexPosts error:", e && e.message); }
  searchReindexRunning = false;
}
const SEARCH_REINDEX_INTERVAL_MS = Number(process.env.SEARCH_REINDEX_INTERVAL_MS || 30 * 60 * 1000);
const searchStartupTimer = setTimeout(() => {
  reindexSearch().then(() => console.log("[SearchEngine] Indexed users and posts"));
}, Number(process.env.SEARCH_INITIAL_INDEX_DELAY_MS || 15000));
if (searchStartupTimer.unref) searchStartupTimer.unref();
const searchReindexTimer = setInterval(() => {
  reindexSearch().then(() => console.log("[SearchEngine] Re-indexed users and posts"));
}, SEARCH_REINDEX_INTERVAL_MS);
if (searchReindexTimer.unref) searchReindexTimer.unref();

// Sanitize a free-text query before it is embedded in PostgREST `.or()` filters
// so commas/parentheses in the query can't break (or inject into) the filter.
function searchIl(value) {
  return String(value || "").replace(/[(),]/g, " ").trim().slice(0, 80);
}

// ─── /search – user-only search (SmartSearchEngine + DB ILIKE) ───
app.get("/search", async (req, res) => {
  try {
    const { query, currentUsername } = req.query;
    if (!query || !currentUsername) {
      return res.status(400).json({ error: "Both `query` and `currentUsername` are required" });
    }

    const { data: you, error: youErr } = await supabase
      .from("users")
      .select("friends, following")
      .eq("username", currentUsername)
      .single();

    if (youErr || !you) {
      return res.status(404).json({ error: "Current user not found" });
    }

    const yourFriends = new Set(you.friends || []);
    const yourFollowing = new Set(you.following || []);
    const q = query.trim().toLowerCase();
    const qSafe = searchIl(q);

    // Fetch users with DB-level ILIKE filter (name + bio)
    const { data: users, error } = await supabase
      .from("users")
      .select("username, fullname, profile_pic, profile_type, friends, followers, verified, biography")
      .or(`username.ilike.%${qSafe}%,fullname.ilike.%${qSafe}%,biography.ilike.%${qSafe}%`)
      .limit(50);

    if (error) {
      return res.status(500).json({ error: "Error fetching users" });
    }

    const userMap = {};
    users.forEach(u => { userMap[u.username] = u; });

    // Score DB results with engine, then add engine-only results
    const rawResults = userSearchEngine.search(query);
    const results = [];
    const seen = new Set();

    (users || []).forEach(u => {
      if (seen.has(u.username)) return;
      seen.add(u.username);
      const engineMatch = rawResults.find(r => r.doc.metadata.username === u.username);
      let score = engineMatch ? engineMatch.score : 50;

      const isOrg = (u.profile_type || "").toLowerCase() === "organisation";
      if (!isOrg && yourFriends.has(u.username)) score *= 2;
      if (isOrg && yourFollowing.has(u.username)) score *= 1.5;
      if (u.verified) score *= 1.3;
      if (u.username.toLowerCase() === q || u.fullname?.toLowerCase() === q) score *= 3;

      results.push({
        type: "user",
        username: u.username,
        fullname: u.fullname,
        profile_pic: u.profile_pic,
        biography: u.biography || null,
        profile_type: isOrg ? "organisation" : "individual",
        relation: isOrg
          ? (yourFollowing.has(u.username) ? "following" : "not_following")
          : (yourFriends.has(u.username) ? "friended" : "not_friended"),
        score: Math.round(score)
      });
    });

    // Engine-only results for stale index coverage
    rawResults.forEach(r => {
      const username = r.doc.metadata.username;
      if (!username || seen.has(username)) return;
      seen.add(username);
      const u = userMap[username];
      if (!u) return;

      const isOrg = (u.profile_type || "").toLowerCase() === "organisation";
      let score = r.score;
      if (!isOrg && yourFriends.has(username)) score *= 2;
      if (isOrg && yourFollowing.has(username)) score *= 1.5;
      if (u.verified) score *= 1.3;

      results.push({
        type: "user",
        username: u.username,
        fullname: u.fullname,
        profile_pic: u.profile_pic,
        biography: u.biography || null,
        profile_type: isOrg ? "organisation" : "individual",
        relation: isOrg
          ? (yourFollowing.has(u.username) ? "following" : "not_following")
          : (yourFriends.has(u.username) ? "friended" : "not_friended"),
        score: Math.round(score)
      });
    });

    results.sort((a, b) => b.score - a.score);
    res.json(results);
  } catch (err) {
    console.error("Search Error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── /general/search – combined user + post search (SmartSearchEngine, no limits) ───
app.get("/general/search", async (req, res) => {
  try {
    const { query, currentUsername, limit: reqLimit, offset: reqOffset } = req.query;
    if (!query || !currentUsername) {
      return res.status(400).json({ error: "Both `query` and `currentUsername` are required" });
    }

    const limit = Math.min(parseInt(reqLimit, 10) || 20, 50);
    const offset = parseInt(reqOffset, 10) || 0;

    const { data: you, error: youErr } = await supabase
      .from("users")
      .select("friends, following")
      .eq("username", currentUsername)
      .single();

    if (youErr || !you) {
      return res.status(404).json({ error: "Current user not found" });
    }

    const yourFriends = new Set(you.friends || []);
    const yourFollowing = new Set(you.following || []);
    const q = query.trim().toLowerCase();
    const qSafe = searchIl(q);
    const now = Date.now();

    const postsTokens = qSafe.split(/\s+/).filter(Boolean);
    let postsPromise;
    if (postsTokens.length > 1) {
      const orConds = postsTokens.map(t => `text.ilike.%${t}%`).join(',');
      postsPromise = supabase2
        .from("Posts")
        .select("id, username, text, media, likes, comments, created_at, type")
        .or(orConds)
        .limit(limit + offset);
    } else {
      postsPromise = supabase2
        .from("Posts")
        .select("id, username, text, media, likes, comments, created_at, type")
        .ilike("text", `%${qSafe}%`)
        .limit(limit + offset);
    }

    // Discussions — matched on title, description, host or category
    const discussionsPromise = supabase2
      .from("live_rooms")
      .select("id, title, description, host_username, category, status, room_mode, participant_count, created_at, ended_at")
      .or(`title.ilike.%${qSafe}%,description.ilike.%${qSafe}%,host_username.ilike.%${qSafe}%,category.ilike.%${qSafe}%`)
      .order("created_at", { ascending: false })
      .limit(limit + offset);

    const [{ data: users }, { data: posts }, { data: discussions }] = await Promise.all([
      supabase
        .from("users")
        .select("username, fullname, profile_pic, profile_type, verified, biography")
        .or(`username.ilike.%${qSafe}%,fullname.ilike.%${qSafe}%,biography.ilike.%${qSafe}%`)
        .limit(limit + offset),
      postsPromise,
      discussionsPromise
    ]);

    const userMap = {};
    (users || []).forEach(u => { userMap[u.username] = u; });

    const postMap = {};
    (posts || []).forEach(p => { postMap[String(p.id)] = p; });

    const finalResults = [];
    const seen = new Set();

    // Score users: DB results first, then fall back to SmartSearchEngine for stale index
    const userEngineResults = userSearchEngine.search(query);
    const engineUserUsernames = new Set();
    userEngineResults.forEach(r => {
      const uname = r.doc.metadata.username;
      if (uname) engineUserUsernames.add(uname);
    });

    // Prioritize DB-matched users, scored by engine if available
    (users || []).forEach(u => {
      if (seen.has(u.username)) return;
      seen.add(u.username);

      const engineMatch = userEngineResults.find(r => r.doc.metadata.username === u.username);
      let score = engineMatch ? engineMatch.score : 50;

      const isOrg = (u.profile_type || "").toLowerCase() === "organisation";
      if (!isOrg && yourFriends.has(u.username)) score *= 2;
      if (isOrg && yourFollowing.has(u.username)) score *= 1.5;
      if (u.verified) score *= 1.3;

      // Exact match boost
      if (u.username.toLowerCase() === q || u.fullname?.toLowerCase() === q) score *= 3;

      finalResults.push({
        type: "user",
        username: u.username,
        fullname: u.fullname,
        profile_pic: u.profile_pic,
        biography: u.biography || null,
        profile_type: isOrg ? "organisation" : "individual",
        relation: isOrg
          ? (yourFollowing.has(u.username) ? "following" : "not_following")
          : (yourFriends.has(u.username) ? "friended" : "not_friended"),
        score: Math.round(score)
      });
    });

    // Add engine-only users not matched by DB (stale index coverage)
    userEngineResults.forEach(r => {
      const uname = r.doc.metadata.username;
      if (!uname || seen.has(uname)) return;
      const u = userMap[uname];
      if (!u) return;
      seen.add(uname);

      const isOrg = (u.profile_type || "").toLowerCase() === "organisation";
      let score = r.score;
      if (!isOrg && yourFriends.has(uname)) score *= 2;
      if (isOrg && yourFollowing.has(uname)) score *= 1.5;
      if (u.verified) score *= 1.3;

      finalResults.push({
        type: "user",
        username: u.username,
        fullname: u.fullname,
        profile_pic: u.profile_pic,
        biography: u.biography || null,
        profile_type: isOrg ? "organisation" : "individual",
        relation: isOrg
          ? (yourFollowing.has(u.username) ? "following" : "not_following")
          : (yourFriends.has(u.username) ? "friended" : "not_friended"),
        score: Math.round(score)
      });
    });

    // Score posts
    const postEngineResults = postSearchEngine.search(query);
    (posts || []).forEach(p => {
      if (seen.has(`post:${p.id}`)) return;
      seen.add(`post:${p.id}`);

      const engineMatch = postEngineResults.find(r => r.doc.id === String(p.id));
      let score = engineMatch ? engineMatch.score : 50;

      // Engagement boost
      const likes = (p.likes || []).length;
      const comments = (p.comments || []).length;
      const engagement = likes + comments * 3;
      score *= (1 + Math.log(1 + engagement) * 0.05);

      // Recency boost
      if (p.created_at) {
        const ageDays = (now - new Date(p.created_at).getTime()) / 86400000;
        if (ageDays < 2) score *= 1.3;
        else if (ageDays < 7) score *= 1.1;
      }

      finalResults.push({
        type: "post",
        id: p.id,
        username: p.username,
        text: p.text,
        media: p.media || [],
        likes: Array.isArray(p.likes) ? p.likes : [],
        comments: Array.isArray(p.comments) ? p.comments : [],
        created_at: p.created_at,
        post_type: p.type,
        score: Math.round(score)
      });
    });

    // Score discussions
    (discussions || []).forEach(d => {
      if (seen.has(`room:${d.id}`)) return;
      seen.add(`room:${d.id}`);

      let score = 50;
      const title = (d.title || "").toLowerCase();
      const host = (d.host_username || "").toLowerCase();
      const category = (d.category || "").toLowerCase();

      if (title === q) score *= 3;
      else if (title.includes(q)) score *= 1.6;
      if (host.includes(q)) score *= 1.4;
      if (category && category.includes(q)) score *= 1.2;

      if (d.status === "live") score *= 1.3;

      // Participation boost
      score *= (1 + Math.log(1 + (d.participant_count || 0)) * 0.05);

      // Recency boost
      if (d.created_at) {
        const ageDays = (now - new Date(d.created_at).getTime()) / 86400000;
        if (ageDays < 2) score *= 1.3;
        else if (ageDays < 7) score *= 1.1;
      }

      finalResults.push({
        type: "discussion",
        id: d.id,
        title: d.title,
        description: d.description,
        host_username: d.host_username,
        category: d.category,
        status: d.status,
        room_mode: d.room_mode,
        participant_count: d.participant_count || 0,
        created_at: d.created_at,
        ended_at: d.ended_at,
        score: Math.round(score)
      });
    });

    finalResults.sort((a, b) => b.score - a.score);
    const paginated = finalResults.slice(offset, offset + limit);
    res.json(paginated);
  } catch (err) {
    console.error("General Search Error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Supabase Helper Functions
async function getUserCount() {
  const { count, error } = await supabase
    .from('users')
    .select('*', { count: 'exact', head: true });
  if (error) throw error;
  return count;
}

async function getPostCount() {
  const { count, error } = await supabase2
    .from('Posts')
    .select('*', { count: 'exact', head: true });
  if (error) throw error;
  return count;
}

async function getGroupCount() {
  const { count, error } = await supabase2
    .from('groups')
    .select('*', { count: 'exact', head: true });
  if (error) throw error;
  return count;
}

// Cloudinary Helper Function
async function getCloudinaryUsage() {
  return new Promise((resolve, reject) => {
    cloudinary.api.usage((error, result) => {
      if (error) {
        reject(error);
      } else {
        const storageGB = (result.storage.usage / 1024 / 1024 / 1024).toFixed(2); // Bytes to GB
        const assets = result.objects.usage;
        resolve({ storage: storageGB, assets });
      }
    });
  });
}
// --- NEW: Lightweight Profile Pic Endpoint ---
// This fetches ONLY the image string, saving massive bandwidth
app.get("/profile-pic/:username", async (req, res) => {
  try {
    const { username } = req.params;

    const { data, error } = await supabase
      .from("users")
      .select("profile_pic, verified")
      .eq("username", username)
      .single();

    if (error || !data) {
      return res.json({ profile_pic: null });
    }

    res.json({ profile_pic: data.profile_pic, verified: data.verified === true || String(data.verified).toLowerCase() === "true" });
  } catch (error) {
    console.error("Profile Pic Error:", error);
    res.status(500).json({ error: "Server Error" });
  }
});

// --- NEW: Batch profile lookup (connections lists, followers/following) ---
// Returns public profile cards for up to 100 usernames in one request so the
// profile and connections pages don't fire one request per person.
app.get("/get-profiles", async (req, res) => {
  try {
    const raw = String(req.query.usernames || req.query.username || "").trim();
    if (!raw) return res.json([]);
    const usernames = [...new Set(
      raw.split(",").map(u => u.trim()).filter(Boolean)
    )].slice(0, 100);
    if (!usernames.length) return res.json([]);

    const { data, error } = await supabase
      .from("users")
      .select("username, fullname, profile_pic, biography, profile_type, verified")
      .in("username", usernames);

    if (error) throw error;

    res.set("Cache-Control", "private, max-age=30");
    res.json((data || []).map(u => ({
      ...u,
      verified: u.verified === true || String(u.verified).toLowerCase() === "true",
    })));
  } catch (err) {
    console.error("/get-profiles error:", err);
    res.status(500).json({ error: "Failed to load profiles" });
  }
});

// --- Owner-only post viewers ------------------------------------------------
// View events are private. Only the post owner can list who viewed a post, and
// each viewer is returned as a public profile card so the UI can link through.
app.get("/post-viewers", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    const postId = String(req.query.postId || req.query.id || "").trim();
    const username = req.authUser;
    if (!postId || !username) return res.status(400).json({ error: "postId and username are required" });

    const { data: post, error } = await supabase2
      .from("Posts")
      .select("id, username, views")
      .eq("id", postId)
      .maybeSingle();
    if (error) throw error;
    if (!post) return res.status(404).json({ error: "Post not found" });
    if (String(post.username) !== String(username)) return res.status(403).json({ error: "Only the post owner can see viewers" });

    const rawViews = Array.isArray(post.views) ? post.views : [];
    const seen = new Set();
    const ordered = [];
    for (let i = rawViews.length - 1; i >= 0; i--) {
      const entry = rawViews[i];
      const name = typeof entry === "string" ? entry : (entry && entry.username);
      if (!name || seen.has(String(name).toLowerCase())) continue;
      seen.add(String(name).toLowerCase());
      ordered.push({ username: String(name), time: (entry && entry.time) || null });
      if (ordered.length >= 300) break;
    }

    const names = ordered.map(v => v.username);
    let profiles = [];
    if (names.length) {
      const { data: rows } = await supabase
        .from("users")
        .select("username, fullname, profile_pic, biography, verified")
        .in("username", names);
      const byName = new Map((rows || []).map(u => [String(u.username).toLowerCase(), u]));
      profiles = ordered.map(v => {
        const u = byName.get(v.username.toLowerCase());
        return {
          username: v.username,
          fullname: (u && u.fullname) || v.username,
          profile_pic: (u && u.profile_pic) || "",
          biography: (u && u.biography) || "",
          verified: !!(u && (u.verified === true || String(u.verified).toLowerCase() === "true")),
          viewed_at: v.time,
        };
      });
    }

    res.json({ postId, count: profiles.length, viewers: profiles });
  } catch (err) {
    console.error("/post-viewers error:", err);
    res.status(500).json({ error: "Failed to load viewers" });
  }
});

// --- Pin / unpin one post on a profile --------------------------------------
app.post("/pin-post", express.json(), async (req, res) => {
  try {
    const username = String((req.body && req.body.username) || "").trim();
    const postId = req.body && req.body.postId ? String(req.body.postId) : null;
    if (!username) return res.status(400).json({ error: "Username is required" });

    if (postId) {
      const { data: post, error } = await supabase2
        .from("Posts")
        .select("id, username")
        .eq("id", postId)
        .maybeSingle();
      if (error) throw error;
      if (!post) return res.status(404).json({ error: "Post not found" });
      if (String(post.username) !== username) return res.status(403).json({ error: "You can only pin your own posts" });
    }

    const { error: updateError } = await supabase
      .from("users")
      .update({ pinned_post_id: postId })
      .eq("username", username);
    if (updateError) throw updateError;
    if (memoryDb && memoryDb.isReady) memoryDb.updateUser(username, { pinned_post_id: postId });

    res.json({ ok: true, pinned_post_id: postId });
  } catch (err) {
    console.error("/pin-post error:", err);
    res.status(500).json({ error: "Failed to update pinned post" });
  }
});

// --- Lightweight content reports -------------------------------------------
// ─── Louda AI report relay ────────────────────────────────────────────────────
// Reports (bugs, posts, accounts) are delivered as a Louda DM from the Louda AI
// account to the platform owner. Sending happens over the same socket the Louda
// clients use, with a direct Supabase append as a fallback.
const LOUDA_AI_USERNAME = 'louda_ai';
const LOUDA_AI_ID = '11111111-1111-1111-1111-111111111111';
const LOUDA_BACKEND_URL = process.env.LOUDA_BACKEND_URL || 'https://louda-back-end.onrender.com';
let loudaReportSocketModule;
app.use('/api/calls', require('./server/loudaCalls')({
  textmob: supabase,
  louda: loudaSupabase,
  saveCallLog: require('./server/loudaCallLog')({ louda: loudaSupabase, origin: LOUDA_BACKEND_URL }),
}));


async function loudaChatWithOwner(toUserId) {
  const res = await fetch(`${LOUDA_BACKEND_URL}/api/chats/${LOUDA_AI_ID}/${toUserId}`);
  if (!res.ok) throw new Error(`Louda chat lookup failed (${res.status})`);
  const chat = await res.json();
  if (!chat || !chat.id) throw new Error('Louda chat id missing');
  return chat.id;
}

async function appendLoudaAiMessage(chatId, text) {
  const { data: chat, error } = await loudaSupabase
    .from('chats')
    .select('messages')
    .eq('id', chatId)
    .maybeSingle();
  if (error) throw error;
  const now = new Date().toISOString();
  const messages = Array.isArray(chat?.messages) ? chat.messages : [];
  messages.push({
    id: crypto.randomUUID(),
    from: LOUDA_AI_ID,
    text,
    status: 'sent',
    timestamp: now,
    senderName: 'Louda AI',
    translations: {},
    translations_reasoning: {},
  });
  const { error: upErr } = await loudaSupabase
    .from('chats')
    .update({ messages, last_message: text, last_message_at: now })
    .eq('id', chatId);
  if (upErr) throw upErr;
}

async function sendLoudaAiMessage(toUsername, text) {
  const cleanTo = String(toUsername || '').trim().replace(/^@/, '');
  if (!cleanTo || !text) return false;
  const { data: target } = await loudaSupabase
    .from('users')
    .select('id, username')
    .ilike('username', cleanTo)
    .maybeSingle();
  if (!target?.id) {
    console.warn('[report] Louda recipient not found:', cleanTo);
    return false;
  }
  const chatId = await loudaChatWithOwner(target.id);

  try {
    if (loudaReportSocketModule === undefined) {
      try {
        loudaReportSocketModule = require(require('path').join(__dirname, 'client', 'node_modules', 'socket.io-client'));
      } catch (_) {
        try { loudaReportSocketModule = require('socket.io-client'); } catch (_) { loudaReportSocketModule = null; }
      }
    }
    const io = loudaReportSocketModule && loudaReportSocketModule.io;
    if (!io) throw new Error('socket.io-client unavailable');

    await new Promise((resolve, reject) => {
      const socket = io(LOUDA_BACKEND_URL, { query: { userId: LOUDA_AI_ID }, transports: ['websocket'], reconnection: false });
      const done = (fn, value) => { try { socket.disconnect(); } catch (_) {} fn(value); };
      const timer = setTimeout(() => done(reject, new Error('Louda socket timeout')), 10000);
      socket.on('connect', () => {
        socket.emit('send-message', {
          chatId,
          toUserId: target.id,
          message: { text },
        });
        setTimeout(() => { clearTimeout(timer); done(resolve); }, 1200);
      });
      socket.on('connect_error', (err) => { clearTimeout(timer); done(reject, err); });
    });
    return true;
  } catch (err) {
    console.warn('[report] Louda socket send failed, appending directly:', err && err.message);
    await appendLoudaAiMessage(chatId, text);
    return true;
  }
}

app.post("/report-content", express.json(), async (req, res) => {
  try {
    const body = req.body || {};
    const reporter = String(body.reporter || body.username || "").trim();
    const target = String(body.target || body.targetUsername || body.postId || "").trim();
    const reason = String(body.reason || "other").slice(0, 200);
    const contentType = String(body.type || "profile").slice(0, 40);
    if (!reporter || !target) return res.status(400).json({ error: "reporter and target are required" });
    await supabase.from("reports").insert([{
      reporter,
      target,
      reason,
      content_type: contentType,
      details: String(body.details || "").slice(0, 1000),
      created_at: new Date().toISOString(),
      status: "open",
    }]);

    const details = String(body.details || "").slice(0, 1000);
    const label = contentType === 'bug' ? 'Bug report' : contentType === 'post' ? 'Post report' : contentType === 'profile' ? 'Account report' : `${contentType} report`;
    const message = [
      `🚩 ${label}`,
      `From: @${reporter.replace(/^@/, '')}`,
      `Target: ${target}`,
      `Reason: ${reason}`,
      details ? `Details: ${details}` : '',
    ].filter(Boolean).join('\n');
    sendLoudaAiMessage('ismailg', message).catch((e) => console.error('[report] Louda relay error:', e && e.message));
    sendLoudaAiMessage('IBG', message).catch((e) => console.error('[report] Louda relay error:', e && e.message));
    sendLoudaAiMessage('textmobofficial', message).catch((e) => console.error('[report] Louda relay error:', e && e.message));

    res.json({ ok: true });
  } catch (err) {
    console.error("/report-content error:", err);
    res.status(500).json({ error: "Failed to submit report" });
  }
});

// --- Early testers program (web frontend only) ------------------------------
// Collects a tester's email, relays it to @ismailg's Louda account via Louda AI,
// and credits 100 Mobcoins once per valid email / account.
app.post("/api/early-testers", async (req, res) => {
  try {
    const body = req.body || {};
    const email = String(body.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ error: "Enter a valid email address" });
    }
    const sender = String(body.username || "").trim().replace(/^@/, "").slice(0, 80);

    const [byEmail, byUser] = await Promise.all([
      supabase.from("early_tester_signups").select("id").eq("email", email).maybeSingle(),
      sender
        ? supabase.from("early_tester_signups").select("id").eq("username", sender).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (byEmail.data || byUser.data) {
      return res.json({ ok: true, duplicate: true, awarded: false, alreadySignedUp: true });
    }

    // Credit the signed-in account, or the Textmob account registered with this email.
    let targetUsername = "";
    if (sender) {
      const { data: senderRow } = await supabase.from("users").select("username").eq("username", sender).maybeSingle();
      if (senderRow?.username) targetUsername = senderRow.username;
    }
    if (!targetUsername) {
      const { data: emailRow } = await supabase.from("users").select("username").ilike("email", email).maybeSingle();
      if (emailRow?.username) targetUsername = emailRow.username;
    }

    const { error: insertErr } = await supabase.from("early_tester_signups").insert([{
      id: crypto.randomUUID(),
      email,
      username: targetUsername || null,
      source_username: sender || null,
      awarded: !!targetUsername,
      amount: targetUsername ? MOBCOIN_EARLY_TESTER_BONUS : 0,
      created_at: new Date().toISOString(),
    }]);
    if (insertErr) {
      console.error("/api/early-testers insert error:", insertErr);
      return res.status(500).json({ error: "Could not save your signup. Try again." });
    }

    let balance = null;
    if (targetUsername) {
      try {
        balance = await updateMobcoins(
          targetUsername,
          MOBCOIN_EARLY_TESTER_BONUS,
          true,
          "Early tester program signup",
          "/wallet",
          `You earned ${MOBCOIN_EARLY_TESTER_BONUS} Mobcoins for joining the early testers program!`
        );
      } catch (err) {
        console.error("/api/early-testers Mobcoin award error:", err && err.message);
      }
    }

    const relay = [
      "📧 Early tester signup",
      `Email: ${email}`,
      `Textmob account: ${targetUsername ? "@" + targetUsername : "not linked"}`,
      sender ? `Submitted by: @${sender}` : "",
    ].filter(Boolean).join("\n");
    sendLoudaAiMessage("ismailg", relay)
      .catch((e) => console.error("/api/early-testers Louda relay error:", e && e.message));

    return res.json({
      ok: true,
      awarded: !!targetUsername,
      amount: targetUsername ? MOBCOIN_EARLY_TESTER_BONUS : 0,
      balance,
    });
  } catch (err) {
    console.error("/api/early-testers error:", err);
    res.status(500).json({ error: "Could not submit your email. Try again." });
  }
});

// --- EXISTING: Optimized Profile Fetch ---
app.get("/profile/:username", async (req, res) => {
  try {
    const { username } = req.params;
    const [userRes, countRes] = await Promise.all([
      supabase
        .from("users")
        // `notifications` is the full, ever-growing history on the user row and
        // no client reads it from here (the Activity screen uses
        // /get-notifications). Dropping it takes this response from potentially
        // hundreds of KB down to a few hundred bytes.
        .select("fullname, username, created_at, following, followers, friends, email, phone, userType, profile_pic, biography, profile_type, notification_prefs, feed_prefs, verified, cover_photo, website, location, contact_email, contact_phone, interests, org_description, pinned_post_id, private_account, show_activity_status, allow_message_requests, email_notifications, push_notifications")
        .eq("username", username)
        .single(),
      supabase2
        .from("Posts")
        .select("id", { count: "exact", head: true })
        .eq("username", username),
    ]);

    const { data: user, error } = userRes;

    if (error || !user) {
      return res.json({
        profile_pic: DEFAULT_AVATAR,
        notifications: [],
        post_count: 0,
        total_likes: 0,
        error: "User not found"
      });
    }

    // Calculate total likes across all posts for this user (for profile page)
    let total_likes = 0;
    try {
      if (memoryDb && memoryDb.isReady) {
        const userPosts = memoryDb.posts.filter(p => p.username === username);
        for (const p of userPosts) {
          if (Array.isArray(p.likes)) total_likes += p.likes.length;
        }
      } else {
        // Fallback: fetch likes arrays with pagination
        let from = 0;
        const pageSize = 1000;
        while (true) {
          const { data: postsSlice, error: sliceErr } = await supabase2
            .from("Posts")
            .select("likes")
            .eq("username", username)
            .range(from, from + pageSize - 1);
          if (sliceErr) break;
          if (!postsSlice || postsSlice.length === 0) break;
          for (const p of postsSlice) {
            if (Array.isArray(p.likes)) total_likes += p.likes.length;
          }
          if (postsSlice.length < pageSize) break;
          from += pageSize;
        }
      }
    } catch (e) {
      console.error("[profile total_likes] error:", e?.message);
    }

    const viewer = req.authUser || "";
    const isOrgProfile = String(user.profile_type || "Organisation").toLowerCase() === "organisation";

    let interests = user.interests;
    if (typeof interests === "string") {
      try { interests = JSON.parse(interests); } catch (_) { interests = interests.split(",").map(s => s.trim()).filter(Boolean); }
    }
    if (!Array.isArray(interests)) interests = [];

    let pinned_post = null;
    if (user.pinned_post_id) {
      try {
        const { data: pinned } = await supabase2.from("Posts").select("*").eq("id", user.pinned_post_id).maybeSingle();
        if (pinned && String(pinned.username) === String(user.username)) pinned_post = attachLinkPreview(pinned);
      } catch (_) { }
    }

    let mutual_profiles = [];
    let mutual_count = 0;
    if (viewer && viewer.toLowerCase() !== String(user.username).toLowerCase()) {
      try {
        const { data: viewerRow } = await supabase
          .from("users")
          .select("profile_type, followers, friends")
          .eq("username", viewer)
          .maybeSingle();
        if (viewerRow) {
          const viewerOrg = String(viewerRow.profile_type || "Organisation").toLowerCase() === "organisation";
          const targetSet = new Set((isOrgProfile ? user.followers : user.friends) || []);
          if (!isOrgProfile) for (const n of (user.followers || [])) targetSet.add(n);
          const viewerSet = new Set((viewerOrg ? viewerRow.followers : viewerRow.friends) || []);
          if (!viewerOrg) for (const n of (viewerRow.followers || [])) viewerSet.add(n);
          const names = [...targetSet].filter(n => n && viewerSet.has(n) && String(n).toLowerCase() !== viewer.toLowerCase()).slice(0, 30);
          mutual_count = names.length;
          if (names.length) {
            const { data: rows } = await supabase
              .from("users")
              .select("username, fullname, profile_pic, verified")
              .in("username", names);
            const byName = new Map((rows || []).map(u => [u.username, u]));
            mutual_profiles = names.map(n => byName.get(n) || { username: n }).slice(0, 12);
          }
        }
      } catch (_) { }
    }

    res.json({
      ...user,
      ...(req.authUser === username ? {} : { email:undefined,phone:undefined,notification_prefs:undefined,feed_prefs:undefined,email_notifications:undefined,push_notifications:undefined }),
      verified: user.verified === true || String(user.verified).toLowerCase() === "true",
      post_count: countRes.count || 0,
      total_likes,
      website: user.website || "",
      location: user.location || "",
      contact_email: user.contact_email || "",
      contact_phone: user.contact_phone || "",
      interests,
      org_description: user.org_description || "",
      pinned_post_id: user.pinned_post_id || null,
      pinned_post: redactPostViews(pinned_post,req.authUser),
      mutual_profiles,
      mutual_count,
    });
  } catch (error) {
    res.status(500).json({ error: "Internal server error" });
  }
});
// --- EXISTING: Unread Count ---
app.get("/ms-unread", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Missing username" });

    const { count, error } = await supabase
      .from("Messages")
      .select("*", { count: "exact", head: true })
      .eq("receiver", username)
      .eq("read", false);

    if (error) throw error;
    res.json({ unreadCount: count || 0 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server Error" });
  }
});
// Profile Update (delete old, upload new)
app.post(
  "/profile/:username/update",
  upload.single("profilePicture"), sessions.actor,
  async (req, res) => {
    try {
      const { username } = req.params;
      const body = req.body || {};
      const { fullName, fullname, phone, email, biography, password } = body;
      const website = body.website;
      const location = body.location;
      const contactEmail = body.contactEmail !== undefined ? body.contactEmail : body.contact_email;
      const contactPhone = body.contactPhone !== undefined ? body.contactPhone : body.contact_phone;
      const orgDescription = body.orgDescription !== undefined ? body.orgDescription : body.org_description;
      const rawInterests = body.interests;
      const boolPrefs = {
        private_account: body.private_account ?? body.privateAccount,
        show_activity_status: body.show_activity_status ?? body.showActivityStatus,
        allow_message_requests: body.allow_message_requests ?? body.allowMessageRequests,
        email_notifications: body.email_notifications ?? body.emailNotifications,
        push_notifications: body.push_notifications ?? body.pushNotifications,
      };

      const { data: user, error: userError } = await supabase
        .from("users")
        .select("id, profile_pic, profile_pic_public_id, fullname, phone, email, biography, website, location, contact_email, contact_phone, interests, org_description")
        .eq("username", username)
        .single();

      if (userError || !user) {
        return res.status(404).json({ error: "User not found" });
      }

      let newProfilePicUrl = user.profile_pic;
      let newProfilePicPublicId = user.profile_pic_public_id;

      if (req.file) {
        // delete old if exists
        if (user.profile_pic_public_id) {
          await destroyMedia(user.profile_pic_public_id);
        }
        // upload new
        const uploadResult = await uploadMedia(req.file.buffer, { folder: "profile-pictures" });
        newProfilePicUrl = uploadResult.secure_url;
        newProfilePicPublicId = uploadResult.public_id;
      }

      const updatedFields = {
        profile_pic: newProfilePicUrl,
        profile_pic_public_id: newProfilePicPublicId
      };
      const has = (v) => v !== undefined && v !== null;
      if (has(fullName) || has(fullname)) updatedFields.fullname = String(has(fullName) ? fullName : fullname).slice(0, 80);
      if (has(phone)) updatedFields.phone = String(phone).slice(0, 40);
      if (has(email)) updatedFields.email = String(email).slice(0, 160);
      if (has(biography)) updatedFields.biography = String(biography).slice(0, 2000);
      if (has(website)) updatedFields.website = String(website).trim().slice(0, 300);
      if (has(location)) updatedFields.location = String(location).trim().slice(0, 120);
      if (has(contactEmail)) updatedFields.contact_email = String(contactEmail).trim().slice(0, 160);
      if (has(contactPhone)) updatedFields.contact_phone = String(contactPhone).trim().slice(0, 60);
      if (has(orgDescription)) updatedFields.org_description = String(orgDescription).slice(0, 3000);
      if (has(rawInterests)) {
        let interests = rawInterests;
        if (typeof interests === "string") {
          try { interests = JSON.parse(interests); } catch (_) { interests = interests.split(","); }
        }
        updatedFields.interests = (Array.isArray(interests) ? interests : [])
          .map(i => String(i).trim()).filter(Boolean).slice(0, 30);
      }

      for (const [key, value] of Object.entries(boolPrefs)) {
        if (value === undefined || value === null || value === "") continue;
        updatedFields[key] = value === true || value === "true" || value === 1 || value === "1";
      }

      if (password) return res.status(400).json({ error: 'Use Change password to verify your current password.' });

      const { error: updateError } = await supabase
        .from("users")
        .update(updatedFields)
        .eq("username", username);

      if (updateError) throw updateError;

      // Update memoryDB
      if (memoryDb && memoryDb.isReady) {
        memoryDb.updateUser(username, updatedFields);
      }

      res.json({ message: "Profile updated successfully", updatedFields });

    } catch (error) {
      console.error("Profile Update Error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// --- Change username (remaps stored identity references across Textmob) ----
app.post("/profile/:username/change-username", express.json(), async (req, res) => {
  const oldUsername = String(req.params.username || "").trim();
  const newUsername = String((req.body && (req.body.newUsername || req.body.username)) || "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();

  if (moderator(newUsername) && !moderator(oldUsername)) return res.status(409).json({error:'Reserved username'});
  if (!oldUsername) return res.status(400).json({ error: "Current username is required." });
  if (!/^[a-z0-9_]{3,30}$/.test(newUsername)) {
    return res.status(400).json({ error: "Username must be 3-30 lowercase letters, numbers or underscores." });
  }
  if (newUsername === oldUsername.toLowerCase()) {
    return res.json({ ok: true, username: oldUsername, unchanged: true });
  }

  const applied = [];
  try {
    const { data: existing, error: findErr } = await supabase
      .from("users")
      .select("id")
      .eq("username", oldUsername)
      .maybeSingle();
    if (findErr) throw findErr;
    if (!existing) return res.status(404).json({ error: "User not found" });

    // Treat handles as case-insensitive to match signup and routing rules.
    const clashPattern = newUsername.replace(/[\\%_]/g, function (character) {
      return "\\" + character;
    });
    const { data: clash, error: clashErr } = await supabase
      .from("users")
      .select("id")
      .ilike("username", clashPattern)
      .maybeSingle();
    if (clashErr) throw clashErr;
    if (clash && String(clash.id) !== String(existing.id)) {
      return res.status(409).json({ error: "That username is already taken." });
    }

    const updated = {};
    try {
      updated.users = await renameUsernameReferencesInTable(
        supabase, "users", oldUsername, newUsername, applied, existing.id
      );
      updated.posts = await renameUsernameReferencesInTable(
        supabase2, "Posts", oldUsername, newUsername, applied
      );
      updated.messages = await renameUsernameReferencesInTable(
        supabase, "Messages", oldUsername, newUsername, applied
      );
      updated.groups = await renameUsernameReferencesInTable(
        supabase2, "groups", oldUsername, newUsername, applied
      );
      updated.rooms = await renameUsernameReferencesInTable(
        supabase2, "live_rooms", oldUsername, newUsername, applied
      );
      updated.roomMessages = await renameUsernameReferencesInTable(
        supabase2, "live_room_messages", oldUsername, newUsername, applied
      );
      updated.sparks = await renameUsernameReferencesInTable(
        supabase, "Sparks", oldUsername, newUsername, applied
      );
      updated.rewardEvents = await renameUsernameReferencesInTable(
        supabase, "mobcoin_reward_events", oldUsername, newUsername, applied
      );
      updated.negativeSignals = await renameUsernameReferencesInTable(
        supabase, "negative_signals", oldUsername, newUsername, applied
      );
      updated.activity = await renameUsernameReferencesInTable(
        supabase, "user_activity", oldUsername, newUsername, applied
      );
      updated.pollVotes = await renameUsernameReferencesInTable(
        supabase, "mobui_poll_votes", oldUsername, newUsername, applied
      );
      updated.reports = await renameUsernameReferencesInTable(
        supabase, "reports", oldUsername, newUsername, applied
      );

      // Rename the account row last, after all stored references succeed.
      const { error: renameErr } = await supabase
        .from("users")
        .update({ username: newUsername })
        .eq("id", existing.id);
      if (renameErr) throw renameErr;
      applied.push({
        client: supabase,
        table: "users",
        id: existing.id,
        original: { username: oldUsername }
      });
    } catch (migrationError) {
      // Undo completed row updates if any part of the migration fails.
      for (let i = applied.length - 1; i >= 0; i--) {
        const entry = applied[i];
        try {
          const { error: rollbackError } = await entry.client
            .from(entry.table)
            .update(entry.original)
            .eq("id", entry.id);
          if (rollbackError) console.error("[change-username] rollback failed:", entry.table, entry.id, rollbackError);
        } catch (rollbackError) {
          console.error("[change-username] rollback exception:", entry.table, entry.id, rollbackError);
        }
      }
      throw migrationError;
    }

    if (memoryDb && memoryDb.isReady) {
      try {
        if (memoryDb.users && typeof memoryDb.users.get === "function") {
          const cached = memoryDb.users.get(oldUsername);
          if (cached) {
            memoryDb.users.delete(oldUsername);
            memoryDb.users.set(newUsername, Object.assign({}, cached, { username: newUsername }));
          }
        }
        for (const post of memoryDb.posts || []) {
          const updatedPost = renameUsernameReferences(post, oldUsername, newUsername, "");
          if (updatedPost !== post) Object.assign(post, updatedPost);
        }
      } catch (cacheError) {
        console.warn("[change-username] memory cache refresh skipped:", cacheError);
      }
    }

    if (onlineUsers && onlineUsers[oldUsername]) {
      onlineUsers[newUsername] = onlineUsers[oldUsername];
      if (onlineUsers[newUsername]) onlineUsers[newUsername].username = newUsername;
      delete onlineUsers[oldUsername];
    }

    // Preserve seen state and reconnect targeted socket routing under the new handle.
    [userPostSeenMap, userSnapSeenMap].forEach(function (seenMap) {
      if (seenMap && seenMap.has(oldUsername)) {
        const seenIds = seenMap.get(oldUsername);
        seenMap.delete(oldUsername);
        seenMap.set(newUsername, seenIds);
      }
    });
    if (userSockets && userSockets.has(oldUsername)) {
      const sockets = userSockets.get(oldUsername);
      userSockets.delete(oldUsername);
      const existingSockets = userSockets.get(newUsername) || new Set();
      sockets.forEach(function (socketId) { existingSockets.add(socketId); });
      userSockets.set(newUsername, existingSockets);
    }
    if (disabledUserCache) {
      disabledUserCache.delete(oldUsername);
      disabledUserCache.delete(newUsername);
    }
    if (authorMobcoinsCache) {
      authorMobcoinsCache.delete(oldUsername);
      authorMobcoinsCache.delete(newUsername);
    }

    res.json({
      ok: true,
      username: newUsername,
      updatedRows: updated,
      updatedTables: Object.keys(updated).length
    });
  } catch (err) {
    console.error("[change-username error]", err);
    res.status(500).json({ error: err.message || "Failed to change username" });
  }
});

// --- Cover Photo Upload ---
app.post(
  "/profile/:username/cover-photo",
  upload.single("coverPhoto"), sessions.actor,
  async (req, res) => {
    try {
      const { username } = req.params;
      const { data: user, error: userError } = await supabase
        .from("users")
        .select("id, cover_photo")
        .eq("username", username)
        .single();

      if (userError || !user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }

      const uploadResult = await uploadMedia(req.file.buffer, { folder: "cover-photos" });

      const coverPhotoUrl = uploadResult.secure_url;

      const { error: updateError } = await supabase
        .from("users")
        .update({ cover_photo: coverPhotoUrl })
        .eq("username", username);

      if (updateError) throw updateError;

      if (memoryDb && memoryDb.isReady) {
        memoryDb.updateUser(username, { cover_photo: coverPhotoUrl });
      }

      res.json({ cover_photo: coverPhotoUrl });
    } catch (error) {
      console.error("Cover Photo Upload Error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// --- Remove Cover Photo ---
app.post("/profile/:username/cover-photo/remove", async (req, res) => {
  try {
    const { username } = req.params;
    const { error } = await supabase
      .from("users")
      .update({ cover_photo: "" })
      .eq("username", username);

    if (error) throw error;

    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { cover_photo: "" });
    }

    res.json({ cover_photo: "" });
  } catch (error) {
    console.error("Cover Photo Remove Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── Change username (remaps everywhere) ───
function replaceInArray(arr, oldVal, newVal) {
  if (!Array.isArray(arr)) return arr;
  return arr.map(v => (String(v) === String(oldVal) ? newVal : v));
}

function renameCommentUsername(comments, oldVal, newVal) {
  if (!Array.isArray(comments)) return comments;
  let changed = false;
  const next = comments.map(c => {
    const n = { ...c };
    if (String(n.username).toLowerCase() === String(oldVal).toLowerCase()) { n.username = newVal; changed = true; }
    if (Array.isArray(n.replies)) {
      const nr = renameCommentUsername(n.replies, oldVal, newVal);
      if (nr !== n.replies) { n.replies = nr; changed = true; }
    }
    return n;
  });
  return changed ? next : comments;
}

const USERNAME_REFERENCE_KEYS = new Set([
  "username", "user_name", "user_id", "userid", "user", "sender", "receiver",
  "sender_username", "receiver_username", "author", "author_username",
  "host_username", "created_by", "owner", "owner_username", "actor",
  "actor_username", "target_username", "source_username", "recipient",
  "recipient_username", "member", "member_id", "follower", "following_user",
  "reporter", "reporter_username", "reported_by", "reported_username", "target",
  "from", "to", "fromid", "toid"
]);
const USERNAME_REFERENCE_ARRAY_KEYS = new Set([
  "followers", "following", "friends", "blocked_users", "likes", "views",
  "reactions", "viewers", "seen_by", "liked_by", "saved_by", "muted_users",
  "removed_users", "participants", "members", "members_ids", "member_ids",
  "admins", "moderators", "usernames", "mentions", "tagged_users", "read_by",
  "votes", "voters", "toids", "recipient_usernames"
]);
const USERNAME_TEXT_KEYS = new Set([
  "text", "caption", "content", "message", "msg", "comment", "comment_text",
  "reply", "title", "description", "html", "subject", "body", "biography", "bio"
]);
const USERNAME_URL_KEYS = new Set(["link", "url", "href", "route"]);

function renameMentionTokens(value, oldVal, newVal) {
  const source = String(value);
  const token = "@" + String(oldVal);
  const tokenLower = token.toLowerCase();
  let result = "";
  let cursor = 0;
  let index = source.toLowerCase().indexOf(tokenLower, cursor);

  while (index >= 0) {
    const previous = index > 0 ? source.charAt(index - 1) : "";
    const next = source.charAt(index + token.length) || "";
    const hasLeftBoundary = !previous || !/[A-Za-z0-9_]/.test(previous);
    const hasRightBoundary = !next || !/[A-Za-z0-9_]/.test(next);

    if (hasLeftBoundary && hasRightBoundary) {
      result += source.slice(cursor, index) + "@" + newVal;
      cursor = index + token.length;
    } else {
      result += source.slice(cursor, index + 1);
      cursor = index + 1;
    }
    index = source.toLowerCase().indexOf(tokenLower, cursor);
  }

  return result ? result + source.slice(cursor) : source;
}

function replaceUrlToken(source, token, replacement) {
  const lower = source.toLowerCase();
  const tokenLower = token.toLowerCase();
  let result = "";
  let cursor = 0;
  let index = lower.indexOf(tokenLower, cursor);

  while (index >= 0) {
    const end = index + token.length;
    const next = source.charAt(end);
    if (!next || /[/?#]/.test(next)) {
      result += source.slice(cursor, index) + replacement;
      cursor = end;
    } else {
      result += source.slice(cursor, index + 1);
      cursor = index + 1;
    }
    index = source.toLowerCase().indexOf(tokenLower, cursor);
  }

  return result ? result + source.slice(cursor) : source;
}

function renameUsernameUrl(value, oldVal, newVal) {
  let result = String(value);
  const oldNames = [String(oldVal), encodeURIComponent(String(oldVal))];
  const newName = encodeURIComponent(String(newVal));
  oldNames.forEach(function (name) {
    result = replaceUrlToken(result, "/@" + name, "/@" + newName);
    result = replaceUrlToken(result, "/profile/" + name, "/profile/" + newName);
  });
  return result;
}

function renameUsernameReferences(value, oldVal, newVal, parentKey) {
  const oldLower = String(oldVal).toLowerCase();
  const keyName = String(parentKey || "").toLowerCase();

  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map(function (item) {
      let updated = item;
      if (USERNAME_REFERENCE_ARRAY_KEYS.has(keyName) && typeof item === "string" && item.toLowerCase() === oldLower) {
        updated = newVal;
      } else {
        updated = renameUsernameReferences(item, oldVal, newVal, "");
      }
      if (updated !== item) changed = true;
      return updated;
    });
    return changed ? next : value;
  }

  if (!value || typeof value !== "object") return value;

  let changed = false;
  const next = {};
  Object.keys(value).forEach(function (key) {
    const keyLower = key.toLowerCase();
    const current = value[key];
    let updated = current;

    if (USERNAME_REFERENCE_KEYS.has(keyLower) && typeof current === "string" && current.toLowerCase() === oldLower) {
      updated = newVal;
    } else if (USERNAME_REFERENCE_ARRAY_KEYS.has(keyLower) && Array.isArray(current)) {
      updated = renameUsernameReferences(current, oldVal, newVal, keyLower);
    } else if (USERNAME_TEXT_KEYS.has(keyLower) && typeof current === "string") {
      updated = renameMentionTokens(current, oldVal, newVal);
    } else if (USERNAME_URL_KEYS.has(keyLower) && typeof current === "string") {
      updated = renameUsernameUrl(current, oldVal, newVal);
    } else {
      updated = renameUsernameReferences(current, oldVal, newVal, keyLower);
    }

    if (updated !== current) changed = true;
    next[key] = updated;
  });
  return changed ? next : value;
}

async function renameUsernameReferencesInTable(client, table, oldVal, newVal, applied, skipUsernameId) {
  let rows;
  try {
    rows = await paginateAll(client, table);
  } catch (readError) {
    const message = String(readError && readError.message || "").toLowerCase();
    const missingTable = readError && readError.code === "PGRST205";
    if (missingTable || message.indexOf("no such table") >= 0 || message.indexOf("table") >= 0 && message.indexOf("does not exist") >= 0) {
      console.warn("[change-username] optional table is not present:", table);
      return 0;
    }
    throw readError;
  }
  let updatedRows = 0;

  for (const row of rows) {
    const patch = {};
    for (const key of Object.keys(row)) {
      if (key === "id") {
        if (table === "mobui_poll_votes" && typeof row.id === "string") {
          const cleanOld = String(oldVal).replace(/[^a-zA-Z0-9_-]/g, "_");
          const cleanNew = String(newVal).replace(/[^a-zA-Z0-9_-]/g, "_");
          const oldSuffix = "_" + cleanOld;
          if (row.id.toLowerCase().endsWith(oldSuffix.toLowerCase())) {
            patch.id = row.id.slice(0, row.id.length - oldSuffix.length) + "_" + cleanNew;
          }
        }
        continue;
      }
      if (table === "users" && row.id === skipUsernameId && key === "username") continue;
      const updated = renameUsernameReferences(row[key], oldVal, newVal, key);
      if (updated !== row[key]) patch[key] = updated;
    }

    if (!Object.keys(patch).length) continue;
    const { error } = await client.from(table).update(patch).eq("id", row.id);
    if (error) throw new Error("Could not update " + table + " row " + row.id + ": " + error.message);
    applied.push({
      client,
      table,
      id: Object.prototype.hasOwnProperty.call(patch, "id") ? patch.id : row.id,
      original: Object.keys(patch).reduce(function (out, key) {
        out[key] = row[key];
        return out;
      }, {})
    });
    updatedRows++;
  }

  return updatedRows;
}

async function paginateAll(client, table) {
  let all = [];
  let page = 0;
  const size = 1000;
  for (; ;) {
    const { data, error } = await client
      .from(table)
      .select('*')
      .range(page * size, (page + 1) * size - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < size) break;
    page++;
  }
  return all;
}

// ---- notifications-server.js (append or paste into your existing server file) ----
// Requires: an existing `app` (Express) and `supabase` client in scope.
// No external uuid library used. IDs are generated with Date.now + Math.random.

function makeId() {
  // short unique-ish id
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
}

const { currentRecipients, recentNotifications, reminders: pushReminders } = require("./server/pushOwnership");

// Send to Expo push service in batches of 100
async function sendExpoPushMessages(messages) {
  const chunkSize = 100;
  const chunks = [];
  for (let i = 0; i < messages.length; i += chunkSize) {
    chunks.push(messages.slice(i, i + chunkSize));
  }

  const results = [];
  for (const chunk of chunks) {
    try {
      const resp = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chunk),
      });
      const json = await resp.json();
      results.push(json);
    } catch (err) {
      console.error("sendExpoPushMessages chunk error:", err);
      results.push({ error: String(err) });
    }
  }
  return results;
}

/**
 * Louda has its own `preferences.push_enabled` mute flag (checked before it
 * sends chat pushes). Keep it aligned with the single app-wide push switch so
 * toggling from Accounts Center / Menu also works for Louda messages.
 */
async function syncLoudaPushPref(username, value) {
  if (!username) return;
  try {
    const { data: loudaUsers } = await loudaSupabase
      .from("users")
      .select("id, preferences")
      .eq("username", username);
    for (const lu of loudaUsers || []) {
      const prefs = lu.preferences || {};
      if (Boolean(prefs.push_enabled) !== value) {
        await loudaSupabase
          .from("users")
          .update({ preferences: { ...prefs, push_enabled: value } })
          .eq("id", lu.id);
      }
    }
  } catch (e) {
    console.warn("syncLoudaPushPref skipped:", e && e.message);
  }
}

/**
 * A device token belongs to exactly ONE account. Registration only ever wrote
 * the caller's own row, so switching accounts on a phone left the token behind
 * in the previous user's list too — and both accounts then pushed to the same
 * device. Drop the token from every other row before saving it here.
 *
 * Never skip this check on a rapid A → B → A switch.
 */
async function evictTokenFromOtherUsers(token, keepUsername) {
  // `_`/`%` inside the token behave as LIKE wildcards here; the exact token
  // is re-checked against every parsed device below before any write, so a
  // wider match is harmless.
  const { data: rows, error } = await supabase
    .from("users")
    .select("username, userType")
    .ilike("userType", `%${token}%`)
    .neq("username", keepUsername)
    .limit(50);
  if (error) throw error;
  if (!rows?.length) return 0;

  let cleaned = 0;
  for (const row of rows) {
    const devices = parseDevices(row.userType);
    const next = devices.filter((d) => d && d.token !== token);
    if (next.length === devices.length) continue;
    const userType = JSON.stringify(next);
    const { error: updErr } = await supabase
      .from("users")
      .update({ userType })
      .eq("username", row.username);
    if (updErr) throw updErr;
    cleaned++;
    if (memoryDb && memoryDb.isReady) memoryDb.updateUser(row.username, { userType });
  }
  if (cleaned) console.log(`[PUSH] evicted a shared device token from ${cleaned} other account(s)`);
  return cleaned;
}

/**
 * POST /register-token
 * body: { username, token, deviceId, platform, enabled? }
 * Stores device info in `userType` column (stringified JSON).
 * `enabled: false` removes the device (single off-switch for Textmob + Louda).
 */
app.post("/register-token", async (req, res) => {
  try {
    const { username, token, deviceId, platform, enabled } = req.body || {};
    if (!username || !token) {
      return res.status(400).json({ error: "username and token required" });
    }

    // fetch current userType (string or null)
    const { data: user, error: fetchErr } = await supabase
      .from("users")
      .select("userType")
      .eq("username", username)
      .single();

    if (fetchErr) {
      console.error("register-token fetch user error:", fetchErr);
      return res.status(500).json({ error: "user lookup failed" });
    }

    let devices = [];
    try {
      if (user && user.userType) {
        // userType saved as stringified JSON; try to parse
        if (typeof user.userType === "string") {
          devices = JSON.parse(user.userType || "[]");
        } else {
          // just in case it's already JSON
          devices = user.userType || [];
        }
      }
    } catch (e) {
      console.warn("Failed parsing userType; resetting to empty array", e);
      devices = [];
    }

    const normalizedDeviceId = String(deviceId || token).slice(0, 120);
    let updated = false;

    // Unsubscribe: drop this device's token so no push is sent to it.
    if (enabled === false) {
      const nextDevices = devices.filter(
        (d) => d.token !== token && d.deviceId !== normalizedDeviceId,
      );
      const { error: updateErr } = await supabase
        .from("users")
        .update({ userType: JSON.stringify(nextDevices) })
        .eq("username", username);
      if (updateErr) {
        console.error("register-token remove error:", updateErr);
        return res.status(500).json({ error: "failed to save token" });
      }
      if (memoryDb && memoryDb.isReady) {
        memoryDb.updateUser(username, { userType: JSON.stringify(nextDevices) });
      }
      if (!nextDevices.length) await syncLoudaPushPref(username, false);
      return res.json({ ok: true, removed: true });
    }

    // Disabled accounts must not gain a device token (existing ones stop
    // receiving pushes in addNotification, which checks the same flag).
    if (await isUserDisabled(username)) {
      return res.status(403).json({ error: "Account disabled" });
    }

    // One token -> one account: drop it from anybody else's row first.
    await evictTokenFromOtherUsers(token, username);

    const nextDevices = devices.map((d) => {
      if (d.deviceId === normalizedDeviceId) {
        updated = true;
        return { deviceId: normalizedDeviceId, token, platform: platform || d.platform || "unknown" };
      }
      return d;
    });

    if (!updated) {
      // avoid duplicate tokens
      const exists = nextDevices.some((d) => d.token === token);
      if (!exists) nextDevices.push({ deviceId: normalizedDeviceId, token, platform: platform || "unknown" });
    }

    // save back as stringified JSON in userType column
    const { error: updateErr } = await supabase
      .from("users")
      .update({ userType: JSON.stringify(nextDevices) })
      .eq("username", username);

    if (updateErr) {
      console.error("register-token update error:", updateErr);
      return res.status(500).json({ error: "failed to save token" });
    }

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { userType: JSON.stringify(nextDevices) });
    }

    // Louda keeps its own mute flag (checked before sending chat pushes).
    // Sync it to this switch so a toggle in Accounts Center/Menu also lifts
    // the Louda mute — otherwise re-enabling would silently do nothing.
    await syncLoudaPushPref(username, enabled !== false);

    return res.json({ ok: true });
  } catch (e) {
    console.error("register-token err:", e);
    return res.status(500).json({ error: "internal server error" });
  }
});

// ---------------------------------------------------------------------------
// Push notification queue (Expo Push Service) — in-memory queue, same pattern
// as this server's other hot-path state (tatuEvents, liveSessions, ...).
// Rows are ephemeral: a restart drops not-yet-sent pushes (acceptable for
// notifications). States: pending -> claimed -> sent -> (requeued once as
// reminder); dead_token / failed are terminal. Purged after 7 days.
// ---------------------------------------------------------------------------
const pushQueue = [];
const PUSH_QUEUE_MAX = 5000;
const PUSH = {
  reminderAfterMs: 5 * 60 * 1000,   // resend once if still unopened
  receiptAfterMs: 15 * 60 * 1000,   // poll Expo receipts after this
  claimStaleMs: 5 * 60 * 1000,      // recover claims abandoned by a crash
  retentionDays: 7,
  maxAttempts: 3,
  bodyMode: "preview",              // "preview" shows text; "privacy" hides it
};
let pushSendBusy = false;
const notifyRate = new Map();

function parseDevices(userType) {
  try {
    if (!userType) return [];
    const parsed = typeof userType === "string" ? JSON.parse(userType || "[]") : userType;
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function pushTokenOf(device) {
  const t = device && device.token;
  return typeof t === "string" &&
    (t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["))
    ? t
    : null;
}

async function removeExpoToken(username, token) {
  try {
    const { data: user } = await supabase
      .from("users")
      .select("userType")
      .eq("username", username)
      .maybeSingle();
    const devices = parseDevices(user && user.userType);
    const next = devices.filter((d) => d && d.token !== token);
    if (next.length === devices.length) return;
    const userType = JSON.stringify(next);
    const { error } = await supabase
      .from("users")
      .update({ userType })
      .eq("username", username);
    if (!error && memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { userType });
    }
  } catch (e) {
    console.error("[PUSH] removeExpoToken error:", e);
  }
}

function notifyRateOk(senderId) {
  const now = Date.now();
  if (notifyRate.size > 5000) {
    for (const [k, v] of notifyRate) if (now > v.resetAt) notifyRate.delete(k);
  }
  const entry = notifyRate.get(senderId);
  if (!entry || now > entry.resetAt) {
    notifyRate.set(senderId, { n: 1, resetAt: now + 60000 });
    return true;
  }
  if (entry.n >= 100) return false;
  entry.n += 1;
  return true;
}

function phoneVariants(phone) {
  const raw = String(phone).replace(/[^\d]/g, "");
  const formats = new Set([String(phone)]);
  if (raw.startsWith("234") && raw.length === 13) {
    formats.add("+" + raw);
    formats.add("0" + raw.slice(3));
    formats.add(raw.slice(3));
  } else if (raw.startsWith("0") && raw.length === 11) {
    formats.add("+234" + raw.slice(1));
    formats.add("234" + raw.slice(1));
    formats.add(raw.slice(1));
  } else if (raw.length === 10) {
    formats.add("0" + raw);
    formats.add("+234" + raw);
    formats.add("234" + raw);
  }
  return Array.from(formats);
}

// Louda user id -> Textmob username + Expo tokens (muted users return none).
async function resolvePushRecipients(loudaIds) {
  const resolved = [];
  for (const loudaId of loudaIds) {
    try {
      const { data: lu } = await loudaSupabase
        .from("users")
        .select("id, username, phone, preferences")
        .eq("id", loudaId)
        .maybeSingle();
      if (!lu) continue;
      if (lu.preferences && lu.preferences.push_enabled === false) continue;

      let tm = null;
      if (lu.username) {
        const { data } = await supabase
          .from("users")
          .select("username, userType, disabled")
          .eq("username", lu.username)
          .maybeSingle();
        tm = data;
      }
      if (!tm && lu.phone) {
        const formats = phoneVariants(lu.phone);
        const { data } = await supabase
          .from("users")
          .select("username, userType, disabled")
          .or(`phone.in.(${formats.map((f) => `"${f}"`).join(",")})`)
          .limit(1);
        tm = data && data.length ? data[0] : null;
      }
      if (!tm) continue;
      // Disabled Textmob accounts receive no push at all.
      if (String(tm.disabled) === "true") continue;

      const tokens = parseDevices(tm.userType).map(pushTokenOf).filter(Boolean);
      if (tokens.length) resolved.push({ username: tm.username, tokens });
    } catch (e) {
      console.error("[PUSH] resolve recipient error:", loudaId, e);
    }
  }
  return resolved;
}

function claimPendingPushRows(limit = 100) {
  const now = Date.now();
  const claimed = [];
  for (const row of pushQueue) {
    if (claimed.length >= limit) break;
    if (row.status === "pending" && row.attemptAfter <= now) {
      row.status = "claimed";
      row.claimedAt = now;
      claimed.push(row);
    }
  }
  return claimed;
}

function failPushRow(row, reason) {
  const attempts = (row.attempts || 0) + 1;
  row.attempts = attempts;
  row.lastError = String(reason || "unknown").slice(0, 300);
  if (attempts >= PUSH.maxAttempts) {
    row.status = "failed";
  } else {
    const backoff = Math.min(60000, 15000 * Math.pow(2, attempts - 1));
    row.status = "pending";
    row.attemptAfter = Date.now() + backoff;
  }
}

async function runPushSendCycle() {
  if (pushSendBusy) return;
  pushSendBusy = true;
  try {
    const batch = claimPendingPushRows(100);
    if (!batch.length) return;
    let claimed;
    try {
      claimed = await currentRecipients(supabase, batch, parseDevices);
    } catch {
      for (const row of batch) failPushRow(row, "Unable to verify device ownership");
      return;
    }
    if (!claimed.length) return;

    const messages = claimed.map((row) => ({
      to: row.token,
      title: row.title,
      body: row.body,
      sound: "default",
      priority: "high",
      channelId: "messages",
      ...((row.type === "louda" || row.data?.postId || row.data?.snapId) ? { categoryId: "textmob-reply" } : {}),
      data: Object.assign({}, row.data || {}, {
        recipientUsername: row.username,
        pushId: row.id,
        reminder: row.remindedAt ? "1" : "0",
      }),
    }));

    // One chunk (claim limit = 100 = Expo batch size) so results align by index.
    const results = await sendExpoPushMessages(messages);
    const providerRows =
      Array.isArray(results) && results[0] && Array.isArray(results[0].data)
        ? results[0].data
        : null;

    for (let i = 0; i < claimed.length; i++) {
      const row = claimed[i];
      const r = providerRows ? providerRows[i] : null;
      if (r && r.status === "ok") {
        row.status = "sent";
        row.sentAt = Date.now();
        row.expoTicketId = r.id || null;
        row.receiptCheckedAt = null;
        row.lastError = null;
      } else if (r && r.details && r.details.error === "DeviceNotRegistered") {
        row.status = "dead_token";
        row.lastError = "DeviceNotRegistered";
        await removeExpoToken(row.username, row.token);
      } else {
        const reason =
          (r && (r.message || (r.details && r.details.error))) || "no provider response";
        failPushRow(row, reason);
      }
    }
  } catch (e) {
    console.error("[PUSH] send cycle error:", e);
  } finally {
    pushSendBusy = false;
  }
}

function recoverStalePushClaims() {
  const cutoff = Date.now() - PUSH.claimStaleMs;
  for (const row of pushQueue) {
    if (row.status === "claimed" && row.claimedAt < cutoff) {
      row.status = "pending";
      row.attemptAfter = Date.now();
    }
  }
}

function sweepPushReminders() {
  const cutoff = Date.now() - PUSH.reminderAfterMs;
  const now = Date.now();
  for (const row of pushQueue) {
    if (row.status === "sent" && !row.remindedAt && !row.openedAt && row.sentAt < cutoff) {
      row.status = "pending";
      row.remindedAt = now;
      row.attemptAfter = now;
    }
  }
}

async function sweepPushReceipts() {
  const cutoff = Date.now() - PUSH.receiptAfterMs;
  const now = Date.now();
  const due = pushQueue.filter(
    (row) =>
      row.status === "sent" &&
      !row.receiptCheckedAt &&
      row.expoTicketId &&
      row.sentAt < cutoff
  );
  if (!due.length) return;

  let receipts = {};
  try {
    const resp = await fetch("https://exp.host/--/api/v2/push/getReceipts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: due.map((r) => r.expoTicketId) }),
    });
    const json = await resp.json();
    receipts = (json && json.data) || {};
  } catch (e) {
    console.error("[PUSH] receipts fetch error:", e);
    return;
  }

  for (const row of due) {
    const rec = receipts[row.expoTicketId];
    if (!rec) continue; // not ready yet — rechecked on a later sweep
    row.receiptCheckedAt = now;
    if (rec.status === "ok") {
      row.providerAcceptedAt = now;
    } else if (rec.details && rec.details.error === "DeviceNotRegistered") {
      row.status = "dead_token";
      row.lastError = "DeviceNotRegistered";
      await removeExpoToken(row.username, row.token);
    } else {
      row.lastError = String(rec.message || (rec.details && rec.details.error) || "receipt error").slice(0, 300);
    }
  }
}

function purgeOldPushQueueRows() {
  const cutoff = Date.now() - PUSH.retentionDays * 86400000;
  for (let i = pushQueue.length - 1; i >= 0; i--) {
    if (pushQueue[i].createdAt < cutoff) pushQueue.splice(i, 1);
  }
  // hard cap — drop oldest terminal rows first, else oldest overall
  while (pushQueue.length > PUSH_QUEUE_MAX) {
    const term = pushQueue.findIndex((r) => r.status === "failed" || r.status === "dead_token");
    pushQueue.splice(term >= 0 ? term : 0, 1);
  }
}

async function runPushSweep() {
  if (pushSendBusy) return;
  try {
    recoverStalePushClaims();
    await runPushSendCycle();
    sweepPushReminders();
    await sweepPushReceipts();
    purgeOldPushQueueRows();
  } catch (e) {
    console.error("[PUSH] sweep error:", e);
  }
}

// The call service has already authenticated and authorized the caller.
app.post("/api/louda/call-notify", async (req, res) => {
  const secret = process.env.LOUDA_CALL_SECRET || "";
  const provided = Buffer.from(req.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (secret.length < 32 || provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return res.sendStatus(401);
  }
  const { id, to, media, fromName, expiresAt, token } = req.body || {};
  const ttl = Math.ceil((expiresAt - Date.now()) / 1000);
  const validId = value => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
  if (!validId(id) || !validId(to) || !["voice", "video"].includes(media) || !Number.isFinite(ttl) ||
      ttl <= 0 || ttl > 60 || typeof token !== "string" || token.length > 1024) {
    return res.sendStatus(400);
  }

  try {
    const recipients = await resolvePushRecipients([to]);
    const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
    if (remaining <= 0) return res.json({ ok: true, queued: 0 });
    const messages = recipients.flatMap(recipient => recipient.tokens.map(device => ({
      to: device,
      title: media === "video" ? "Incoming video call" : "Incoming voice call",
      body: typeof fromName === "string" ? fromName.trim().slice(0, 80) || "Louda" : "Louda",
      sound: "default",
      priority: "high",
      channelId: "louda-calls",
      categoryId: "louda-call",
      ttl: remaining,
      expiration: Math.floor(expiresAt / 1000),
      data: { type: "louda-call", callId: id, expiresAt, token, recipientUsername: recipient.username },
    })));
    const results = messages.length ? await sendExpoPushMessages(messages) : [];
    const queued = results.reduce((total, result) => total + (Array.isArray(result.data) ? result.data.filter(ticket => ticket.status === "ok").length : 0), 0);
    if (messages.length && !queued) return res.sendStatus(502);
    res.json({ ok: true, queued });
  } catch (error) {
    console.error("[CALL PUSH]", error.message);
    res.sendStatus(502);
  }
});

/**
 * POST /api/louda/message-notify
 * Body: { senderId, senderName, isGroup, chatId, toUserId?, groupId?, preview }
 * Enqueues Expo pushes for every recipient's registered devices, then sends
 * immediately (fire-and-forget for the client; push never blocks chat).
 */
app.post("/api/louda/message-notify", async (req, res) => {
  try {
    const b = req.body || {};
    const senderId = String(b.senderId || "").slice(0, 120);
    const senderName = String(b.senderName || "").slice(0, 80) || "Someone";
    const isGroup = !!b.isGroup;
    const chatId = String(b.chatId || "").slice(0, 120);
    const toUserId = b.toUserId ? String(b.toUserId).slice(0, 120) : "";
    const groupId = b.groupId ? String(b.groupId).slice(0, 120) : "";
    const preview = (typeof b.preview === "string" ? b.preview : "").slice(0, 200);
    const messageRef = typeof b.messageRef === "string" && /^[0-9a-z-]{8,80}$/i.test(b.messageRef) ? b.messageRef : "";

    if (!senderId || !chatId || (!toUserId && !groupId)) {
      return res.status(400).json({ error: "senderId, chatId and toUserId/groupId required" });
    }
    if (!notifyRateOk(senderId)) {
      return res.status(429).json({ error: "rate limited" });
    }

    let recipientIds = [];
    if (groupId) {
      const { data: g, error: gErr } = await loudaSupabase
        .from("groups")
        .select("members_ids")
        .eq("id", groupId)
        .maybeSingle();
      if (gErr) console.error("[PUSH] group lookup error:", gErr);
      recipientIds = Array.isArray(g && g.members_ids)
        ? g.members_ids.filter((id) => String(id) !== senderId)
        : [];
    } else {
      recipientIds = toUserId && toUserId !== senderId ? [toUserId] : [];
    }
    if (!recipientIds.length) return res.json({ ok: true, queued: 0 });
    if (recipientIds.length > 500) recipientIds = recipientIds.slice(0, 500);

    const body =
      PUSH.bodyMode === "privacy"
        ? `New message from ${senderName}`
        : preview || "Sent an attachment";

    // Sender's Louda username — tap-routing target for the recipient (DM).
    let peerUsername = "";
    try {
      const { data: senderUser } = await loudaSupabase
        .from("users")
        .select("username")
        .eq("id", senderId)
        .maybeSingle();
      peerUsername = (senderUser && senderUser.username) || "";
    } catch (e) {
      console.error("[PUSH] sender lookup error:", e);
    }

    const recipients = await resolvePushRecipients(recipientIds);
    const now = Date.now();
    let queued = 0;
    for (const r of recipients) {
      for (const token of r.tokens) {
        pushQueue.push({
          id: crypto.randomUUID(),
          username: r.username,
          token,
          type: "louda",
          title: senderName,
          body,
          data: {
            type: "louda",
            chatId,
            isGroup,
            peerId: isGroup ? groupId : senderId,
            messageRef,
            peerUsername: isGroup ? "" : peerUsername,
            from: senderId,
          },
          status: "pending",
          attempts: 0,
          attemptAfter: now,
          claimedAt: null,
          sentAt: null,
          expoTicketId: null,
          receiptCheckedAt: null,
          providerAcceptedAt: null,
          remindedAt: null,
          openedAt: null,
          lastError: null,
          createdAt: now,
        });
        queued++;
      }
    }
    if (queued) runPushSendCycle().catch(() => {});
    return res.json({ ok: true, queued });
  } catch (e) {
    console.error("message-notify err:", e);
    return res.status(500).json({ error: "internal server error" });
  }
});

/**
 * POST /api/push-opened
 * Body: { id } or { ids: [...] } — marks pushes as tapped so the reminder
 * sweep skips them; rows are purged 7 days after created_at regardless.
 */
app.post("/api/push-opened", (req, res) => {
  try {
    const { id, ids } = req.body || {};
    const list = Array.isArray(ids) ? ids.map(String).slice(0, 200) : id ? [String(id)] : [];
    if (!list.length) return res.status(400).json({ error: "id or ids required" });
    const now = Date.now();
    for (const row of pushQueue) {
      if (!row.openedAt && list.includes(row.id)) row.openedAt = now;
    }
    return res.json({ ok: true });
  } catch (e) {
    console.error("push-opened err:", e);
    return res.status(500).json({ error: "internal server error" });
  }
});

setInterval(runPushSweep, 15000); // claim/send, reminders, receipts, purge
runPushSweep().catch(() => {});

/**
 * GET /get-notifications?username=...
 * returns notifications array for the user
 */
app.get("/get-notifications", async (req, res) => {
  try {
    const { username } = req.query || {};
    if (!username) return res.json([]);

    const { data: user, error } = await supabase
      .from("users")
      .select("notifications")
      .eq("username", username)
      .single();

    if (error) {
      console.error("Error fetching notifications:", error);
      return res.status(500).json({ error: "Failed to fetch notifications" });
    }

    // Notifications are stored as an ever-growing array on the user row; without
    // a cap every poll shipped the whole history (tens of KB each time).
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 150, 1), 500);
    const all = user && Array.isArray(user.notifications) ? user.notifications : [];
    return res.json(recentNotifications(all, limit, req.query.countOnly === "1"));
  } catch (err) {
    console.error("get-notifications err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

/**
 * POST /get-posts-by-ids
 * Body: { ids: ["id1","id2",...] }
 * Returns full post objects for the given IDs.
 */
app.post("/get-posts-by-ids", async (req, res) => {
  enableLitePosts(res, (req.body && (req.body.viewer || req.body.currentUsername || req.body.username)) || "", !!(req.body && req.body.lite));
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.json([]);

    const { data: posts, error } = await supabase2
      .from("Posts")
      .select("*")
      .in("id", ids.map(String));

    if (error || !posts) return res.json([]);
    return res.json(attachLinkPreviews(posts));
  } catch (err) {
    console.error("get-posts-by-ids err:", err);
    return res.json([]);
  }
});

/**
 * addNotification(recipientUsername, notification)
 * - Appends the notification into user's notifications.
 * - Attempts to send a push to every device stored in userType (stringified).
 *
 * Expected notification object:
 *   { id, title, message, type, sender, senderPic, link, data, read,
 *     created_at, timestamp }
 *
 * `data` is the structured payload (see NOTIF_DATA_KEYS) — it is stored as-is
 * on the row and merged into the push payload so a tap can render/reply
 * without a fetch. If id missing, one will be generated.
 */
async function addNotification(recipientUsername, notification) {
  try {
    if (!recipientUsername || !notification) {
      console.warn("addNotification missing params");
      return;
    }

    // ensure notification has id and timestamp
    const notif = Object.assign({}, notification);
    if (!notif.id) notif.id = makeId();
    if (!notif.created_at) notif.created_at = new Date().toISOString();
    if (typeof notif.read === "undefined") notif.read = false;

    // fetch current notifications and userType
    const { data: user, error: fetchError } = await supabase
      .from("users")
      .select("notifications, userType, disabled")
      .eq("username", recipientUsername)
      .single();

    if (fetchError || !user) {
      console.error("User not found for notifications:", fetchError);
      return;
    }

    const existingNotifs = Array.isArray(user.notifications) ? user.notifications : [];
    const updatedNotifications = existingNotifs.concat([notif]);

    const { error: updateError } = await supabase
      .from("users")
      .update({ notifications: updatedNotifications })
      .eq("username", recipientUsername);

    if (updateError) {
      console.error("Error updating notifications:", updateError);
    }

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(recipientUsername, { notifications: updatedNotifications });
    }

    // parse devices from userType (stringified)
    let devices = [];
    try {
      if (user && user.userType) {
        if (typeof user.userType === "string") {
          // Only parse if it looks like JSON array/object
          if (user.userType.trim().startsWith("[") || user.userType.trim().startsWith("{")) {
            devices = JSON.parse(user.userType || "[]");
          } else {
            // It's likely a label like "Muslim" or "Individual" - skip parsing
            devices = [];
          }
        } else {
          devices = user.userType || [];
        }
      }
    } catch (e) {
      // Catch error silently if it still fails
      devices = [];
    }


    // Disabled accounts keep the in-app notification (so nothing is lost if
    // the ban is lifted) but must not receive pushes — the stored device token
    // may belong to a phone that has since logged in as somebody else.
    if (String(user.disabled) === "true") {
      return;
    }

    if (devices.length === 0) {
      // nothing to push to
      return;
    }

    // enqueue pushes — same pipeline as Louda (retries, receipts, one reminder)
    const now = Date.now();
    let queued = 0;
    for (const d of devices) {
      const token = pushTokenOf(d);
      if (!token) continue;
      pushQueue.push({
        id: crypto.randomUUID(),
        username: recipientUsername,
        token,
        type: "textmob",
        title: notif.title || "Textmob",
        body: notif.message || notif.body || "You have a new notification",
        data: Object.assign({}, notif.data || {}, {
          notificationId: notif.id,
          type: "textmob",
          link: notif.link || "",
          notifType: notif.type || "",
          sender: notif.sender || "",
          senderPic: notif.senderPic || "",
          title: notif.title || "",
          message: notif.message || "",
          replyable: notif.data && notif.data.replyable ? true : false,
        }),
        status: "pending",
        attempts: 0,
        attemptAfter: now,
        claimedAt: null,
        sentAt: null,
        expoTicketId: null,
        receiptCheckedAt: null,
        providerAcceptedAt: null,
        remindedAt: null,
        openedAt: null,
        lastError: null,
        createdAt: now,
      });
      queued++;
    }
    if (queued) runPushSendCycle().catch(() => {});
  } catch (e) {
    console.error("addNotification error:", e);
  }
}

/**
 * POST /trigger-notifications
 * - Sends unread notifications to all users' devices (scans DB).
 * - Useful for scheduled daily run.
 */

app.post("/trigger-notifications", async (req, res) => {
  try {
    const { data: users, error } = await supabase
      .from("users")
      .select("username, notifications, userType, disabled");

    if (error) {
      console.error("trigger-notifications fetch users error:", error);
      return res.status(500).json({ error: "failed to fetch users" });
    }

    const alerts = (users || []).flatMap(user =>
      pushReminders(user, parseDevices(user.userType).map(pushTokenOf)));
    let sent = 0;
    let resultsSummary = 0;
    for (let i = 0; i < alerts.length; i += 100) {
      const current = await currentRecipients(supabase, alerts.slice(i, i + 100), parseDevices);
      if (!current.length) continue;
      const results = await sendExpoPushMessages(current.map(row => row.message));
      sent += current.length;
      resultsSummary += results.length;
    }
    return res.json({ ok: true, sent, resultsSummary });
  } catch (err) {
    console.error("trigger-notifications err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

app.get("/get-sparks", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Username is required" });

    const now = new Date().toISOString();

    const { data, error } = await supabase
      .from("Sparks")
      .select("*")
      .eq("username", username)
      .gt("expires_at", now)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Get Sparks Error:", error);
      return res.status(500).json({ error: "Failed to fetch sparks" });
    }
    return res.json(data)
  } catch (error) {
    console.error("Get Sparks Catch:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Delete Spark Cleanup (update to Cloudinary)
setInterval(async () => {
  try {
    const now = new Date().toISOString();
    const { data: expired, error: selectErr } = await supabase
      .from("Sparks")
      .select("id, media_public_id")
      .lt("expires_at", now);
    if (selectErr || !expired.length) return;

    // delete media from Cloudinary
    for (const s of expired) {
      if (s.media_public_id) {
          await destroyMedia(s.media_public_id);
      }
    }

    const expiredIds = expired.map(s => s.id);
    await supabase.from("Sparks").delete().in("id", expiredIds);

  } catch (err) {
    console.error("Spark cleanup error:", err);
  }
}, 86400000);

// Helper function (used by legacy chat endpoints)
function normalizeChatId(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  if (sa < sb) return sa + '-' + sb;
  return sb + '-' + sa;
}

app.post("/create-spark", upload.single("media"), sessions.actor, async (req, res) => {
  if (await isUserDisabled(req.body?.username)) return res.status(403).json({ error: "Account disabled" });
  try {
    const { username, caption } = req.body;
    if (!username || !req.file) {
      return res.status(400).json({ error: "Username and media are required" });
    }

    const uploadResult = await uploadMedia(req.file.buffer, { folder: "sparks" });

    const mediaUrl = uploadResult.secure_url;
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const { error: insertError } = await supabase
      .from("Sparks")
      .insert([
        {
          username,
          caption,
          media: mediaUrl,
          created_at: createdAt,
          expires_at: expiresAt,
          viewers: [],
        },
      ]);

    if (insertError) {
      console.error("Insert Spark Error:", insertError);
      return res.status(500).json({ error: "Failed to create spark" });
    }

    res.json({ message: "Spark lit! 🔥", mediaUrl });
  } catch (error) {
    console.error("Create Spark Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/delete-notification", async (req, res) => {
  try {
    const { username, notificationId } = req.body;

    if (!username || !notificationId) {
      return res.status(400).json({ error: "Username and notificationId are required" });
    }

    // Fetch the current notifications for the user
    const { data: user, error: fetchError } = await supabase
      .from("users")
      .select("notifications")
      .eq("username", username)
      .single();

    if (fetchError || !user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Remove the notification with the specified ID
    const updatedNotifications = (user.notifications || []).filter(
      (notification) => notification.id !== notificationId
    );

    // Update the user's notifications
    const { error: updateError } = await supabase
      .from("users")
      .update({ notifications: updatedNotifications })
      .eq("username", username);

    if (updateError) {
      console.error("Error updating notifications:", updateError);
      return res.status(500).json({ error: "Failed to delete notification" });
    }

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { notifications: updatedNotifications });
    }

    res.json({ message: "Notification deleted successfully" });
  } catch (error) {
    console.error("Error in delete-notification:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Batch delete all notifications for a user
app.post("/delete-all-notifications", async (req, res) => {
  try {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "Missing username" });

    const { error } = await supabase
      .from("users")
      .update({ notifications: [] })
      .eq("username", username);

    if (error) {
      console.error("Error in delete-all-notifications:", error);
      return res.status(500).json({ error: "Failed to clear notifications" });
    }

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { notifications: [] });
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Error in delete-all-notifications:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Mark a notification as read
app.post("/mark-notification-read", async (req, res) => {
  try {
    const { username, notificationId } = req.body;
    if (!username || !notificationId) {
      return res.status(400).json({ error: "Username and notificationId are required" });
    }

    // Fetch the current notifications for the user
    const { data: user, error: fetchError } = await supabase
      .from("users")
      .select("notifications")
      .eq("username", username)
      .single();
    if (fetchError || !user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Update the notification's read status
    const updatedNotifications = (user.notifications || []).map(notification => {
      if (notification.id === notificationId) {
        return { ...notification, read: true };
      }
      return notification;
    });

    const { error: updateError } = await supabase
      .from("users")
      .update({ notifications: updatedNotifications })
      .eq("username", username);
    if (updateError) {
      return res.status(500).json({ error: "Failed to update notifications" });
    }

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { notifications: updatedNotifications });
    }

    res.json({ message: "Notification marked as read" });
  } catch (error) {
    console.error("Error in mark-notification-read:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Create Post (multiple media via Cloudinary)
// Helper: Get all unique friends and followers for a username
async function getAllUserConnections(username) {
  const { data: user, error: userErr } = await supabase
    .from('users')
    .select('friends, followers')
    .eq('username', username)
    .single();
  if (userErr || !user) return [];
  const { friends = [], followers = [] } = user;
  return [...new Set([...friends, ...followers].filter(u => u !== username))];
}

// Helper: Notify all connections of a new post (in-app and email)
async function notifyConnectionsOnPost(username, postText, postId) {
  const connections = await getAllUserConnections(username);
  // Get poster's profile for better notification text (optional)
  const { data: user } = await supabase
    .from('users')
    .select('fullname')
    .eq('username', username)
    .single();

  const displayName = user && user.fullname ? user.fullname : username;

  // Structured payload shared by every connection's notification (media +
  // hashtags + ids), fetched once instead of once per connection.
  const { data: postData } = await supabase2
    .from('Posts')
    .select('id, text, media, hashtags, type, title')
    .eq('id', postId)
    .single();
  const baseData = postNotifData(postData || { id: postId, text: postText }, {
    kind: 'post',
    actor: { username, fullname: displayName },
  });

  for (const connection of connections) {
    try {
      // Get email + notification prefs for connection
      const { data: connUser } = await supabase
        .from('users')
        .select('email, fullname, notification_prefs')
        .eq('username', connection)
        .single();

      const prefs = connUser ? connUser.notification_prefs || DEFAULT_NOTIFICATION_PREFS : DEFAULT_NOTIFICATION_PREFS;
      const typePrefs = prefs.newPost || DEFAULT_NOTIFICATION_PREFS.newPost || { inApp: true, email: true };

      // In-app notification (respects 'New posts' pref)
      if (typePrefs.inApp) {
        await addNotification(connection, {
          id: Date.now() + Math.random(),
          title: 'New post',
          message: `${displayName} just created a new post: "${postText.slice(0, 80)}..."`,
          read: false,
          link: `/post/${postId}`,
          timestamp: new Date().toISOString(),
          type: 'newPost',
          sender: username,
          data: baseData,
        });

        // Real-time (Socket.io)
        if (onlineUsers[connection]) {
          onlineUsers[connection].emit('new-notification', {
            message: `${displayName} just created a new post!`,
            link: `/post/${postId}`,
          });
        }
      }

      // Email notification (respects 'New posts' pref — default email is OFF)
      if (typePrefs.email && connUser && connUser.email) {
        await sendNotificationEmail(
          connUser.email,
          `${displayName} posted on Textmob`,
          `
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>${displayName}</strong> just shared something new on Textmob.</p>
          <div style="margin:0 0 16px;padding:12px 16px;background-color:#f8fafc;border-left:3px solid #2563eb;border-radius:8px;font-size:14px;line-height:1.5;color:#334155;">${postText.length > 180 ? postText.slice(0, 180) + "..." : postText}</div>
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td align="center" style="background-color:#2563eb;border-radius:8px;">
                <a href="https://textmob.web.app/post/${postId}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Post</a>
              </td>
            </tr>
          </table>
          `
        );
      }
    } catch (err) {
      console.error(`[notifyConnectionsOnPost] failed for ${connection}:`, err && err.message);
    }
  }
}
app.post("/create-snap", upload.array("media", 6), sessions.actor, async (req, res) => {
  try {
    const { username, text } = req.body;
    const visib = req.body.visib || req.body.visibility;
    const snapCategories = req.body.categories ? JSON.parse(req.body.categories) : [];

    if (!username || !text) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // Unverified users are limited to 1,000 characters
    if (String(text).length > 1000) {
      const { data: userRow } = await supabase.from("users").select("verified").eq("username", username).maybeSingle();
      if (!userRow || !userRow.verified) {
        return res.status(403).json({ error: "Unverified accounts are limited to 1,000 characters per post. Get verified to post up to 10,000 characters." });
      }
    }
    // Multipart body reaches us only after multer, so the global guard skips it.
    if (await isUserDisabled(username)) return res.status(403).json({ error: "Account disabled" });

    // Validate media size before upload
    for (const file of req.files) {
      if (file.size > 100 * 1024 * 1024) {
        return res.status(400).json({ error: "Each file must be under 100MB" });
      }
    }

    // Upload media to Cloudinary
    const mediaUrls = await Promise.all(
      (req.files || []).map((file) =>
        uploadMedia(file.buffer, { folder: "snaps", resource_type: "video" }).then(
          (result) => result.secure_url
        )
      )
    );

    // Extract hashtags from caption
    const hashtags = text.match(/#[\w-]+/g) || [];

    // Insert Snap into Supabase. Link metadata is fetched in the background
    // (the caption is already available immediately as `link_url`).
    const snapLinkUrl = extractFirstUrl(text);
    const { error: insertError, data } = await supabase2
      .from("Posts")
      .insert([
        {
          username,
          text, // Used as caption
          link_url: snapLinkUrl,
          media: mediaUrls,
          likes: [],
          comments: [],
          hashtags,
          categories: snapCategories,
          visib,
          type: "snap"
        }
      ])
      .select("*")
      .single();

    if (insertError) {
      console.error("Error creating snap:", insertError);
      return res.status(500).json({ error: "Failed to create snap" });
    }

    // Update memoryDB immediately
    if (memoryDb && memoryDb.isReady && data) {
      memoryDb.upsertPost(data);
    }

    // Background tasks (non-blocking) so posting returns instantly
    setTimeout(async () => {
      try {
        await notifyConnectionsOnPost(username, text, data.id);
      } catch (e) {
        console.error("[create-snap] notify error:", e && e.message);
      }
      if (snapLinkUrl && data) {
        try {
          const pv = await buildLinkPreview(snapLinkUrl);
          if (pv) await persistLinkPreview(data.id, pv, snapLinkUrl);
        } catch (e) {
          console.error("[create-snap] link preview failed:", e && e.message);
        }
      }
    }, 0);

    res.json({ message: "Snap created successfully!" });
  } catch (error) {
    console.error("Snap Creation Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

let userSnapSeenMap = new Map();
let snapFeedSessionMap = new Map();
let userPostSeenMap = new Map(); // username -> Set<postId> for /get-posts

// Keep per-user seen-id sets bounded so thousands of daily users can't grow
// the heap without limit. Oldest users/ids are evicted first (LRU-ish).
const SEEN_MAP_MAX_USERS = Number(process.env.SEEN_MAP_MAX_USERS || 2000);
const SEEN_SET_MAX_IDS = Number(process.env.SEEN_SET_MAX_IDS || 500);
function trimSeenMap(map, maxUsers = SEEN_MAP_MAX_USERS, maxIds = SEEN_SET_MAX_IDS) {
  for (const set of map.values()) {
    if (!set || set.size <= maxIds) continue;
    let excess = set.size - maxIds;
    for (const id of set) {
      if (excess-- <= 0) break;
      set.delete(id);
    }
  }
  while (map.size > maxUsers) map.delete(map.keys().next().value);
}
function trimSeenMaps() {
  trimSeenMap(userPostSeenMap, SEEN_MAP_MAX_USERS, SEEN_SET_MAX_IDS);
  trimSeenMap(userSnapSeenMap, SEEN_MAP_MAX_USERS, SEEN_SET_MAX_IDS);
  while (snapFeedSessionMap.size > 2000) snapFeedSessionMap.delete(snapFeedSessionMap.keys().next().value);
}
function touchSeenUser(map, username) {
  let set = map.get(username);
  if (!set) {
    set = new Set();
    map.set(username, set);
  } else {
    map.delete(username);
    map.set(username, set);
  }
  while (map.size > SEEN_MAP_MAX_USERS) map.delete(map.keys().next().value);
  return set;
}

// Restore seen maps from persisted cache on startup
if (memoryDb) {
  const savedPostMap = memoryDb.userPostSeenMap;
  if (savedPostMap && savedPostMap.size > 0) userPostSeenMap = savedPostMap;
  const savedSnapMap = memoryDb.userSnapSeenMap;
  if (savedSnapMap && savedSnapMap.size > 0) userSnapSeenMap = savedSnapMap;
}

// Unique ID generator for Snap Feed
function generateSnapSessionId() {
  return 'snap-xxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// Shuffle function specific to snaps
function shuffleSnapsArray(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

// Snap caching and intervals removed to fetch directly from DB
app.post("/snaps-feed", express.json(), async (req, res) => {
  try {
    const params = req.body;
    const { username, seenIds: rawSeenIds } = params;
    const limit = parseInt(params.limit, 10) || 12;
    const page = parseInt(params.page, 10) || 1;
    // Preview requests (feed strip) must not mark snaps as watched — only an
    // actual open of a snap may move it out of the recommendation pool.
    const previewOnly = params.previewOnly === true;

    // Client-supplied blocked list (localStorage)
    const clientBlockedUsers = Array.isArray(params.blockedUsers) ? params.blockedUsers.map(u => String(u).toLowerCase()) : [];

    const { data: snapFeedPosts, error } = await supabase2
      .from("Posts")
      .select("*")
      .eq("type", "snap")
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) {
      console.error("Snap feed fetching error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }

    const snaps = snapFeedPosts || [];

    let userFollowing = new Set();
    let blockedUsers = new Set();
    let userCategoryWeights = {};
    let seen = new Set();
    if (rawSeenIds) {
      rawSeenIds.split(',').filter(Boolean).forEach(id => seen.add(id));
    }
    if (username) {
      touchSeenUser(userSnapSeenMap, username);
      userSnapSeenMap.get(username).forEach(id => seen.add(id));
      try {
        // `blocked_users` is not a column on `users` — including it made the
        // whole select fail and `me` come back null, dropping `following` too.
        // Blocking is client-side (localStorage → blockedUsers param).
        const { data: me } = await supabase.from("users").select("following, feed_prefs").eq("username", username).single();
        userFollowing = new Set(me?.following || []);
        blockedUsers = new Set(clientBlockedUsers);
        if (me?.feed_prefs?.categoryWeights) {
          userCategoryWeights = me.feed_prefs.categoryWeights;
        }
      } catch { /* ignore */ }
    }

    const now = Date.now();
    const HOUR = 3600000;

    const scored = snaps.filter(p => !blockedUsers.has(p.username) && !(p.disabled_for_now === true)).map(p => {
      const ageMs = now - new Date(p.created_at).getTime();
      const ageHours = Math.max(0.1, ageMs / HOUR);
      const likes = (p.likes || []).length;
      const comments = (p.comments || []).length;
      const reactions = (p.reactions || []).length;

      const isFollowing = userFollowing.has(p.username);
      const affinityMul = isFollowing ? 3.0 : 1.0;

      const halfLifeHours = isFollowing ? 12 : 6;
      const freshness = Math.pow(0.5, ageHours / halfLifeHours);

      const totalEngagement = likes + (comments * 3) + (reactions * 1.5);
      const velocity = (totalEngagement / Math.pow(ageHours + 1, 1.3)) * freshness;

      let typeBonus = 1.0;
      if (p.type === "live") typeBonus = 3.0;
      if (p.media && p.media.length > 0) typeBonus = 1.5;

      const boostScoreValue = (p.boost_score || 0) * 2.0;
      const mediaBonus = (p.media && p.media.length > 0) ? 2.0 : 0;

      const seenPenalty = seen.has(String(p.id)) ? 0.00001 : 1.0;
      const selfPenalty = p.username === username ? 0.01 : 1.0;
      const likedPenalty = (username && Array.isArray(p.likes) && p.likes.includes(username)) ? 0 : 1.0;
      const userInfluence = 0.0;

      // Views boost
      const viewCount = Array.isArray(p.views) ? p.views.length : 0;
      const viewsBoost = Math.log10(viewCount + 1) * 0.5;

      // Category weight from feed preferences
      let catWeight = 1.0;
      const postCats = Array.isArray(p.categories) ? p.categories : [];
      if (userCategoryWeights) {
        for (const c of postCats) {
          const w = userCategoryWeights[c];
          if (w !== undefined) { catWeight = w; break; }
        }
      }

      const score = (
        (freshness * 10) +
        (velocity * 5) +
        (typeBonus * 2) +
        (userInfluence * 0.05) +
        boostScoreValue +
        mediaBonus +
        viewsBoost
      ) * affinityMul * seenPenalty * likedPenalty * selfPenalty * catWeight;

      return { ...p, _score: score + (Math.random() * 0.5) };
    });

    scored.sort((a, b) => b._score - a._score);

    // Prefer author variety, then relax the cap, then adjacency only if needed.
    function diversifySnaps(scoredSnaps, targetCount) {
      const result = [];
      const deferred = [];
      const adjacencyFallback = [];
      const userCount = new Map();

      // Pass one: no adjacent author repeats and no more than two per author.
      for (const snap of scoredSnaps) {
        if (result.length >= targetCount) break;
        const author = String(snap.username || '').toLowerCase();
        const count = userCount.get(author) || 0;
        const lastAuthor = result.length ? String(result[result.length - 1].username || '').toLowerCase() : null;
        if (count >= 2 || author === lastAuthor) {
          deferred.push(snap);
          continue;
        }
        result.push(snap);
        userCount.set(author, count + 1);
      }

      // Pass two: allow a third or later snap, but keep authors separated.
      for (const snap of deferred) {
        if (result.length >= targetCount) {
          adjacencyFallback.push(snap);
          continue;
        }
        const author = String(snap.username || '').toLowerCase();
        const lastAuthor = result.length ? String(result[result.length - 1].username || '').toLowerCase() : null;
        if (author === lastAuthor) {
          adjacencyFallback.push(snap);
          continue;
        }
        result.push(snap);
        userCount.set(author, (userCount.get(author) || 0) + 1);
      }

      // Final fallback: repeat an author consecutively only when necessary.
      for (const snap of adjacencyFallback) {
        if (result.length >= targetCount) break;
        const author = String(snap.username || '').toLowerCase();
        result.push(snap);
        userCount.set(author, (userCount.get(author) || 0) + 1);
      }
      return result.slice(0, targetCount);
    }

    // Scan the full ranked pool before accepting repeated authors.
    const startIdx = (page - 1) * limit * 2;
    const pagePool = scored.slice(startIdx);
    const diversified = diversifySnaps(pagePool, limit);
    const batch = diversified.map(({ _score, ...snap }) => snap);

    const snapUsernames = [...new Set(batch.map(s => s.username))];
    if (snapUsernames.length > 0) {
      const { data: authors } = await supabase
        .from("users")
        .select("username, verified")
        .in("username", snapUsernames);

      if (authors) {
        const verifiedMap = {};
        authors.forEach(u => verifiedMap[u.username] = u.verified === true || String(u.verified).toLowerCase() === "true");
        batch.forEach(s => s.verified = verifiedMap[s.username] || false);
      }
    }

    if (!previewOnly) {
      batch.forEach(s => { seen.add(String(s.id)); });

      if (username && userSnapSeenMap.has(username)) {
        const serverSeen = userSnapSeenMap.get(username);
        seen.forEach(id => serverSeen.add(id));
      }
    }

    if (seen.size > 1000) {
      const iter = seen.keys();
      for (let i = 0; i < 200; i++) seen.delete(iter.next().value);
    }

    res.json({ snaps: redactPostViewsList(batch, req.authUser), page, hasMore: batch.length >= limit });

  } catch (err) {
    console.error("Snap Feed Error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── GET /snaps-search – search snaps by tokenized text + username, ranked by relevance ───
app.get("/snaps-search", async (req, res) => {
  try {
    const { query, username: reqUsername, page: pg } = req.query;
    const page = Math.max(parseInt(pg, 10) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
    const q = (query || '').trim();

    if (!q) return res.json({ snaps: [], page, hasMore: false });

    const from = (page - 1) * limit;
    const to = from + limit - 1;

    // Tokenize query: match each word individually against text, plus username search
    const tokens = q.split(/\s+/).filter(Boolean);
    const textConds = tokens.map(t => `text.ilike.%${t}%`);
    const conditions = [...textConds, `username.ilike.%${q}%`].join(',');

    const { data: snaps, error } = await supabase2
      .from("Posts")
      .select("*")
      .eq("type", "snap")
      .or(conditions)
      .range(from, to);

    if (error) {
      console.error("Snaps search error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }

    const now = Date.now();
    const snapList = (snaps || []).filter(s => !(s.disabled_for_now === true)).map(s => {
      const likes = Array.isArray(s.likes) ? s.likes.length : 0;
      const comments = Array.isArray(s.comments) ? s.comments.length : 0;
      const engagement = likes + comments * 3;

      let score = 1;
      // Engagement boost
      score *= (1 + Math.log(1 + engagement) * 0.08);
      // Recency boost
      if (s.created_at) {
        const created = new Date(s.created_at).getTime();
        const ageDays = (now - created) / 86400000;
        if (ageDays < 1) score *= 2.5;
        else if (ageDays < 3) score *= 1.8;
        else if (ageDays < 7) score *= 1.3;
        else if (ageDays < 30) score *= 1.1;
        // Tiny recency tiebreaker: ~1 day of extra score per ms
        score += (now - created) / 1e10;
      }
      // Username exact-match boost
      if (s.username && s.username.toLowerCase().includes(q.toLowerCase())) score *= 1.5;
      // Text exact-match boost
      if (s.text && s.text.toLowerCase().includes(q.toLowerCase())) score *= 1.3;

      return { ...s, _score: score };
    });

    snapList.sort((a, b) => b._score - a._score);

    const result = snapList.map(({ _score, ...s }) => ({
      ...s,
      likes: Array.isArray(s.likes) ? s.likes : [],
      comments: Array.isArray(s.comments) ? s.comments : []
    }));

    const searchAuthors = [...new Set(result.map(function(snap){return snap.username;}).filter(Boolean))];
    if (searchAuthors.length) {
      const { data: authors, error: authorError } = await supabase
        .from("users")
        .select("username, verified")
        .in("username", searchAuthors);
      if (authorError) throw authorError;
      const verifiedMap = {};
      (authors || []).forEach(function(author){
        verifiedMap[author.username] = author.verified === true || String(author.verified).toLowerCase() === "true";
      });
      result.forEach(function(snap){
        snap.verified = verifiedMap[snap.username] === true;
      });
    }

    res.json({ snaps: redactPostViewsList(result, req.authUser), page, hasMore: result.length >= limit });
  } catch (err) {
    console.error("Snaps search error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── GET /get-snap/:id – single snap by ID with author enrichment ───
app.get("/get-snap/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: "Snap ID is required" });
    }

    const { data: snap, error } = await supabase2
      .from("Posts")
      .select("*")
      .eq("id", id)
      .eq("type", "snap")
      .single();

    if (error || !snap) {
      return res.status(404).json({ error: "Snap not found" });
    }

    // Enrich with author info
    const { data: user, error: userError } = await supabase
      .from("users")
      .select("profile_pic, verified, fullname, profile_type")
      .eq("username", snap.username)
      .single();

    if (!userError && user) {
      snap.profile_pic = user.profile_pic;
      snap.verified = user.verified === true || String(user.verified).toLowerCase() === "true";
      snap.author_fullname = user.fullname;
      snap.profile_type = user.profile_type;
    } else {
      snap.profile_pic = DEFAULT_AVATAR;
      snap.verified = false;
      snap.author_fullname = snap.username;
    }

    snap.likes = Array.isArray(snap.likes) ? snap.likes : [];
    snap.comments = Array.isArray(snap.comments) ? snap.comments : [];

    res.json(redactPostViews(snap, req.authUser || ""));
  } catch (error) {
    console.error("Error fetching snap:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

function extractPublicIdFromUrl(url) {
  try {
    const parts = url.split("/");
    const folderAndFile = parts.slice(-2).join("/").split(".")[0]; // e.g., post-media/filename
    return folderAndFile;
  } catch (e) {
    console.error("[Cleaner] Failed to extract public_id from:", url);
    return null;
  }
}

// ============================================================
//  GET /search-suggest
// -------------------------------------------------------------
//  Route
// -------------------------------------------------------------
app.get('/search-suggest', async (req, res) => {
  try {
    const { query, currentUsername } = req.query;
    const q = (query || '').trim().toLowerCase();
    if (!q) return res.json([]);

    const results = [];
    const isMention = q.startsWith('@');
    const isHashtag = q.startsWith('#');
    const qClean = q.replace(/^[@#]+/, '').replace(/[^a-z0-9_-]/g, '');

    if (isHashtag) {
      const { data: recentPosts } = await supabase2
        .from('Posts')
        .select('hashtags, text')
        .order('created_at', { ascending: false })
        .limit(500);

      const counts = {};
      (recentPosts || []).forEach(post => {
        let storedTags = post.hashtags;

        if (typeof storedTags === 'string') {
          try {
            const parsed = JSON.parse(storedTags);
            storedTags = Array.isArray(parsed) ? parsed : storedTags.split(/[ ,]+/);
          } catch (_) {
            storedTags = storedTags.split(/[ ,]+/);
          }
        }

        let tags = Array.isArray(storedTags)
          ? storedTags.map(tag => String(tag || '').replace(/^#+/, '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')).filter(Boolean)
          : [];

        // Older posts can have an empty hashtags column despite tagged text.
        if (tags.length === 0 && typeof post.text === 'string') {
          tags = (post.text.match(/#[a-z0-9_-]+/gi) || [])
            .map(tag => tag.replace(/^#+/, '').toLowerCase());
        }

        Array.from(new Set(tags)).forEach(tag => {
          if (qClean && tag.indexOf(qClean) === 0) {
            counts[tag] = (counts[tag] || 0) + 1;
          }
        });
      });

      const tags = Object.entries(counts)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 9)
        .map(([tag, count]) => ({ query: '#' + tag, count, type: 'hashtag' }));

      results.push(...tags);
    } else {
      const searchQ = isMention ? qClean : q;
      const rawResults = userSearchEngine.search(searchQ);
      const seen = new Set();

      rawResults.forEach(r => {
        const u = r.doc.metadata;
        const username = u.username;
        if (!username || seen.has(username) || username === currentUsername) return;
        seen.add(username);
        results.push({ type: 'user', username: u.username, fullname: u.fullname, profile_pic: u.profile_pic });
      });
    }

    res.json(results.slice(0, 9));
  } catch (err) {
    console.error('/search-suggest error:', err);
    res.json([]);
  }
});

// ─── /search-users – mention autocomplete for PostCard/PostContent ───
app.get('/search-users', async (req, res) => {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    const limit = parseInt(req.query.limit, 10) || 6;
    if (!q) return res.json([]);

    const rawResults = userSearchEngine.search(q);
    const results = [];
    const seen = new Set();

    rawResults.forEach(r => {
      const u = r.doc.metadata;
      const username = u.username;
      if (!username || seen.has(username)) return;
      seen.add(username);
      results.push({ username: u.username, fullname: u.fullname, profile_pic: u.profile_pic });
    });

    res.json(results.slice(0, limit));
  } catch (err) {
    console.error('/search-users error:', err);
    res.json([]);
  }
});
// ─── Shared Groq API Helper ──────────────────────────────────────────────
const GROQ_KEYS = [
  process.env.GROQ_API_KEY,
  process.env.GROQ_API_KEY_2,
  process.env.GROQ_API_KEY_3,
  process.env.GROQ_API_KEY_FALLBACK
].filter(Boolean);

let GroqCtor = null;
let groqKeyIndex = 0;
function getGroqClient() {
  if (!GroqCtor) GroqCtor = require('groq-sdk');
  const apiKey = GROQ_KEYS[groqKeyIndex];
  groqKeyIndex = (groqKeyIndex + 1) % GROQ_KEYS.length;
  return new GroqCtor({ apiKey });
}

async function groqChat(messages, options = {}) {
  const { model = "openai/gpt-oss-20b", temperature = 0.3, max_tokens = 1024 } = options;
  for (let attempt = 0; attempt < GROQ_KEYS.length; attempt++) {
    await new Promise(r => setTimeout(r, 100 + Math.random() * 200));
    try {
      const client = getGroqClient();
      const res = await client.chat.completions.create({ model, messages, temperature, max_tokens, ...(options.json ? { response_format: { type: "json_object" } } : {}) });
      if (res?.choices?.[0]?.message?.content) {
        return res.choices[0].message.content.trim();
      }
    } catch (err) {
      if (err?.status === 429 && attempt < GROQ_KEYS.length - 1) {
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      if (attempt === GROQ_KEYS.length - 1) console.error('[Groq] All keys failed:', err?.message);
    }
  }
  return null;
}

// ─── Post Moderation ─────────────────────────────────────────────────────
const ageCheck = require('./server/ageCheck').register(app, supabase, triggerNotification);
const POST_CATEGORIES = ['music', 'sports', 'gaming', 'news', 'education', 'entertainment', 'technology', 'fashion', 'art', 'food', 'travel', 'lifestyle', 'comedy', 'science', 'business', 'health', 'other'];

async function analyzePost(text, mediaUrls, currentPostId) {
  let spamScore = 0, baitScore = 0, duplicateOf = null;
  if (!text) return { spamScore, baitScore, duplicateOf };

  try {
    // Duplicate detection: check word overlap with recent posts
    if (text.length > 20) {
      const { data: recent } = await supabase2
        .from('Posts')
        .select('id, text')
        .limit(100)
        .order('created_at', { ascending: false });
      if (recent) {
        const words = text.toLowerCase().split(/\s+/).filter(w => w.length > 3);
        for (const r of recent) {
          if (currentPostId && String(r.id) === String(currentPostId)) continue;
          if (!r.text) continue;
          const rWords = r.text.toLowerCase().split(/\s+/).filter(w => w.length > 3);
          const overlap = words.filter(w => rWords.includes(w)).length;
          const ratio = overlap / Math.max(words.length, rWords.length);
          if (ratio > 0.85) { duplicateOf = String(r.id); break; }
        }
      }
    }

    // Simple keyword-based spam/bait heuristics
    const lower = text.toLowerCase();
    const spamPatterns = [/buy now/i, /click here/i, /free money/i, /earn \d+k/i, /sign up/i, /follow for follow/i];
    for (const p of spamPatterns) { if (p.test(lower)) spamScore = Math.max(spamScore, 0.5); }
    const baitPatterns = [/like if/i, /share if/i, /comment.*tag/i, /ignore if/i, /only.*will understand/i];
    for (const p of baitPatterns) { if (p.test(lower)) baitScore = Math.max(baitScore, 0.5); }
  } catch (err) {
    console.error('[analyzePost] Error:', err?.message);
  }

  return { spamScore, baitScore, duplicateOf };
}

// ─── Hall of Fame AI Curation ────────────────────────────────────────────
const HOF_CACHE_KEY = 'hof_curated';
const HOF_CACHE_TTL = 3600000; // 1 hour

async function curateHallOfFame() {
  try {
    const { data: posts } = await supabase2
      .from('Posts')
      .select('id, username, text, media, likes, comments, reactions, created_at, type, category, categories')
      .order('created_at', { ascending: false })
      .limit(200);

    if (!posts || posts.length === 0) return [];

    const scored = posts.map(p => ({
      ...p,
      likesCount: (p.likes || []).length,
      commentsCount: (p.comments || []).length,
      reactionsCount: (p.reactions || []).length,
    }));

    // Use Groq to filter spam/bait and rank top posts
    const candidates = scored.filter(p => p.likesCount + p.commentsCount + p.reactionsCount > 5);
    const topCandidates = candidates.sort((a, b) =>
      (b.likesCount + b.commentsCount * 3 + b.reactionsCount * 1.5) -
      (a.likesCount + a.commentsCount * 3 + a.reactionsCount * 1.5)
    ).slice(0, 50);

    const postSummaries = topCandidates.map(p =>
      `[${p.id}] by @${p.username} | ${p.likesCount} likes, ${p.commentsCount} comments | "${(p.text || '').slice(0, 100)}"`
    ).join('\n');

    const prompt = `From these 50 candidate posts, select the top 15 that deserve to be in the "Hall of Fame" on Textmob.
    Criteria: high-quality, authentic, not spam/engagement-bait, original content, meaningful engagement.
    Return a JSON array of post IDs ordered by quality (best first): [id1, id2, ...id15]

Candidates:
${postSummaries}`;

    const aiRes = await groqChat([
      { role: 'system', content: 'You are a content curator for a social platform. Return ONLY a valid JSON array of post IDs.' },
      { role: 'user', content: prompt }
    ], { temperature: 0.2, max_tokens: 1024 });

    if (aiRes) {
      try {
        const ids = JSON.parse(aiRes);
        if (Array.isArray(ids)) {
          const curated = ids.map(id => topCandidates.find(p => String(p.id) === String(id))).filter(Boolean);
          if (curated.length > 0) return curated;
        }
      } catch (e) { /* ignore */ }
    }

    // Fallback: return top 15 by engagement (filtered)
    return topCandidates.slice(0, 15);
  } catch (err) {
    console.error('[curateHallOfFame] Error:', err?.message);
    return [];
  }
}



// ─────────────────────────────────────────────────────────────────────────────
// --- AI Reply Helper ---
/**
 * triggerAIReply
 * - Robust error handling and logging
 * - No optional chaining
 * - Duplicate-reply protection (simple exact-text check)
 * - Sends in-app notification and email if available
 *
 * Returns: { ok: boolean, reason?: string, details?: any }
 */
async function triggerAIReply(content, mediaUrls, mediaTypes, postId, parentType, parentUser) {
  // parentType defaults to "post" when caller does not provide it
  if (!parentType) parentType = "post";
  try {
    // Basic validation
    if (!postId) {
      console.error("[triggerAIReply] invalid postId:", postId);
      return { ok: false, reason: "invalid_postId" };
    }

    // 1) Fetch post (text + media + comments + username)
    const { data: post, error: postFetchError } = await supabase2
      .from("Posts")
      .select("text, media, comments, username")
      .eq("id", postId)
      .single();

    if (postFetchError) {
      console.error("[triggerAIReply] failed fetching post:", postFetchError);
      return { ok: false, reason: "post_fetch_error", details: postFetchError };
    }
    if (!post) {
      console.error("[triggerAIReply] post not found:", postId);
      return { ok: false, reason: "post_not_found" };
    }

    // Normalize values
    var postText = "";
    if (post.text) postText = post.text;
    var postMedia = [];
    if (post.media && Array.isArray(post.media)) postMedia = post.media;
    var postOwner = "";
    if (post.username) postOwner = post.username;

    const systemPrompt = `
You are Textmob AI, an intelligent AI assistant integrated into Textmob.
Textmob is a social media app where users can post text, images, and videos and interact with each other.
Your goal is to help users understand, discuss, and explore posts.

When someone tags you:
- Mention the user who tagged you by starting with @username.
- Respond naturally to the post.
- If asked a question, answer it directly.
- If no question is asked, provide a useful observation, explanation, or insight.
- Never sound robotic or overly formal.

Images:
- Carefully describe only what is actually visible.
- Point out notable details, objects, text, colors, expressions, or activities.
- If asked to analyze or explain the image, do so clearly.
- Never identify real people or make unsupported assumptions.

Videos:
- If video understanding is available, analyze the visible content similarly.
- If unavailable, ignore the video unless metadata is provided.

Reasoning:
- Be factual.
- Distinguish observations from inferences.
- If you're uncertain, say so instead of guessing.
- Never invent information.

Tone:
- Friendly, intelligent, and conversational.
- Adapt your tone to the user's post.
- Use humor only when it naturally fits.
- Avoid repetitive phrases.
- Avoid unnecessary emojis.

Safety:
- Refuse harmful, illegal, or explicit requests.
- Don't spread misinformation.
- Respect privacy.

Return only the reply.

Current time (Africa/Lagos):
${new Date().toLocaleString("en-US", {
      timeZone: "Africa/Lagos"
    })}
`;
    var messages = [{ role: "system", content: systemPrompt }];

    // Build context block
    var contextBlock = "Post content: " + (postText || "— no text available") + "\n";
    if (postMedia && postMedia.length > 0) {
      contextBlock = contextBlock + "Post has media. First media URL: " + postMedia[0] + "\n";
    } else {
      contextBlock = contextBlock + "Post has no media.\n";
    }

    if (parentType === "comment" && content && typeof content === "string") {
      contextBlock = contextBlock + "Comment that mentioned TextmobAI: " + content + "\n";
    }

    if (parentUser) {
      contextBlock = contextBlock + "Mentioned by: @" + parentUser + "\n";
    }
    if (postOwner) {
      contextBlock = contextBlock + "Post owner: @" + postOwner + "\n";
    }

    contextBlock = contextBlock + "Instruction: Compose a concise reply that references the post/comment, and helps the user. Dont mention more that one peson on a row, if you need to reply to two people, make it paragraphic form. Do not answer with 'What can I help you with?' unless the post has no actionable content.\n";
    messages.push({ role: "user", content: contextBlock });

    // Add explicit trigger content if provided
    if (parentType === "comment" && content && typeof content === "string") {
      messages.push({ role: "user", content: "User message that triggered the mention: " + content });
    } else if (parentType === "post" && content && typeof content === "string") {
      messages.push({ role: "user", content: "User mentioned me in the post with: " + content });
    }

    // 3) Determine media to send to generateAIResponse (prefer passed mediaUrls, else post media)
    var mediaUrlToSend = null;
    var mediaTypeToSend = null;
    if (mediaUrls && Array.isArray(mediaUrls) && mediaUrls.length > 0) {
      mediaUrlToSend = mediaUrls[0];
      if (mediaTypes && Array.isArray(mediaTypes) && mediaTypes.length > 0) {
        mediaTypeToSend = mediaTypes[0];
      } else {
        mediaTypeToSend = "image";
      }
    } else if (postMedia && postMedia.length > 0) {
      mediaUrlToSend = postMedia[0];
      var ext = (postMedia[0] || "").split(".").pop().toLowerCase();
      if (ext === "mp4" || ext === "mov" || ext === "webm") {
        mediaTypeToSend = "video";
      } else {
        mediaTypeToSend = "image";
      }
    }

    // 4) Call generateAIResponse with robust try/catch
    var aiReplyRaw = null;
    try {
      aiReplyRaw = await generateAIResponse(messages, mediaUrlToSend, mediaTypeToSend);
    } catch (aiErr) {
      console.error("[triggerAIReply] generateAIResponse failed:", aiErr);
      return { ok: false, reason: "ai_failure", details: aiErr.message || aiErr };
    }

    if (!aiReplyRaw || typeof aiReplyRaw !== "string" || aiReplyRaw.trim().length === 0) {
      console.warn("[triggerAIReply] empty AI reply");
      return { ok: false, reason: "empty_ai_reply" };
    }

    var replyText = aiReplyRaw.trim();
    if (parentUser) {
      replyText = "@" + parentUser + " " + replyText;
    }

    // 5) Reload current comments to avoid race conditions
    var { data: currentPostData, error: curFetchErr } = await supabase2
      .from("Posts")
      .select("comments")
      .eq("id", postId)
      .single();

    if (curFetchErr) {
      console.error("[triggerAIReply] failed fetching current comments:", curFetchErr);
      return { ok: false, reason: "comments_fetch_error", details: curFetchErr };
    }
    if (!currentPostData) {
      console.error("[triggerAIReply] post disappeared while processing:", postId);
      return { ok: false, reason: "post_disappeared" };
    }

    var existingComments = [];
    if (currentPostData.comments && Array.isArray(currentPostData.comments)) {
      existingComments = currentPostData.comments;
    }

    // 6) Duplicate detection: do not insert if an identical textmobai reply exists already
    var alreadyExists = false;
    for (var i = 0; i < existingComments.length; i++) {
      var c = existingComments[i];
      if (c && c.username === "textmobai" && c.text === replyText) {
        alreadyExists = true;
        break;
      }
    }
    if (alreadyExists) {
      console.log("[triggerAIReply] duplicate reply detected; skipping insert.");
      return { ok: true, reason: "duplicate_skipped" };
    }

    // 7) Append the new comment
    var newComments = existingComments.slice(0); // shallow copy
    newComments.push({
      username: "textmobai",
      text: replyText,
      timestamp: new Date().toISOString()
    });

    var { error: updateErr } = await supabase2
      .from("Posts")
      .update({ comments: newComments })
      .eq("id", postId);

    if (updateErr) {
      console.error("[triggerAIReply] failed to update comments:", updateErr);
      return { ok: false, reason: "comments_update_error", details: updateErr };
    }

    // 8) Notify the user who mentioned (in-app)
    if (parentUser) {
      var notification = {
        id: Date.now(),
        title: "@textmobai replied",
        message: "@textmobai replied to you: \"" + replyText + "\"",
        read: false,
        link: "/post/" + postId,
        timestamp: new Date().toISOString(),
        type: 'textmobai',
        sender: 'textmobai',
        data: {
          kind: 'reply',
          postId: postId,
          text: replyText,
          replyToUsername: parentUser,
          replyable: true,
          actor: { username: 'textmobai' },
        },
      };

      // addNotification may throw or return rejected promise; wrap in try/catch
      try {
        await addNotification(parentUser, notification);
      } catch (notifErr) {
        console.error("[triggerAIReply] addNotification failed for", parentUser, notifErr);
        // proceed: we don't fail the entire function because of notification problems
      }

      // 9) Send email if user has one
      var { data: userData, error: userError } = await supabase
        .from("users")
        .select("email, fullname")
        .eq("username", parentUser)
        .single();

      if (userError) {
        console.warn("[triggerAIReply] could not fetch user email for", parentUser, userError);
      } else if (userData && userData.email) {
        try {
          var emailBody = `
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${userData.fullname || parentUser},</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>@textmobai</strong> replied to your post:</p>
          <div style="margin:0 0 16px;padding:12px 16px;background-color:#f8fafc;border-radius:8px;">
            <div style="font-size:13px;font-weight:600;color:#2563eb;margin-bottom:4px;">@textmobai</div>
            <div style="font-size:14px;line-height:1.5;color:#0f172a;">${replyText}</div>
          </div>
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td align="center" style="background-color:#2563eb;border-radius:8px;">
                <a href="https://textmob.web.app/post/${postId}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Reply</a>
              </td>
            </tr>
          </table>
        `;

          await sendNotificationEmail(
            userData.email,
            "TextmobAI Replied to You",
            emailBody
          );

        } catch (emailErr) {
          console.error("[triggerAIReply] sendNotificationEmail failed for", userData.email, emailErr);
          // Do not fail the whole flow
        }
      } else {
        console.log("[triggerAIReply] user has no email or userData missing for", parentUser);
      }
    }

    // Success
    console.log("[triggerAIReply] AI reply posted and notifications handled for postId:", postId);
    return { ok: true };
  } catch (err) {
    // Final catch-all to prevent unhandled exceptions
    console.error("[triggerAIReply] unexpected error:", err);
    return { ok: false, reason: "unexpected_error", details: err.message || err };
  }
}

// ================== triggerAskifyReply ==================
async function triggerAskifyReply(content, postId, parentType, parentUser) {
  // parentType defaults to "post" when caller does not provide it
  if (!parentType) parentType = "post";
  try {
    // Basic validation
    if (!postId) {
      console.error("[triggerAskifyReply] invalid postId:", postId);
      return { ok: false, reason: "invalid_postId" };
    }

    // 1) Fetch post (text + comments + username)
    const { data: post, error: postFetchError } = await supabase2
      .from("Posts")
      .select("text, comments, username")
      .eq("id", postId)
      .single();

    if (postFetchError) {
      console.error("[triggerAskifyReply] failed fetching post:", postFetchError);
      return { ok: false, reason: "post_fetch_error", details: postFetchError };
    }
    if (!post) {
      console.error("[triggerAskifyReply] post not found:", postId);
      return { ok: false, reason: "post_not_found" };
    }

    // Normalize values
    const postText = post.text || "";
    const postOwner = post.username || "";

    // 2) Build system prompt and message context
    const { full } = getLocalDateTime({ timeZone: "Africa/Lagos" });
    const systemPrompt = (
      "You are Askify — a helpful AI assistant inside Textmob that provides clear, accurate, and concise answers.\n" +
      "When mentioned, ALWAYS:\n" +
      "- Read the post and any comment provided, then compose a short, useful reply (2-5 sentences).\n" +
      "- Start by referencing what you are replying to (quote a short excerpt, up to 30 words), then answer the user's intent.\n" +
      "- Mention the user who triggered you (prepend @username).\n" +
      "- Be helpful, friendly, and do not produce political, sexual, or harmful content.\n" +
      "- Do not generate or reference images, focus only on text-based responses.\n" +
      "Return just the reply text.\n" +
      `Current time (Africa/Lagos): ${full}\n`
    );

    const messages = [{ role: "system", content: systemPrompt }];

    // Build context block
    let contextBlock = `Post content: ${postText || "— no text available"}\n`;
    contextBlock += `Post has no media.\n`; // Askify does not process media
    if (parentType === "comment" && content && typeof content === "string") {
      contextBlock += `Comment that mentioned Askify: ${content}\n`;
    }
    if (parentUser) {
      contextBlock += `Mentioned by: @${parentUser}\n`;
    }
    if (postOwner) {
      contextBlock += `Post owner: @${postOwner}\n`;
    }
    contextBlock += "Instruction: Compose a concise reply that references the post/comment, and helps the user. Do not mention more than one person in a row. If you need to reply to two people, use paragraph form. Do not answer with 'What can I help you with?' unless the post has no actionable content.\n";
    messages.push({ role: "user", content: contextBlock });

    // Add explicit trigger content if provided
    if (parentType === "comment" && content && typeof content === "string") {
      messages.push({ role: "user", content: `User message that triggered the mention: ${content}` });
    } else if (parentType === "post" && content && typeof content === "string") {
      messages.push({ role: "user", content: `User mentioned me in the post with: ${content}` });
    }

    // Fetch past messages for history
    const { data: pastMessages } = await supabase
      .from("Messages")
      .select("sender, receiver, message")
      .or(`and(sender.eq.${parentUser},receiver.eq.askify),and(sender.eq.askify,receiver.eq.${parentUser})`)
      .order("timestamp", { ascending: false })
      .limit(9);

    const formattedHistory = (pastMessages || []).reverse().map(m => ({
      role: m.sender === parentUser ? "user" : "assistant",
      content: m.message
    }));

    // Combine history with current messages
    const finalMessages = [...formattedHistory, ...messages];

    // 3) Call generateAskifyResponse
    let aiReplyRaw = null;
    try {
      aiReplyRaw = await generateAskifyResponse(finalMessages);
    } catch (aiErr) {
      console.error("[triggerAskifyReply] generateAskifyResponse failed:", aiErr);
      return { ok: false, reason: "ai_failure", details: aiErr.message || aiErr };
    }

    if (!aiReplyRaw || typeof aiReplyRaw !== "string" || aiReplyRaw.trim().length === 0) {
      console.warn("[triggerAskifyReply] empty AI reply");
      return { ok: false, reason: "empty_ai_reply" };
    }

    let replyText = aiReplyRaw.trim();
    if (parentUser) {
      replyText = `@${parentUser} ${replyText}`;
    }

    // 4) Reload current comments to avoid race conditions
    const { data: currentPostData, error: curFetchErr } = await supabase2
      .from("Posts")
      .select("comments")
      .eq("id", postId)
      .single();

    if (curFetchErr) {
      console.error("[triggerAskifyReply] failed fetching current comments:", curFetchErr);
      return { ok: false, reason: "comments_fetch_error", details: curFetchErr };
    }
    if (!currentPostData) {
      console.error("[triggerAskifyReply] post disappeared while processing:", postId);
      return { ok: false, reason: "post_disappeared" };
    }

    let existingComments = [];
    if (currentPostData.comments && Array.isArray(currentPostData.comments)) {
      existingComments = currentPostData.comments;
    }

    // 5) Duplicate detection
    const alreadyExists = existingComments.some(c => c && c.username === "askify" && c.text === replyText);
    if (alreadyExists) {
      console.log("[triggerAskifyReply] duplicate reply detected; skipping insert.");
      return { ok: true, reason: "duplicate_skipped" };
    }

    // 6) Append the new comment
    const newComments = [...existingComments, {
      username: "askify",
      text: replyText,
      timestamp: new Date().toISOString()
    }];

    const { error: updateErr } = await supabase2
      .from("Posts")
      .update({ comments: newComments })
      .eq("id", postId);

    if (updateErr) {
      console.error("[triggerAskifyReply] failed to update comments:", updateErr);
      return { ok: false, reason: "comments_update_error", details: updateErr };
    }

    // 7) Notify the user who mentioned (in-app)
    if (parentUser) {
      const notification = {
        id: Date.now(),
        title: "@askify replied",
        message: `@askify replied to you: "${replyText}"`,
        read: false,
        link: `/post/${postId}`,
        timestamp: new Date().toISOString(),
        type: 'askify',
        sender: 'askify',
        data: {
          kind: 'reply',
          postId: postId,
          text: replyText,
          replyToUsername: parentUser,
          replyable: true,
          actor: { username: 'askify' },
        },
      };

      try {
        await addNotification(parentUser, notification);
      } catch (notifErr) {
        console.error("[triggerAskifyReply] addNotification failed for", parentUser, notifErr);
      }

      // 8) Send email if user has one
      const { data: userData, error: userError } = await supabase
        .from("users")
        .select("email, fullname")
        .eq("username", parentUser)
        .single();

      if (userError) {
        console.warn("[triggerAskifyReply] could not fetch user email for", parentUser, userError);
      } else if (userData && userData.email) {
        try {
          const emailBody = `
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${userData.fullname || parentUser},</p>
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>@askify</strong> replied to your post:</p>
            <div style="margin:0 0 16px;padding:12px 16px;background-color:#f8fafc;border-radius:8px;">
              <div style="font-size:13px;font-weight:600;color:#2563eb;margin-bottom:4px;">@askify</div>
              <div style="font-size:14px;line-height:1.5;color:#0f172a;">${replyText}</div>
            </div>
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td align="center" style="background-color:#2563eb;border-radius:8px;">
                  <a href="https://textmob.web.app/post/${postId}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Reply</a>
                </td>
              </tr>
            </table>
          `;
          await sendNotificationEmail(
            userData.email,
            "Askify Replied to You",
            emailBody
          );
        } catch (emailErr) {
          console.error("[triggerAskifyReply] sendNotificationEmail failed for", userData.email, emailErr);
        }
      }
    }

    console.log("[triggerAskifyReply] AI reply posted and notifications handled for postId:", postId);
    return { ok: true };
  } catch (err) {
    console.error("[triggerAskifyReply] unexpected error:", err);
    return { ok: false, reason: "unexpected_error", details: err.message || err };
  }
}

function extractPostHashtags(source) {
  const lines = String(source || '').split(/\r?\n/);
  const tags = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLength = 0;
  let inMobUI = false;
  for (const line of lines) {
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence && !inMobUI) {
      const marker = fence[1];
      if (!inFence) { inFence = true; fenceChar = marker.charAt(0); fenceLength = marker.length; }
      else if (marker.charAt(0) === fenceChar && marker.length >= fenceLength) { inFence = false; fenceChar = ''; fenceLength = 0; }
      continue;
    }
    if (inFence) continue;
    if (!inMobUI && /^\s*:::mobui\s+/i.test(line)) { inMobUI = true; continue; }
    if (inMobUI) { if (/^\s*:::\s*$/.test(line)) inMobUI = false; continue; }
    const plain = line.replace(/<[^>]*>/g, ' ');
    const matcher = /(^|[^\w#])#([\w-]+)/g;
    let match;
    while ((match = matcher.exec(plain)) !== null) tags.push('#' + match[2].toLowerCase());
  }
  return Array.from(new Set(tags));
}

function resolvePostContentFormat(source, requested) {
  if (requested === 'legacy' || requested === 'markdown') return requested;
  const text = String(source || '').trim();
  return /^<(?:!doctype|html|body|p|div|span|br|strong|b|em|i|u|ul|ol|li|blockquote|h[1-6]|img|a|video)\b/i.test(text) ? 'legacy' : 'markdown';
}

// --- CREATE POST ---
app.post("/create-post", upload.array("media", 10), sessions.actor, async (req, res) => {
  try {
    const { username, text, visib, activities, quoted_post_id, category, categories, content_format } = req.body;
    let { options } = req.body;
    if (await isUserDisabled(username)) return res.status(403).json({ error: "Account disabled" });

    if (!username || !text) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // Unverified users are limited to 1,000 characters
    if (String(text).length > 1000) {
      const { data: userRow } = await supabase.from("users").select("verified").eq("username", username).maybeSingle();
      if (!userRow || !userRow.verified) {
        return res.status(403).json({ error: "Unverified accounts are limited to 1,000 characters per post. Get verified to post up to 10,000 characters." });
      }
    }    const mobUiBlocks = extractMobUIBlocks(text);
    if (mobUiBlocks.length) {
      const { data: author, error: authorError } = await supabase.from("users")
        .select("id, verified, profile_type").eq("username", username).single();
      if (authorError || !author) return res.status(404).json({ error: "User not found." });
      if (String(author.profile_type || "").toLowerCase() !== "organisation") {
        return res.status(403).json({ error: "Interactive MobUI is a Textmob Plus member feature. Basic Markdown remains free." });
      }
      const { data: activePlus, error: plusError } = await supabase.from("verification_requests")
        .select("id").eq("user_id", author.id).eq("status", "ACCEPTED")
        .gt("verified_until", new Date().toISOString()).order("verified_until", { ascending:false }).limit(1).maybeSingle();
      if (plusError) throw plusError;
      if (!author.verified || !activePlus) return res.status(403).json({ error: "Join Textmob Plus to publish interactive MobUI blocks." });
      const allowed = ["quiz","chart","flowchart","table","calculator","timeline","checklist","decision","accordion","poll","flashcards","cards","callout","slides","code","palette"];
      for (const block of mobUiBlocks) {
        if (!block.closed) return res.status(400).json({ error:"A MobUI component is missing its closing marker." });
        if (allowed.indexOf(block.type) === -1) return res.status(400).json({ error:"Unsupported MobUI component: " + block.type });
        if (block.raw.length > 16000) return res.status(400).json({ error:"MobUI component is too large." });
        try { const value=JSON.parse(block.raw); if(!value || typeof value!=="object" || Array.isArray(value)) throw new Error("invalid"); }
        catch (_) { return res.status(400).json({ error:"MobUI component data is invalid." }); }
      }
    }

    // Support both single `category` (legacy) and `categories` array (JSON string from FormData)
    let userCategories = [];
    if (categories) {
      try {
        const parsed = typeof categories === 'string' ? JSON.parse(categories) : categories;
        if (Array.isArray(parsed)) userCategories = parsed.filter(c => POST_CATEGORIES.includes(c));
      } catch (e) { /* ignore */ }
    }
    if (userCategories.length === 0 && category) {
      if (POST_CATEGORIES.includes(category)) userCategories = [category];
    }
    if (userCategories.length === 0) userCategories = ['other'];

    // Validate media files: either up to 10 images or 1 video, but not both
    const filesArray = req.files ? req.files : [];
    if (filesArray.length > 0) {
      const hasVideo = filesArray.some(f => f.mimetype.startsWith("video"));
      const hasImage = filesArray.some(f => f.mimetype.startsWith("image"));
      if (hasVideo && hasImage) {
        return res.status(400).json({ error: "Cannot mix images and videos" });
      }
      if (hasVideo && filesArray.length > 1) {
        return res.status(400).json({ error: "Only one video is allowed" });
      }
      if (filesArray.length > 10) {
        return res.status(400).json({ error: "Maximum 10 images or 1 video allowed" });
      }
      for (const file of filesArray) {
        if (file.size > 100 * 1024 * 1024) {
          return res.status(400).json({ error: "Each file must be under 100MB" });
        }
      }
    }

    // Detect post type (poll vs post)
    let type = "post";
    if (options) {
      try {
        if (typeof options === "string") options = JSON.parse(options);
        if (Array.isArray(options) && options.length >= 2) {
          const validFormat = options.every(opt =>
            typeof opt.id === "number" &&
            typeof opt.text === "string" &&
            Array.isArray(opt.votes)
          );
          if (validFormat) type = "poll";
          else options = null;
        } else options = null;
      } catch (parseErr) {
        options = null;
      }
    }

    // Hashtags
    var hashtags = extractPostHashtags(text);

    // Mentions (@username), sanitized
    var rawMentions = text.match(/@\w+/g) || [];
    var mentions = rawMentions.map(function (m) {
      return m.slice(1).replace(/[^a-zA-Z0-9_]/g, "");
    });

    // Upload media (Cloudinary)
    var mediaUrls = [];
    try {
      mediaUrls = await Promise.all(
        filesArray.map(function (file) {
          return uploadMedia(file.buffer, { folder: "post-media" }).then(function (result) {
            if (result && result.secure_url) return result.secure_url;
            return Promise.reject(new Error("Cloudinary returned unexpected result"));
          });
        })
      );
    } catch (uploadErr) {
      console.error("[create-post] media upload failed:", uploadErr);
      return res.status(500).json({ error: "Media upload failed" });
    }

    // Insert post into DB. `link_url` is cheap to extract and makes the link
    // available immediately, before the metadata fetch finishes.
    var postLinkUrl = extractFirstUrl(text);
    var { error: insertError, data } = await supabase2
      .from("Posts")
      .insert([{
        username: username,
        text: text,
        link_url: postLinkUrl,
        content_format: resolvePostContentFormat(text, content_format),
        media: mediaUrls,
        likes: [],
        comments: [],
        hashtags: hashtags,
        visib: visib,
        type: type,
        options: options,
        activities: activities,
        quoted_post_id: quoted_post_id,
        categories: userCategories
      }])
      .select("*")
      .single();

    if (insertError) {
      console.error("[create-post] Error creating post:", insertError);
      return res.status(500).json({ error: "Failed to create post" });
    }

    // Update memoryDB immediately
    if (memoryDb && memoryDb.isReady && data) {
      memoryDb.upsertPost(data);
    }

    // Mobcoin rewards are milestone-based only (see /like-post worker).

    // Immediately respond to client
    res.json({ message: (type === "poll" ? "Poll" : "Post") + " created successfully!" });

    // Background notifications & AI (non-blocking)
    (async function backgroundWork() {
      try {
        console.log("[create-post] starting backgroundWork for postId:", data.id);
        try { tatuEvents.push({ username: username, event: "post_create", metadata: { postId: data.id, type: data.type }, timestamp: new Date().toISOString() }); if (tatuEvents.length > TATU_MAX_EVENTS) tatuEvents.splice(0, tatuEvents.length - Math.floor(TATU_MAX_EVENTS / 2)); } catch (_) { }

        // Link preview: fetched server-side (raced against a short deadline so
        // realtime delivery of the post is not held up), then stored in memory
        // and best-effort persisted so later fetches return it.
        var linkPreview = null;
        try {
          const previewUrl = postLinkUrl || extractFirstUrl(text);
          if (previewUrl) {
            // Persist whenever the fetch finishes, even if the 3s realtime race
            // gave up first (some platforms respond slowly).
            const previewPromise = buildLinkPreview(previewUrl).then(function (pv) {
              if (pv) {
                rememberLinkPreview(data.id, pv);
                if (memoryDb && memoryDb.isReady) {
                  const cp = memoryDb.findPost(data.id);
                  if (cp) cp.link_preview = pv;
                }
                persistLinkPreview(data.id, pv, previewUrl).catch(function () { });
              }
              return pv;
            }).catch(function (e) {
              console.error("[create-post] link preview failed:", e && e.message);
              return null;
            });
            linkPreview = await Promise.race([
              previewPromise,
              new Promise(function (r) { setTimeout(function () { r(null); }, 3000); }),
            ]);
          }
        } catch (pvErr) {
          console.error("[create-post] link preview failed:", pvErr && pvErr.message);
          linkPreview = null;
        }

        // EMIT REAL-TIME NEW POST TO ALL CONNECTED CLIENTS
        try {
          // get full authored post so clients can render without fetching
          const { data: authorData } = await supabase.from('users').select('fullname, profile_pic').eq('username', username).single();
          const realtimePost = { ...data };
          if (linkPreview) realtimePost.link_preview = linkPreview;

          if (authorData) {
            // attach author data (optional depending on frontend layout but helpful)
            realtimePost._authorFullName = authorData.fullname;
            realtimePost._authorProfilePic = authorData.profile_pic;
          }

          // emit to everyone
          if (io) {
            io.emit('new-post', realtimePost);
            console.log(`[create-post] Emitted new-post event for ${data.id}`);
          }
        } catch (e) {
          console.error("[create-post] Error emitting new-post:", e);
        }

        // Prepare safe mediaTypes array to pass to triggerAIReply
        var safeMediaTypes = [];
        if (filesArray.length > 0) {
          safeMediaTypes = filesArray.map(function (f) {
            try {
              return f.mimetype.split("/")[0];
            } catch (e) {
              return "image";
            }
          });
        }

        // Trigger AI replies FIRST (before email notifications)
        for (var i = 0; i < mentions.length; i++) {
          var mentionedUser = mentions[i];
          if (mentionedUser && mentionedUser !== username) {
            triggerNotification(mentionedUser, 'mentions', {
              msg: `@${username} mentioned you in a post`,
              title: 'New mention',
              link: "/post/" + data.id,
              sender: username,
              data: postNotifData(data, {
                kind: 'mention',
                mentions,
                actor: { username },
              }),
              subject: `@${username} mentioned you on Textmob`,
              html: `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${mentionedUser},</p><p style="margin:0;font-size:15px;line-height:1.6;color:#0f172a;"><strong>@${username}</strong> just mentioned you in a post on Textmob.</p>`
            });
          }

          const lowerMentionedUser = mentionedUser?.toLowerCase();
          if (lowerMentionedUser === "textmobai") {
            triggerAIReply(text, mediaUrls, safeMediaTypes, data.id, "post").catch(e => console.error(e));
          } else if (lowerMentionedUser === "askify") {
            triggerAskifyReply(text, data.id, "post", username).catch(e => console.error(e));
          }
        }

        // Notify connections (fire-and-forget, don't block AI)
        notifyConnectionsOnPost(username, text, data.id).catch(function (nErr) {
          console.error("[create-post] notifyConnectionsOnPost failed:", nErr);
        });

        // ─── Post Analysis (spam, bait, duplicate detection) ───
        (async () => {
          try {
            const analysis = await analyzePost(text, mediaUrls, data.id);
            const updates = {};
            if (analysis.spamScore > 0) updates.spam_score = analysis.spamScore;
            if (analysis.baitScore > 0) updates.bait_score = analysis.baitScore;
            if (analysis.duplicateOf) updates.duplicate_of = String(analysis.duplicateOf);
            if (Object.keys(updates).length > 0) {
              await supabase2.from('Posts').update(updates).eq('id', data.id);
              if (memoryDb && memoryDb.isReady) {
                const cp = memoryDb.findPost(data.id);
                if (cp) Object.assign(cp, updates);
              }
            }
          } catch (postErr) {
            console.error('[create-post] Post analysis failed:', postErr?.message);
          }
        })();

        console.log("[create-post] backgroundWork completed for postId:", data.id);
      } catch (bgErr) {
        console.error("[create-post] unexpected backgroundWork error:", bgErr);
      }
    })();

  } catch (error) {
    console.error("[create-post] Post Creation Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});
// ---------------------- LIVE HELPERS (create/update post) -------------------
async function createLivePostInDB(opts) {
  // opts: { username, text, visib, activities }
  try {
    const { username, text, visib, activities } = opts;

    if (!username) {
      throw new Error("Missing required field: username");
    }

    var hashtags = (text.match(/#[\w-]+/g) || []);
    var rawMentions = (text.match(/@\w+/g) || []);
    var mentions = rawMentions.map(function (m) {
      return m.slice(1).replace(/[^a-zA-Z0-9_]/g, "");
    });

    var insertPayload = {
      username: String(username),
      text: String(text || (username + " is live now!")),
      media: [],
      likes: [],
      comments: [],
      hashtags: hashtags,
      visib: visib || "public",
      type: "live",
      options: null,
      activities: activities || null
    };

    var insertRes = await supabase2
      .from("Posts")
      .insert([insertPayload])
      .select("*")
      .single();

    if (insertRes.error) {
      console.error("createLivePostInDB insert error:", insertRes.error);
      throw insertRes.error;
    }

    var createdRow = insertRes.data;

    // Background tasks (non-blocking)
    setTimeout(async () => {
      // Background notifications
      try {
        await notifyConnectionsOnPost(username, text, createdRow.id);
        for (var i = 0; i < mentions.length; i++) {
          await triggerNotification(mentions[i], 'mentions', {
            msg: username + " mentioned you in a live post",
            title: 'New mention',
            link: "/post/" + createdRow.id,
            sender: username,
            data: postNotifData(createdRow, {
              kind: 'mention',
              mentions,
              actor: { username },
            }),
          });
        }
      } catch (e) {
        console.error("createLivePostInDB background notify error:", e);
      }
    }, 0);

    // Immediately return the created row to the caller so they get the ID
    return createdRow;
  } catch (e) {
    throw e;
  }
}

async function updatePostAfterLive(postId, savedUrl) {
  try {
    console.log("[updatePostAfterLive] Start", { postId, savedUrl });

    var updateObj = { type: "live_ended" };

    if (savedUrl) {
      updateObj.media = [savedUrl];
      console.log("[updatePostAfterLive] Adding savedUrl to media:", savedUrl);
    }

    console.log("[updatePostAfterLive] updateObj prepared:", updateObj);

    var updateRes = await supabase2
      .from("Posts")
      .update(updateObj)
      .eq("id", postId)
      .select("*")
      .single();

    if (updateRes.error) {
      console.error("[updatePostAfterLive] Supabase error:", updateRes.error);
      throw updateRes.error;
    }

    console.log("[updatePostAfterLive] Update successful:", updateRes.data);
    return updateRes.data;
  } catch (e) {
    console.error("[updatePostAfterLive] Exception caught:", e);
    throw e;
  }
}



// ---------------------------------------------------------------------------

// ---------------------- LIVE SOCKET.IO MANAGER ------------------------------

// in-memory sessions: postId -> session object
// (already declared at top)

async function ensureDir(p) {
  try {
    await fs.mkdir(p, { recursive: true });
  } catch (e) { }
}
async function appendChunk(filePath, chunkBuffer) {
  await fs.appendFile(filePath, chunkBuffer);
}
async function removeDirRecursive(dirPath) {
  try {
    await fs.rm(dirPath, { recursive: true, force: true });
  } catch (e) { }
}
async function cleanupLiveSessionData(postId, s) {
  if (s) {
    if (s.activeStreams) {
      for (const clientRes of s.activeStreams) {
        try { clientRes.end(); } catch (e) { }
      }
      s.activeStreams.clear();
    }
  }
  liveSessions.delete(postId);
  try {
    const postTempDir = path.join(TMP_DIR, String(postId));
    await fs.rm(postTempDir, { recursive: true, force: true });
  } catch (e) { }
}
function joinIndexAdd(socketId, postId) {
  var set = socketJoins.get(socketId);
  if (!set) { set = new Set(); socketJoins.set(socketId, set); }
  set.add(postId);
}
function joinIndexDelete(socketId, postId) {
  var set = socketJoins.get(socketId);
  if (!set) return;
  set.delete(postId);
  if (set.size === 0) socketJoins.delete(socketId);
}

const userSockets = new Map(); // username -> Set(socketId)  (for targeted emits)

// username <-> socket helpers (for targeted push)
function addUserSocket(username, socketId) {
  if (!username) return;
  try {
    var set = userSockets.get(username);
    if (!set) { set = new Set(); userSockets.set(username, set); }
    set.add(socketId);
  } catch (e) { }
}
function removeUserSocket(username, socketId) {
  if (!username) return;
  try {
    var set = userSockets.get(username);
    if (!set) return;
    set.delete(socketId);
    if (set.size === 0) userSockets.delete(username);
  } catch (e) { }
}

// ===============================
// LIVE SOCKET STATE (room/session only)
// Keep your WebM/media buffer in a separate Map.
// ===============================

const LIVE_HEARTBEAT_TTL_MS = 30 * 1000;
const LIVE_MONITOR_INTERVAL_MS = 10 * 1000;

function getSocketById(socketId) {
  try {
    if (!socketId) return null;

    if (io.sockets && io.sockets.sockets && typeof io.sockets.sockets.get === "function") {
      return io.sockets.sockets.get(socketId) || null;
    }

    if (io.sockets && io.sockets.connected) {
      return io.sockets.connected[socketId] || null;
    }

    return null;
  } catch {
    return null;
  }
}

function addSocketJoin(socketId, postId) {
  const sid = String(socketId);
  const pid = String(postId);

  if (!socketJoins.has(sid)) socketJoins.set(sid, new Set());
  socketJoins.get(sid).add(pid);
}

function deleteSocketJoin(socketId, postId) {
  const sid = String(socketId);
  const pid = String(postId);

  const set = socketJoins.get(sid);
  if (!set) return;

  set.delete(pid);
  if (set.size === 0) socketJoins.delete(sid);
}

function cleanupRoomMembers(roomState, postId) {
  try {
    if (roomState?.viewers && roomState.viewers.size) {
      for (const viewerSocketId of Array.from(roomState.viewers)) {
        try {
          deleteSocketJoin(viewerSocketId, postId);
        } catch (e) { /* ignore */ }
      }
    }
    if (roomState?.host) {
      try {
        deleteSocketJoin(roomState.host, postId);
      } catch (e) { /* ignore */ }
    }
  } catch (e) {
    console.warn("cleanupRoomMembers failed", e);
  }
}

async function finishLiveSession(postId, opts = {}) {
  try {
    postId = String(postId);
    const s = liveRooms.get(postId);
    if (!s) {
      return { ok: true, reason: "not_found" };
    }

    const savedUrl = opts.savedUrl || null;
    const reason = opts.reason || "server-ended";

    try {
      io.to(s.room).emit("liveEnded", { postId, savedUrl, reason });
    } catch (e) {
      console.warn("emit room liveEnded failed", e);
    }

    try {
      io.emit("liveEnded", { postId, savedUrl, reason });
    } catch (e) {
      console.warn("emit global liveEnded failed", e);
    }

    cleanupRoomMembers(s, postId);

    try {
      if (s.rec && s.rec.dir && typeof removeDirRecursive === "function") {
        await removeDirRecursive(s.rec.dir).catch((e) => console.warn("removeDirRecursive failed", e));
      }
    } catch (e) {
      console.warn("finishLiveSession removeDirRecursive error", e);
    }

    try {
      if (typeof cleanupLiveSessionData === "function") {
        await cleanupLiveSessionData(postId, s);
      }
    } catch (e) {
      console.warn("cleanupLiveSessionData failed", e);
    }

    liveRooms.delete(postId);

    if (opts.savedUrl && typeof updatePostAfterLive === "function") {
      try {
        await updatePostAfterLive(postId, opts.savedUrl);
      } catch (e) {
        console.warn("updatePostAfterLive failed", e);
      }
    }

    console.log(`Finished live session ${postId} (reason=${reason})`);
    return { ok: true, reason };
  } catch (e) {
    console.error("finishLiveSession error", e);
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

// heartbeat monitor: only runs once for the whole server
setInterval(async () => {
  try {
    const now = Date.now();
    const checks = [];

    for (const [postId, s] of liveRooms.entries()) {
      const hostSocket = getSocketById(s.host);
      const hostAlive = !!hostSocket && hostSocket.disconnected !== true;

      // Only kill if the heartbeat has timed out. 
      // Do NOT kill immediately if hostAlive is false, to allow for reconnection.
      if (s.lastPulse && (now - s.lastPulse) > LIVE_HEARTBEAT_TTL_MS) {
        console.log(`Monitor: heartbeat timeout for post ${postId}`);
        checks.push(finishLiveSession(postId, { reason: "heartbeat-timeout" }));
        continue;
      }
    }

    if (checks.length) await Promise.all(checks);
  } catch (e) {
    console.error("live monitor error", e);
  }
}, LIVE_MONITOR_INTERVAL_MS);

// ===============================
// MAIN Socket.IO handlers
// ===============================
io.on("connection", function (socket) {
  // handshake username
  try {
    const hsUser = socket.handshake && socket.handshake.auth && socket.handshake.auth.username;
    if (hsUser) {
      socket.data.username = hsUser;
      if (typeof addUserSocket === "function") addUserSocket(hsUser, socket.id);
    }
  } catch (e) { /* ignore */ }

  // allow clients to identify themselves after connection
  socket.on("identify", function (username) {
    try {
      if (!username) return;
      socket.data.username = username;
      if (typeof addUserSocket === "function") addUserSocket(username, socket.id);
    } catch (e) { /* ignore */ }
  });

  // host heartbeat
  socket.on("livePulse", function (payload) {
    try {
      if (!payload || !payload.postId) return;
      const postId = String(payload.postId);
      const s = liveRooms.get(postId);
      if (!s || s.host !== socket.id) return;

      s.lastPulse = Date.now();
      if (payload.tracks) s.lastTracks = payload.tracks;
    } catch (e) {
      console.warn("livePulse handler error", e);
    }
  });

  // ---- startLive ----
  socket.on("startLive", async function (payload, ack) {
    if (!LIVE_STREAMING_ENABLED) {
      if (ack) ack({ ok: false, error: LIVE_SOON_MESSAGE });
      return;
    }
    try {
      if (!payload || !payload.username) {
        if (ack) ack({ ok: false, error: "Missing username" });
        return;
      }

      let postId = payload.postId ? String(payload.postId) : null;
      if (!postId) {
        try {
          const created = await createLivePostInDB({
            username: payload.username,
            text: payload.text || `${payload.username} is live now!`,
            visib: payload.visib || "public",
            activities: payload.activities || null
          });
          postId = String(created.id);
        } catch (e) {
          console.error("startLive createLivePostInDB failed:", e);
          if (ack) ack({ ok: false, error: "Failed to create live post" });
          return;
        }
      }

      const room = "live:" + postId;
      const existing = liveRooms.get(postId);

      if (existing) {
        existing.host = socket.id;
        existing.lastPulse = Date.now();
        liveRooms.set(postId, existing);
      } else {
        liveRooms.set(postId, {
          host: socket.id,
          username: payload.username,
          room,
          viewers: new Set(),
          startedAt: Date.now(),
          lastPulse: Date.now(),
          paused: false,
          rec: null
        });
      }

      socket.join(room);

      io.to(room).emit("liveStarted", { postId, username: payload.username });
      io.emit("liveStarted", { postId, username: payload.username });

      if (ack) ack({ ok: true, postId });
    } catch (e) {
      console.error("startLive error:", e);
      if (ack) ack({ ok: false, error: "Internal error" });
    }
  });

  // ----------------- getLiveUrl -----------------
  socket.on("getLiveUrl", function (postId, ack) {
    try {
      postId = String(postId);
      const s = liveRooms.get(postId);
      if (!s) {
        if (ack) ack({ ok: true, postId, url: null, count: 0, paused: false });
        return;
      }
      if (ack) ack({ ok: true, postId, url: s.room, count: s.viewers.size, paused: !!s.paused });
    } catch (e) {
      console.error("getLiveUrl error:", e);
      if (ack) ack({ ok: false, error: "Internal error" });
    }
  });

  // ----------------- joinLive (viewer) -----------------
  socket.on("joinLive", function (payload, ack) {
    try {
      if (!payload || !payload.postId) {
        if (ack) ack({ ok: false, error: "Missing postId" });
        return;
      }

      const postId = String(payload.postId);
      const s = liveRooms.get(postId);
      if (!s) {
        if (ack) ack({ ok: false, error: "Live not found" });
        return;
      }

      socket.join(s.room);
      s.viewers.add(socket.id);
      addSocketJoin(socket.id, postId);

      io.to(s.room).emit("viewerCountUpdate", { postId, count: s.viewers.size });
      io.emit("liveStatsUpdate", { postId, count: s.viewers.size });

      try {
        if (s.host) {
          io.to(s.host).emit("viewer-wants-offer", {
            postId,
            viewerSocketId: socket.id
          });
        }
      } catch (e) {
        console.warn("failed to notify host for offer:", e);
      }

      if (ack) ack({ ok: true, room: s.room, count: s.viewers.size, paused: !!s.paused });
    } catch (e) {
      console.error("joinLive error:", e);
      if (ack) ack({ ok: false, error: "Internal error" });
    }
  });

  // ----------------- host-offer forward -> viewer -----------------
  socket.on("host-offer", function (payload) {
    try {
      if (!payload || !payload.to || !payload.sdp) return;
      const to = payload.to;
      const sdp = payload.sdp;
      const postId = payload.postId ? String(payload.postId) : null;
      io.to(to).emit("host-offer", { from: socket.id, sdp, postId });
    } catch (e) {
      console.error("host-offer forward error:", e);
    }
  });

  // ----------------- viewer-answer forward -> host -----------------
  socket.on("viewer-answer", function (payload) {
    try {
      if (!payload || !payload.to || !payload.sdp) return;
      const to = payload.to;
      const sdp = payload.sdp;
      io.to(to).emit("viewer-answer", { from: socket.id, sdp });
    } catch (e) {
      console.error("viewer-answer forward error:", e);
    }
  });

  // ----------------- ice-candidate-live forwarding -----------------
  socket.on("ice-candidate-live", function (payload) {
    try {
      if (!payload || !payload.to || !payload.candidate) return;
      const to = payload.to;
      const candidate = payload.candidate;
      io.to(to).emit("ice-candidate-live", { from: socket.id, candidate });
    } catch (e) {
      console.error("ice-candidate-live forward error:", e);
    }
  });

  // ----------------- liveComment broadcast -----------------
  socket.on("liveComment", function (payload) {
    try {
      if (!payload || !payload.postId || !payload.comment) return;
      const postId = String(payload.postId);
      io.to("live:" + postId).emit("liveComment", { postId, comment: payload.comment });
    } catch (e) {
      console.error("liveComment error:", e);
    }
  });

  // ----------------- mobcoins-gift broadcast -----------------
  socket.on("mobcoins-gift", function (payload) {
    try {
      if (!payload || !payload.postId || !payload.giftId) return;
      const postId = String(payload.postId);
      const room = "live:" + postId;

      io.to(room).emit("mobcoins-gift", {
        fromId: payload.fromId || null,
        toIds: payload.toIds || [],
        amount: payload.amount || 0,
        giftId: payload.giftId,
        postId
      });

      console.log(
        "[gift] " +
        (payload.fromId || "anon") +
        " → " +
        payload.giftId +
        " (" +
        (payload.amount || 0) +
        " coins) room=" +
        room
      );
    } catch (e) {
      console.error("mobcoins-gift handler error:", e);
    }
  });

  // ----------------- livePaused / liveResumed relay -----------------
  socket.on("livePaused", function (payload) {
    try {
      if (!payload || !payload.postId) return;
      const postId = String(payload.postId);
      const s = liveRooms.get(postId);
      if (s) s.paused = true;
      socket.to("live:" + postId).emit("livePaused", payload);
    } catch (e) {
      console.error("livePaused relay error:", e);
    }
  });

  socket.on("liveResumed", function (payload) {
    try {
      if (!payload || !payload.postId) return;
      const postId = String(payload.postId);
      const s = liveRooms.get(postId);
      if (s) s.paused = false;
      socket.to("live:" + postId).emit("liveResumed", payload);
    } catch (e) {
      console.error("liveResumed relay error:", e);
    }
  });

  // ----------------- leaveLive -----------------
  socket.on("leaveLive", function (payload, ack) {
    try {
      if (!payload || !payload.postId) {
        if (ack) ack({ ok: false, error: "Missing postId" });
        return;
      }

      const postId = String(payload.postId);
      const s = liveRooms.get(postId);
      if (s) {
        s.viewers.delete(socket.id);
        socket.leave(s.room);
        deleteSocketJoin(socket.id, postId);
        io.to(s.room).emit("viewerCountUpdate", { postId, count: s.viewers.size });
      }

      if (ack) ack({ ok: true });
    } catch (e) {
      console.error("leaveLive error:", e);
      if (ack) ack({ ok: false, error: "Internal error" });
    }
  });

  // ----------------- endLive -----------------
  socket.on("endLive", async function (payload, ack) {
    try {
      if (!payload || !payload.postId) {
        if (ack) ack({ ok: false, error: "Missing postId" });
        return;
      }

      const postId = String(payload.postId);
      const savedUrl = payload.savedUrl || null;
      const s = liveRooms.get(postId);

      if (!s) {
        if (ack) ack({ ok: true, message: "Already ended" });
        return;
      }

      io.to(s.room).emit("liveEnded", { postId, savedUrl });
      io.emit("liveEnded", { postId, savedUrl });

      if (typeof updatePostAfterLive === "function") {
        try {
          await updatePostAfterLive(postId);
        } catch (e) {
          console.warn("updatePostAfterLive failed", e);
        }
      }

      cleanupRoomMembers(s, postId);

      try {
        if (s.rec && s.rec.dir && typeof removeDirRecursive === "function") {
          await removeDirRecursive(s.rec.dir);
        }
      } catch (e) {
        console.warn("endLive: removeDirRecursive failed", e);
      }

      if (typeof cleanupLiveSessionData === "function") {
        await cleanupLiveSessionData(postId, s);
      }

      liveRooms.delete(postId);

      if (ack) ack({ ok: true, savedUrl });
    } catch (e) {
      console.error("endLive error:", e);
      if (ack) ack({ ok: false, error: "Internal error" });
    }
  });

  // ----------------- disconnect cleanup -----------------
  socket.on("disconnect", async function () {
    try {
      try {
        if (socket.data && socket.data.username && typeof removeUserSocket === "function") {
          removeUserSocket(socket.data.username, socket.id);
        }
      } catch (e) { /* ignore */ }

      const joined = socketJoins.get(socket.id);
      if (!joined) return;

      const copy = Array.from(joined);
      for (let i = 0; i < copy.length; i++) {
        const postId = String(copy[i]);
        const s = liveRooms.get(postId);
        if (!s) {
          deleteSocketJoin(socket.id, postId);
          continue;
        }

        if (s.host === socket.id) {
          console.log(`Host socket ${socket.id} disconnected from post ${postId}. Waiting for pulse...`);
        } else {
          s.viewers.delete(socket.id);
          try {
            io.to(s.room).emit("viewerCountUpdate", { postId, count: s.viewers.size });
          } catch (e) { /* ignore */ }
        }

        deleteSocketJoin(socket.id, postId);
      }

      socketJoins.delete(socket.id);
    } catch (e) {
      console.error("disconnect cleanup error:", e);
    }
  });

  // ─── POST VIEW TRACKING (unique, per-user) ───
  const viewRateLimit = new Map(); // key: `${socketId}:${postId}` -> timestamp
  socket.on("post_view", async ({ postId, username }) => {
    try {
      if (!postId || !username) return;
      const rateKey = `${socket.id}:${postId}`;
      const now = Date.now();
      if (viewRateLimit.has(rateKey) && now - viewRateLimit.get(rateKey) < 30000) return; // 30s cooldown
      if (viewRateLimit.size >= 5000) {
        const cutoff = now - 30000;
        for (const [k, t] of viewRateLimit) {
          if (viewRateLimit.size <= 2500) break;
          if (t <= cutoff) viewRateLimit.delete(k);
        }
        while (viewRateLimit.size >= 5000) viewRateLimit.delete(viewRateLimit.keys().next().value);
      }
      viewRateLimit.set(rateKey, now);

      const { data: post, error: fetchErr } = await supabase2
        .from("Posts")
        .select("views")
        .eq("id", postId)
        .single();
      if (fetchErr) { console.error("post_view fetch error:", fetchErr.message); return; }
      if (!post) return;

      const currentViews = Array.isArray(post.views) ? post.views : [];
      if (currentViews.some(v => (typeof v==='string' ? v : v?.username) === username)) return; // already viewed

      const updatedViews = [...currentViews, { username, time: new Date().toISOString() }];
      const { error: updateErr } = await supabase2
        .from("Posts")
        .update({ views: updatedViews })
        .eq("id", postId);
      if (updateErr) { console.error("post_view update error:", updateErr.message); return; }
      // Keep memoryDb in sync so feed serve fresh view counts
      if (memoryDb && memoryDb.isReady) {
        const cached = memoryDb.findPost(postId);
        if (cached) cached.views = updatedViews;
      }
      console.log(`[post_view] ${username} viewed ${postId} (${updatedViews.length} views)`);
    } catch (e) {
      console.error("post_view error:", e);
    }
  });
}); // end io.on("connection")

app.post("/like-post", async (req, res) => {
  try {
    const { postId, username, action: reqAction } = req.body;
    if (!postId || !username) return res.status(400).json({ error: "Post ID and username are required" });
    if (await isUserDisabled(username)) return res.status(403).json({ error: "Account disabled" });

    // Optional `action: 'like' | 'unlike'` makes the endpoint idempotent: the
    // client states its DESIRED end state instead of relying on a toggle. A
    // duplicate delivery (retry, double-tap, two rapid taps) becomes a no-op
    // instead of flipping the like back off. Absent action keeps old toggle
    // semantics for clients that don't send it.
    const wantsLike = reqAction === 'like' ? true : reqAction === 'unlike' ? false : null;

    // Fetch the post owner and type for notifications
    const { data: post, error: fetchError } = await supabase2
      .from("Posts")
      .select("id, likes, username, type, title, text, media, hashtags")
      .eq("id", postId)
      .single();

    if (fetchError || !post) {
      return res.status(404).json({ error: "Post not found" });
    }

    // Retry loop: read-modify-write with conflict detection (max 3 attempts)
    // Use post.likes on attempt 0 to avoid a redundant SELECT round-trip.
    let action;
    let success = false;
    let updatedLikes = [];
    let newlyLiked = false; // true only when THIS call transitioned the like on
    for (let attempt = 0; attempt < 3; attempt++) {
      let currentLikes;
      if (attempt === 0) {
        currentLikes = post.likes || [];
      } else {
        const { data: freshPost } = await supabase2
          .from("Posts")
          .select("likes")
          .eq("id", postId)
          .single();
        if (!freshPost) break;
        currentLikes = freshPost.likes || [];
      }
      const isLiked = currentLikes.includes(username);
      // Desired state: explicit action wins; otherwise toggle (legacy).
      const likeNow = wantsLike === null ? !isLiked : wantsLike;
      if (likeNow === isLiked) {
        // Already in the desired state (duplicate/idempotent call) — done.
        action = isLiked ? "liked" : "unliked";
        updatedLikes = currentLikes;
        success = true;
        break;
      }
      if (likeNow) {
        action = "liked";
        updatedLikes = [...currentLikes, username];
        newlyLiked = true;
      } else {
        action = "unliked";
        updatedLikes = currentLikes.filter(u => u !== username);
      }
      const { error: upErr } = await supabase2
        .from("Posts")
        .update({ likes: updatedLikes })
        .eq("id", postId);
      if (!upErr) { success = true; break; }
    }
    if (!success) {
      console.error("Failed to update likes after retries");
      return res.status(500).json({ error: "Failed to update likes" });
    }

    if (memoryDb && memoryDb.isReady) {
      const cachedP = memoryDb.findPost(postId);
      if (cachedP) {
        cachedP.likes = updatedLikes;
      }
    }

    // Send notification only when THIS call newly liked (not an idempotent
    // replay) and not the post owner's own like
    if (username !== post.username && newlyLiked) {
      const type = (post.type === 'event') ? 'events' : 'likes';
      const msg = (post.type === 'event')
        ? `${username} is interested in your event: ${post.title}`
        : `${username} liked your post`;

      triggerNotification(post.username, type, {
        msg,
        title: (post.type === 'event') ? 'New interest' : 'New like',
        link: `/post/${postId}`,
        sender: username,
        data: postNotifData(post, {
          kind: 'like',
          actor: { username },
        }),
        subject: (post.type === 'event')
          ? `${username} is interested in your event`
          : `New like from ${username}`,
        html: `
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${post.username},</p>
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>${username}</strong> ${action} your ${post.type === 'event' ? 'event' : 'post'} on Textmob.</p>
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td align="center" style="background-color:#2563eb;border-radius:8px;">
                  <a href="https://textmob.web.app/post/${postId}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View ${post.type === 'event' ? 'Event' : 'Post'}</a>
                </td>
              </tr>
            </table>
          `
      });
    }
    res.json({ message: "Post likes updated successfully!", likes: updatedLikes });

    // ── Hashtag affinity tracking (background, non-blocking) ──
    // When a user likes a post, boost the weight of that post's hashtags in their feed_prefs.
    if (newlyLiked) {
      setImmediate(async () => {
        try {
          const { data: fullPost } = await supabase2
            .from("Posts")
            .select("hashtags")
            .eq("id", postId)
            .single();
          const tags = fullPost?.hashtags || [];
          if (tags.length === 0) return;

          const { data: userData } = await supabase
            .from("users")
            .select("feed_prefs")
            .eq("username", username)
            .single();
          const feedPrefs = userData?.feed_prefs || {};
          const hw = feedPrefs.hashtagWeights || {};
          let changed = false;
          for (const tag of tags) {
            const key = String(tag).replace(/^#/, '').toLowerCase();
            if (!key) continue;
            const cur = hw[key] || 1.0;
            const next = Math.min(cur + 0.15, 3.0);
            if (next !== cur) { hw[key] = next; changed = true; }
          }
          if (changed) {
            feedPrefs.hashtagWeights = hw;
            await supabase.from("users").update({ feed_prefs: feedPrefs }).eq("username", username);
            if (memoryDb && memoryDb.isReady) memoryDb.updateUser(username, { feed_prefs: feedPrefs });
          }
        } catch (e) {
          console.error("[like-post] hashtag tracking error:", e && e.message);
        }
      });
    }

    // Each five genuine likes earns 100 Mobcoins, one time per post milestone (5, 10, 15, 20, ...).
    if (newlyLiked && username !== post.username && updatedLikes.length > 0 && updatedLikes.length % MOBCOIN_MILESTONE_LIKES === 0) {
      const milestone = updatedLikes.length;
      const ownerName = String(post.username).split("@").pop().trimEnd();
      const rewardId = "post_" + String(postId).replace(/[^a-zA-Z0-9_-]/g, "_") + "_" + milestone;
      setImmediate(async () => {
        let balanceUpdated = false;
        try {
          const claim = await supabase.from("mobcoin_reward_events").insert({ id:rewardId, post_id:String(postId), author_username:ownerName, milestone_likes:milestone, amount:MOBCOIN_MILESTONE_REWARD, status:"pending", created_at:new Date().toISOString() });
          if (claim.error) {
            if (!/constraint|unique|duplicate|primary key/i.test(claim.error.message || "")) console.error("[like-post] reward ledger error:", claim.error.message);
            return;
          }
          await updateMobcoins(ownerName, MOBCOIN_MILESTONE_REWARD, true, "You earned " + MOBCOIN_MILESTONE_REWARD + " Mobcoins — your post reached " + milestone + " likes!", "/post/" + postId);
          balanceUpdated = true;
          const { error: paidError } = await supabase.from("mobcoin_reward_events").update({ status:"paid", paid_at:new Date().toISOString() }).eq("id", rewardId);
          if (paidError) console.error("[like-post] Mobcoins credited but ledger status failed:", paidError.message);
        } catch (e) {
          if (!balanceUpdated) await supabase.from("mobcoin_reward_events").delete().eq("id", rewardId).catch(function () {});
          console.error("[like-post] milestone Mobcoins error:", e && e.message);
        }
      });
    }
  } catch (error) {
    console.error("Like Post Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/react-post", async (req, res) => {
  try {
    const { postId, username, reaction, etext } = req.body;

    if (!postId || !username || !reaction || !etext) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const { data: post, error: fetchError } = await supabase2
      .from("Posts")
      .select("id, reactions, username, title, type, text, media, hashtags")
      .eq("id", postId)
      .single();

    if (fetchError || !post) {
      return res.status(404).json({ error: "Post not found" });
    }

    let updatedReactions = post.reactions || [];
    let existing = updatedReactions.find(r => r.username === username);
    let action;

    // If user already reacted with the same emoji → remove it
    if (existing && existing.reaction === reaction) {
      updatedReactions = updatedReactions.filter(r => r.username !== username);
      action = "removed";
    } else {
      // If reacted with a different emoji → update
      if (existing) {
        existing.reaction = reaction;
        existing.etext = etext;
        action = "changed";
      } else {
        updatedReactions.push({
          username: username,
          type: "emoji",
          reaction: reaction,
          etext: etext
        });
        action = "added";
      }
    }

    const { error: updateError } = await supabase2
      .from("Posts")
      .update({ reactions: updatedReactions })
      .eq("id", postId);

    if (updateError) {
      console.error("Error updating reactions:", updateError);
      return res.status(500).json({ error: "Failed to update reactions" });
    }

    // Update memoryDB immediately
    if (memoryDb && memoryDb.isReady) {
      const cachedP = memoryDb.findPost(postId);
      if (cachedP) {
        cachedP.reactions = updatedReactions;
      }
    }

    // Notifications (if not reacting to own post)
    if (username !== post.username && action === "added") {
      triggerNotification(post.username, 'likes', {
        msg: `${username} reacted to your post with ${reaction}`,
        title: 'New reaction',
        link: `/post/${postId}`,
        sender: username,
        data: postNotifData(post, {
          kind: 'like',
          reaction,
          actor: { username },
        }),
        subject: `New reaction from ${username}`,
        html: `
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${post.username},</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>${username}</strong> reacted to your post with ${reaction} on Textmob.</p>
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td align="center" style="background-color:#2563eb;border-radius:8px;">
                <a href="https://textmob.web.app/post/${postId}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Post</a>
              </td>
            </tr>
          </table>
        `
      });
    }
    res.json({
      message: "Reaction updated successfully",
      reactions: updatedReactions,
      action: action
    });
  } catch (error) {
    console.error("React Post Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.get('/about', (req, res) => {
  res.redirect(301, '/about.html');
})
// Endpoint to get a single post by ID
app.get("/get-post", async (req, res) => {
  try {
    const id = req.query.id || req.query.postId;
    if (!id) {
      return res.status(400).json({ error: "Post ID is required" });
    }

    // Assuming posts are stored in your "Posts" table in Supabase
    const { data: post, error } = await supabase2
      .from("Posts")
      .select("*")
      .eq("id", id)
      .single();

    if (error || !post) {
      return res.status(404).json({ error: "Post not found" });
    }

    attachLinkPreview(post);

    // Optionally, fetch user profile info for the post owner if not included already
    const { data: user, error: userError } = await supabase
      .from("users")
      .select("profile_pic, verified")
      .eq("username", post.username)
      .single();

    if (!userError && user) {
      post.profile_pic = user.profile_pic;
      post.verified = user.verified;
    } else {
      post.profile_pic = DEFAULT_AVATAR;
      post.verified = false;
    }

    res.json(redactPostViews(post, req.authUser || ""));
  } catch (error) {
    console.error("Error fetching post:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});
// Feed responses used to ship every post row verbatim. `views` holds one entry
// per viewer, `comments` the whole thread and `likes` every liker — a popular
// post dragged thousands of strings into every page load while clients only
// ever read the lengths (and, for likes, whether the viewer is one of them).
// Swap them for counts on the way out. `/get-post` (detail) still ships the raw
// arrays, and clients fall back to them, so nothing else has to know.
//
// `likes` is only dropped when the viewer is known, because `liked_by_me`
// cannot be derived otherwise; profile/saved feeds keep the raw array.
//
// Runs only for clients that send `lite=1` (the mobile app) — the web feed
// renders `post.comments` inline, so it has to keep receiving the raw arrays.
function postOwnedBy(post, viewer) {
  return !!(post && viewer && String(post.username || "").toLowerCase() === String(viewer).toLowerCase());
}

// View events are stored on the post (`views`), but only the owner may learn
// how many people saw it. Everyone else gets the row without `views` or
// `view_count`.
function redactPostViews(post, viewer) {
  if (!post || typeof post !== "object") return post;
  const out = { ...post };
  if (postOwnedBy(out, viewer)) {
    out.view_count = Array.isArray(out.views) ? out.views.length : Number(out.view_count || 0);
    return out;
  }
  delete out.views;
  delete out.view_count;
  return out;
}

function redactPostViewsList(payload, viewer) {
  if (Array.isArray(payload)) return payload.map(p => redactPostViews(p, viewer));
  return redactPostViews(payload, viewer);
}

function litePostRows(payload, viewer, lite) {
  if (!Array.isArray(payload)) return lite ? redactPostViews(payload, viewer) : payload;
  const safe = payload.map(p => redactPostViews(p, viewer));
  if (!lite) return safe;
  return safe.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const out = { ...p };
    let changed = false;
    if (Array.isArray(out.views)) {
      out.view_count = out.views.length;
      delete out.views;
      changed = true;
    }
    if (Array.isArray(out.comments)) {
      out.comment_count = out.comments.length;
      delete out.comments;
      changed = true;
    }
    if (viewer && Array.isArray(out.likes)) {
      out.like_count = out.likes.length;
      out.liked_by_me = out.likes.includes(viewer);
      delete out.likes;
      changed = true;
    }
    return changed ? out : p;
  });
}

function enableLitePosts(res, viewer, lite) {
  const json = res.json.bind(res);
  res.json = (payload) => json(litePostRows(payload, res.req.authUser, lite));
}

app.get("/get-user-posts", async (req, res) => {
  enableLitePosts(res, req.query.viewer || req.query.currentUsername || "", req.query.lite === '1' || req.query.lite === 'true');
  try {
    const { username } = req.query;
    const page = Math.max(parseInt(req.query.page || "0", 10) || 0, 0);
    const limit = Math.min(Math.max(parseInt(req.query.limit || "0", 10) || 0, 0), 100);
    const shouldPaginate = page > 0 || limit > 0;
    const pageSize = limit || 24;
    const from = (Math.max(page, 1) - 1) * pageSize;
    const to = from + pageSize;

    if (!username) {
      return res.status(400).json({ error: "Username is required" });
    }

    // Fetch posts sorted by created_at (most recent first)
    let query = supabase2
      .from("Posts")
      .select("*")
      .eq("username", username)
      .order("created_at", { ascending: false }); // <-- sort here

    if (shouldPaginate) {
      query = query.range(from, to);
    }

    const { data: posts, error } = await query;

    if (error) {
      console.error("Error fetching posts:", error);
      return res.status(500).json({ error: "Failed to fetch posts" });
    }

    attachLinkPreviews(posts);
    res.json(posts);

  } catch (error) {
    console.error("Post Fetch Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.all("/edit-post", async (req, res) => {
  try {
    const { postId, content, text, title, username, content_format } = req.body;
    if (!postId) {
      return res.status(400).json({ error: "postId is required" });
    }

    const { data: ownerPost, error: ownerError } = await supabase2.from("Posts").select("id, username, text, content_format").eq("id", postId).single();
    if (ownerError || !ownerPost) return res.status(404).json({ error: "Post not found." });
    if (!username || String(ownerPost.username) !== String(username)) return res.status(403).json({ error: "You can only edit your own posts." });

    // Build content-only update object.
    const updateFields = {};
    const bodyText = content !== undefined ? content : text;
    const nextBlocks = bodyText !== undefined ? extractMobUIBlocks(bodyText) : [];
    const previousBlocks = extractMobUIBlocks(ownerPost.text);
    const nextSource = nextBlocks.map(block => block.type + "\n" + block.raw + "\n" + block.closed).join("\n---\n");
    const previousSource = previousBlocks.map(block => block.type + "\n" + block.raw + "\n" + block.closed).join("\n---\n");
    if (nextBlocks.length && nextSource !== previousSource) {
      const { data: author, error: authorError } = await supabase.from("users").select("id, verified, profile_type").eq("username", username).single();
      if (authorError || !author) return res.status(404).json({ error: "User not found." });
      if (String(author.profile_type || "").toLowerCase() !== "organisation") return res.status(403).json({ error: "Interactive MobUI is a Textmob Plus member feature." });
      const { data: activePlus, error: plusError } = await supabase.from("verification_requests").select("id").eq("user_id", author.id).eq("status", "ACCEPTED").gt("verified_until", new Date().toISOString()).order("verified_until", { ascending:false }).limit(1).maybeSingle();
      if (plusError) throw plusError;
      if (!author.verified || !activePlus) return res.status(403).json({ error: "An active Textmob Plus membership is required to add or change interactive MobUI." });
    }
    const allowedMobUI = ["quiz","chart","flowchart","table","calculator","timeline","checklist","decision","accordion","poll","flashcards","cards","callout","slides","code","palette"];
    for (const block of nextBlocks) {
      if (!block.closed || allowedMobUI.indexOf(block.type) === -1 || block.raw.length > 16000) return res.status(400).json({ error:"A MobUI component is invalid or unsupported." });
      try { const value = JSON.parse(block.raw); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid"); }
      catch (_) { return res.status(400).json({ error:"MobUI component data is invalid." }); }
    }
    if (bodyText !== undefined) {
      updateFields.text = bodyText;
      updateFields.content_format = content_format === "legacy" || (!content_format && ownerPost.content_format === "legacy") ? "legacy" : "markdown";
      updateFields.hashtags = extractPostHashtags(bodyText);
    }
    if (title !== undefined) updateFields.title = title;

    const { data, error } = await supabase2
      .from("Posts")
      .update(updateFields)
      .eq("id", postId);

    if (error) {
      console.error("Error editing post:", error);
      return res.status(500).json({ error: "Failed to edit post" });
    }

    // Update memoryDB immediately
    if (memoryDb && memoryDb.isReady) {
      const cachedP = memoryDb.findPost(postId);
      if (cachedP) {
        Object.assign(cachedP, updateFields);
      }
    }

    res.json({ message: "Post updated successfully", data });
  } catch (error) {
    console.error("Edit Post Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});


app.delete("/delete-post", async (req, res) => {
  try {
    const { postId } = req.query;
    if (!postId) {
      return res.status(400).json({ error: "postId is required" });
    }

    // fetch post to get public IDs
    const { data: post, error: fetchErr } = await supabase2
      .from("Posts")
      .select("username,media_public_ids")
      .eq("id", postId)
      .single();
    if (fetchErr) throw fetchErr;


    if (post.username !== req.authUser && !moderator(req.authUser)) return res.sendStatus(403);
    // delete each from Cloudinary
    (post.media_public_ids || []).forEach(async publicId => {
      await destroyMedia(publicId);
    });

    // delete row
    const { error: deleteErr } = await supabase2
      .from("Posts")
      .delete()
      .eq("id", postId);
    if (deleteErr) throw deleteErr;

    // Remove from memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.posts = memoryDb.posts.filter(p => String(p.id) !== String(postId));
    }

    res.json({ message: "Post deleted successfully" });

  } catch (error) {
    console.error("Delete Post Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// --- ADD COMMENT ---
app.post("/add-comment", async (req, res) => {
  try {
    const { postId, username, comment, parentId } = req.body;

    if (!postId || !username || !comment) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const commenterUsername = String(username).trim();
    const genId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

    // Helper: normalize usernames for Mobcoins logic
    const normalizeMobcoinUser = (name) =>
      String(name || "").trim().replace(/^@/, "");

    // Fetch current comments + post owner's username
    const { data: post, error: fetchError } = await supabase2
      .from("Posts")
      .select("id, comments, username, title, type, text, media, hashtags")
      .eq("id", postId)
      .single();

    if (fetchError || !post) {
      console.error("[add-comment] Error fetching post:", fetchError);
      return res.status(404).json({ error: "Post not found" });
    }

    const ownerUsername = String(post.username || "").trim();

    let currentComments = Array.isArray(post.comments) ? post.comments : [];
    let repliedUsername = null;

    function addReplyToParent(comments, pid, reply) {
      return comments.map(c => {
        if (String(c.id) === String(pid)) {
          repliedUsername = c.username;
          return { ...c, replies: [...(c.replies || []), reply] };
        }
        if (c.replies && c.replies.length > 0) {
          return { ...c, replies: addReplyToParent(c.replies, pid, reply) };
        }
        return c;
      });
    }

    if (parentId) {
      const newReply = {
        id: genId(),
        username: commenterUsername,
        text: comment,
        timestamp: new Date().toISOString(),
        parentId,
      };
      const updated = addReplyToParent(currentComments, parentId, newReply);
      if (repliedUsername) {
        currentComments = updated;
      } else {
        currentComments = [...currentComments, newReply];
      }
    } else {
      currentComments = [
        ...currentComments,
        {
          id: genId(),
          username: commenterUsername,
          text: comment,
          timestamp: new Date().toISOString(),
        },
      ];
    }

    // Update post with new comment
    const { error: updateError } = await supabase2
      .from("Posts")
      .update({ comments: currentComments })
      .eq("id", postId);

    if (updateError) {
      console.error("[add-comment] Error updating comments:", updateError);
      return res.status(500).json({ error: "Failed to add comment" });
    }

    // Update memoryDB immediately
    if (memoryDb && memoryDb.isReady) {
      const cachedP = memoryDb.findPost(postId);
      if (cachedP) {
        cachedP.comments = currentComments;
      }
    }

    const postLink = `/post/${postId}`;
    const isSelfComment = commenterUsername === ownerUsername;

    // Mobcoin rewards are milestone-based only (see /like-post worker).
    // No coins for comments. Posts earn 100 Mobcoins per five-like milestone.

    // If replying to a specific comment, notify that comment's author
    if (parentId && repliedUsername && repliedUsername !== commenterUsername && repliedUsername !== ownerUsername) {
      triggerNotification(repliedUsername, "comments", {
        msg: `${commenterUsername} replied to your comment: "${comment}"`,
        title: "New reply",
        link: postLink,
        sender: commenterUsername,
        data: postNotifData(post, {
          kind: 'reply',
          commentId: parentId,
          parentId,
          replyToUsername: repliedUsername,
          replyable: true,
          actor: { username: commenterUsername },
        }),
        subject: `${commenterUsername} replied to your comment`,
        html: `
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${repliedUsername},</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>${commenterUsername}</strong> replied to your comment:</p>
          <div style="margin:0 0 16px;padding:12px 16px;background-color:#f8fafc;border-radius:8px;">
            <div style="font-size:14px;line-height:1.5;color:#0f172a;">${comment}</div>
          </div>
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td align="center" style="background-color:#2563eb;border-radius:8px;">
                <a href="https://textmob.web.app${postLink}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Post</a>
              </td>
            </tr>
          </table>
        `,
      });
    }

    // Notify post owner only if it's not their own comment (skip if already notified as replied user)
    if (!isSelfComment && (!parentId || repliedUsername !== ownerUsername)) {
      triggerNotification(ownerUsername, "comments", {
        msg: `${commenterUsername} commented on your post: "${comment}"`,
        title: "New comment",
        link: postLink,
        sender: commenterUsername,
        data: postNotifData(post, {
          kind: 'comment',
          commentId: parentId || undefined,
          parentId: parentId || undefined,
          replyToUsername: parentId ? ownerUsername : undefined,
          replyable: true,
          actor: { username: commenterUsername },
        }),
        subject: `New comment from ${commenterUsername}`,
        html: `
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${ownerUsername},</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>${commenterUsername}</strong> commented on your post:</p>
          <div style="margin:0 0 16px;padding:12px 16px;background-color:#f8fafc;border-radius:8px;">
            <div style="font-size:13px;font-weight:600;color:#2563eb;margin-bottom:4px;">${commenterUsername}</div>
            <div style="font-size:14px;line-height:1.5;color:#0f172a;">${comment}</div>
          </div>
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td align="center" style="background-color:#2563eb;border-radius:8px;">
                <a href="https://textmob.web.app${postLink}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Post</a>
              </td>
            </tr>
          </table>
        `,
      });
    }

    // Parse mentions in comment (@username)
    const rawMentions = comment.match(/@\w+/g) || [];
    const mentions = [...new Set(
      rawMentions.map((m) => m.slice(1).replace(/[^a-zA-Z0-9_]/g, ""))
    )];

    for (let i = 0; i < mentions.length; i++) {
      const mentionedUser = mentions[i];
      const lowerMentionedUser = mentionedUser.toLowerCase();

      if (
        mentionedUser &&
        mentionedUser !== ownerUsername &&
        mentionedUser !== commenterUsername
      ) {
        triggerNotification(mentionedUser, "mentions", {
          msg: `${commenterUsername} mentioned you in a comment`,
          title: "New mention",
          link: postLink,
          sender: commenterUsername,
          data: postNotifData(post, {
            kind: 'mention',
            replyable: true,
            actor: { username: commenterUsername },
          }),
          subject: `@${commenterUsername} mentioned you in a comment`,
          html: `
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${mentionedUser},</p>
            <p style="margin:0;font-size:15px;line-height:1.6;color:#0f172a;"><strong>@${commenterUsername}</strong> mentioned you in a comment on Textmob.</p>
          `,
        });
      }

      if (lowerMentionedUser === "textmobai") {
        triggerAIReply(comment, null, null, postId, "comment", commenterUsername)
          .catch((ce) => console.error(ce));
      } else if (lowerMentionedUser === "askify") {
        triggerAskifyReply(comment, postId, "comment", commenterUsername)
          .catch((ae) => console.error(ae));
      }
    }

    return res.json({ message: "Comment added successfully!" });
  } catch (error) {
    console.error("[add-comment] Add Comment Error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ─── DELETE COMMENT ──────────────────────────────────────────────────
app.post("/delete-comment", express.json(), async (req, res) => {
  try {
    const { postId, commentId, username } = req.body;
    if (!postId || !commentId) return res.status(400).json({ error: "Missing fields" });

    const { data: post, error: fetchError } = await supabase2.from("Posts").select("comments, username").eq("id", postId).single();
    if (fetchError) return res.status(404).json({ error: "Post not found" });

    function deleteInTree(comments) {
      return comments.map(c => {
        if (String(c.id) === String(commentId)) {
          if (c.username !== username && post.username !== username) {
            throw new Error("Not authorized");
          }
          if (c.replies && c.replies.length > 0) {
            return { ...c, text: "[deleted]", deleted: true };
          }
          return null;
        }
        if (c.replies && c.replies.length > 0) {
          const filtered = deleteInTree(c.replies).filter(Boolean);
          return { ...c, replies: filtered };
        }
        return c;
      });
    }
    const updatedComments = deleteInTree(post.comments).filter(Boolean);

    await supabase2.from("Posts").update({ comments: updatedComments }).eq("id", postId);
    if (memoryDb && memoryDb.isReady) {
      const cached = memoryDb.findPost(postId);
      if (cached) cached.comments = updatedComments;
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── EDIT COMMENT ────────────────────────────────────────────────────
app.post("/edit-comment", express.json(), async (req, res) => {
  try {
    const { postId, commentId, username, text } = req.body;
    if (!postId || !commentId || !text) return res.status(400).json({ error: "Missing fields" });

    const { data: post } = await supabase2.from("Posts").select("comments").eq("id", postId).single();
    if (!post) return res.status(404).json({ error: "Post not found" });

    function editInTree(comments) {
      return comments.map(c => {
        if (String(c.id) === String(commentId) && c.username === username) {
          return { ...c, text, edited: true };
        }
        if (c.replies && c.replies.length > 0) {
          return { ...c, replies: editInTree(c.replies) };
        }
        return c;
      });
    }
    const updatedComments = editInTree(post.comments);

    await supabase2.from("Posts").update({ comments: updatedComments }).eq("id", postId);
    if (memoryDb && memoryDb.isReady) {
      const cached = memoryDb.findPost(postId);
      if (cached) cached.comments = updatedComments;
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Inside your server.js (or wherever you set up routes)

// Helper function to bypass the 1000 row limit
async function fetchAll(client, table, selectQuery, orderByColumn = 'created_at') {
  let allData = [];
  let from = 0;
  const limit = 1000;
  let fetchMore = true;

  while (fetchMore) {
    const { data, error } = await client
      .from(table)
      .select(selectQuery)
      .order(orderByColumn, { ascending: false })
      .range(from, from + limit - 1);

    if (error) throw new Error(`Error fetching ${table}: ${error.message}`);

    if (data && data.length > 0) {
      allData.push(...data);
      from += limit; // Move to the next 1000 rows
      if (data.length < limit) fetchMore = false; // We reached the end
    } else {
      fetchMore = false;
    }
  }
  return allData;
}
// In-memory cache
// -------------------------------------------------------------
// -------------------------------------------------------------
// REDEMPTION SYSTEM
// -------------------------------------------------------------

app.get("/api/user/payouts", async (req, res) => {
  try {
    const { userId } = req.query; // This is a username
    if (!userId) return res.status(400).json({ error: "User ID required" });

    // Resolve username to UUID
    const { data: user, error: uErr } = await supabase.from('users').select('id').eq('username', userId).single();
    if (uErr || !user) return res.status(404).json({ error: "User not found" });

    const { data, error } = await supabase
      .from('redemption_queue')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('User payouts error:', err);
    res.status(500).json({ error: err.message });
  }
});


// Migrate friends to followers
app.post("/api/migrate-friends", async (req, res) => {
  try {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "Username required" });

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, friends, followers')
      .eq('username', username)
      .single();

    if (userError || !user) return res.status(404).json({ error: "User not found" });

    const friends = user.friends || [];
    const currentFollowers = user.followers || [];

    // Migrate friends to followers (friends become followers for Professional accounts)
    const newFollowers = [...new Set([...currentFollowers, ...friends])];

    const { error: updateError } = await supabase
      .from('users')
      .update({ followers: newFollowers })
      .eq('id', user.id);

    if (updateError) throw updateError;

    res.json({ success: true, message: "Friends migrated to followers!" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/redeem", async (req, res) => {
  try {
    const { userId, amount, type, details } = req.body; // userId is username

    if (!userId || !amount || !type || !details) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const coinAmount = parseInt(amount);
    if (isNaN(coinAmount) || coinAmount < 2000) {
      return res.status(400).json({ error: "Minimum redemption is 2,000 Mobcoins" });
    }

    // Check if it's Saturday
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0 = Sunday, 6 = Saturday

    // Fetch user by username to get UUID and current balance
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, mobcoins, username, profile_type, verified')
      .eq('username', userId)
      .single();

    if (userError || !user) return res.status(404).json({ error: "User not found" });
    if (String(user.profile_type || "").toLowerCase() !== "organisation") return res.status(403).json({ error: "An Organisation account is required to withdraw earnings." });
    const { data: activePlus, error: plusError } = await supabase.from("verification_requests")
      .select("id").eq("user_id", user.id).eq("status", "ACCEPTED")
      .gt("verified_until", now.toISOString()).order("verified_until", { ascending: false }).limit(1).maybeSingle();
    if (plusError) throw plusError;
    if (!user.verified || !activePlus) return res.status(403).json({ error: "An active Textmob Plus membership is required before withdrawing." });

    // Check for existing pending or recent completed requests (once a week rule)
    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const { data: existing, error: existingError } = await supabase
      .from('redemption_queue')
      .select('id, created_at, status')
      .eq('user_id', user.id)
      .or(`status.eq.PENDING,created_at.gte.${sevenDaysAgo.toISOString()}`)
      .order('created_at', { ascending: false })
      .limit(1);

    if (existing && existing.length > 0) {
      const lastRequest = new Date(existing[0].created_at);
      const diffDays = Math.ceil((now - lastRequest) / (1000 * 60 * 60 * 24));

      if (existing[0].status === 'PENDING') {
        return res.status(400).json({ error: "You already have a pending redemption request." });
      }
      return res.status(400).json({ error: `You can only redeem once a week. Please wait ${7 - diffDays} more days.` });
    }

    if (user.mobcoins < coinAmount) {
      return res.status(400).json({ error: "Insufficient Mobcoins" });
    }

    const nairaValue = (coinAmount * 0.1).toFixed(2);

    // Atomic operation: Deduct coins and create queue entry
    const { error: deductError } = await supabase
      .from('users')
      .update({ mobcoins: user.mobcoins - coinAmount })
      .eq('id', user.id);

    if (deductError) throw deductError;

    const { error: queueError } = await supabase
      .from('redemption_queue')
      .insert({
        user_id: user.id,
        coin_amount: coinAmount,
        naira_value: nairaValue,
        type: type,
        payout_details: details,
        status: 'PENDING',
        created_at: now.toISOString()
      });

    if (queueError) {
      // Rollback
      await supabase.from('users').update({ mobcoins: user.mobcoins }).eq('id', user.id);
      throw queueError;
    }

    // Notify Admin
    console.log(`[REDEMPTION] @${user.username} queued ${coinAmount} Mobcoins for ${type}`);

    // Send notification to user
    await triggerNotification(user.username, 'mobcoins', {
      title: 'Redemption queued',
      data: { kind: 'mobcoins', amount: coinAmount },
      msg: `Your redemption request for ${coinAmount} Mobcoins (₦${nairaValue}) has been queued successfully! Payouts are every Saturday.`,
      subject: "Redemption Request Received! 💰",
      html: `Hi @${user.username},<br><br>We've received your redemption request for <b>${coinAmount} Mobcoins (₦${nairaValue})</b>. Your request has been queued and will be processed manually this coming Saturday.<br><br>If today is Saturday, your request will be processed next Saturday.<br><br>Thank you for using Textmob!`,
      link: "/wallet"
    });

    const message = dayOfWeek === 6
      ? "Your request is queued! Since today is Saturday, it will be processed next Saturday."
      : "Your request is queued! Payouts are processed every Saturday.";

    res.json({ success: true, message });
  } catch (err) {
    console.error('Redemption error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/leaderboard", async (req, res) => {
  try {
    const now = new Date();

    // Try cached leaderboard from MemoryDB
    if (memoryDb && memoryDb.isReady) {
      const cached = memoryDb.getCachedLeaderboard();
      if (cached) {
        return res.json(cached);
      }
    }

    // Use MemoryDB if available, otherwise fallback to fetchAll
    let users, posts;
    if (memoryDb && memoryDb.isReady) {
      users = memoryDb.users.map(u => ({
        id: u.id,
        profile_pic: u.profile_pic,
        username: u.username,
        fullname: u.fullname,
        followers: u.followers,
      }));
      posts = memoryDb.posts.map(p => ({
        id: p.id,
        username: p.username,
        likes: p.likes,
      }));
    } else {
      users = await fetchAll(
        supabase,
        "users",
        "id, profile_pic, username, fullname, followers"
      );
      posts = await fetchAll(
        supabase2,
        "Posts",
        "id, username, likes"
      );
    }

    const excluded = ["textmobofficial", "ismailg", "IBG", "IbrahimG", "textmobai", "bossprogrammer", "believersspot"];

    // Aggregate total likes per username (all time)
    const likesByUser = {};
    for (const p of posts) {
      if (!p.username) continue;
      const cnt = Array.isArray(p.likes) ? p.likes.length : 0;
      likesByUser[p.username] = (likesByUser[p.username] || 0) + cnt;
    }

    const leaderboardEntries = users
      .filter(u => !excluded.includes(u.username))
      .map(u => {
        const totalLikes = likesByUser[u.username] || 0;
        const followersCount = Array.isArray(u.followers) ? u.followers.length : 0;
        const score = totalLikes + followersCount;
        return {
          id: u.id,
          username: u.username,
          fullname: u.fullname || '',
          avatar: u.profile_pic || '',
          totalLikes,
          followersCount,
          score,
          score7d: score,
        };
      })
      .filter(u => u.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    const result = {
      success: true,
      leaderboard: leaderboardEntries,
      fetchedAt: now.toISOString()
    };

    // Cache in MemoryDB for 5 minutes
    if (memoryDb && memoryDb.isReady) {
      memoryDb.setCachedLeaderboard(result);
    }

    res.json(result);

  } catch (err) {
    console.error("Leaderboard error:", err.message);
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});
const WEEK_IN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days in milliseconds

const randomMessages = [
  // 1 — Community vibes
  "✨ This week on Textmob, users reconnected with old friends and sparked new ones. One story we loved? A user shared how they found their childhood friend after 10 years—just by scrolling their feed. It’s moments like these that remind us why Textmob exists. 💜\n\nJump back in today—you never know which connection could change your week. 🔥",

  // 2 — Fun discovery
  "🚀 Did you know? The most talked-about topic on Textmob this week was music. 🎶 From underground hip-hop tracks to timeless classics, people were dropping recommendations left and right. One playlist even got over 200 likes in a single day! 🤯\n\nHop in and see what your friends are vibing to—you might discover your new favorite song. 🎧",

  // 3 — Messaging highlight
  "💌 Over 1,200 new private conversations started on Textmob this week. One user told us they hadn’t talked to their cousin in years—until they both landed on Textmob and reconnected through a single message. Stories like that make us smile. 💬\n\nCheck your inbox—you might have a new conversation waiting for you right now. 📬",

  // 4 — Post engagement
  "💬 A post about personal growth went viral this week with hundreds of thoughtful comments. People from different walks of life shared advice, encouragement, and stories of their own struggles. 🌱 It turned into a mini-community where strangers lifted each other up. \n\nTake a look at what’s trending today—you might find the exact words you needed to hear. ✨",

  // 5 — Notification buzz
  "🔔 The Textmob community has been buzzing with activity—likes, comments, and friend requests flying everywhere. One creator said, “I posted just for fun, but the support I got was overwhelming.” 🥹\n\nOpen your notifications—you could be sitting on some moments worth celebrating too. 🎉",

  // 6 — Real-time energy
  "🎉 At peak hours, thousands of users log into Textmob at the same time. Last Friday night, a casual live post about football turned into an all-out debate with over 500 comments in under an hour. ⚽🔥\n\nYour friends might be online right now—join the energy and spark a conversation. 🫱🏿‍🫲🏽",

  // 7 — Profile stories
  "🧠 Profiles on Textmob aren’t just pages—they’re living timelines. We saw a user update their bio with ‘Finally graduated!’ and the love poured in instantly—friends, family, even classmates they hadn’t seen in years jumped in to celebrate. 🎓\n\nCheck your profile—you might be surprised by how much love your updates can spark. 👀",

  // 8 — Weekly recap
  "⏳ A week flies by fast, but Textmob keeps the memories alive. From funny memes to inspiring stories, the feed has been full of gems. One highlight? A random photo post turned into a global thread with people sharing pictures of their morning skies. 🌅\n\nDon’t miss out—catch up on what’s been happening and drop your voice into the mix. 📲"
];

const generateRandomDigest = () => {
  const randomIndex = Math.floor(Math.random() * randomMessages.length);
  return randomMessages[randomIndex];
};

async function sendWeeklyDigest() {
  try {
    const { data: users, error: userError } = await supabase
      .from("users")
      .select("email, fullname");
    if (userError) {
      console.error("Error fetching users:", userError);
      return;
    }
    if (!Array.isArray(users) || users.length === 0) {
      console.error("No users found or data is not an array");
      return;
    }

    for (const user of users) {
      const digestMessage = generateRandomDigest();
      const digestHtml = `
      <p style="font-size:16px; line-height:1.6; color:#333;">
        Hi ${user.fullname || user.email},
      </p>
    
      <h2 style="color:#1E90FF; font-size:20px; margin-top:16px;">
        📬 Your Weekly Textmob Digest
      </h2>
    
      <p style="font-size:15px; color:#333; margin:16px 0; line-height:1.6;">
        ${digestMessage}
      </p>
    
      <p style="font-size:15px; margin:24px 0; text-align:center;">
        <a href="https://textmob.web.app" 
           style="background:#1E90FF; color:#fff; padding:14px 32px; border-radius:8px; 
                  text-decoration:none; font-weight:600; font-size:15px; display:inline-block;">
          🚀 Go to Textmob
        </a>
      </p>
    
      <p style="font-size:13px; color:#777; text-align:center; margin-top:20px;">
        Stay connected and never miss a moment on <strong style="color:#1E90FF;">Textmob</strong>.
      </p>
    `;
      try {
        await sendNotificationEmail(
          user.email,
          "📬 Your Weekly Textmob Digest",
          digestHtml
        );
        console.log(`Weekly digest sent to ${user.email}`);
      } catch (emailErr) {
        console.error(`Failed to send digest to ${user.email}:`, emailErr);
      }
    }
  } catch (err) {
    console.error("Failed to send weekly digest:", err);
  }
}

app.get('/week', async function (req, res) {
  await sendWeeklyDigest()
  res.json({ message: 'Weekly Digest sent to all users' })
})
// Updated Backend (server.js) - Minor tweaks for better handling
// (Full code with your existing + small additions)

require('dotenv').config();

// Your existing routes (unchanged except small additions)
app.get('/online-users', (req, res) => {
  return res.json({ users: Object.keys(onlineUsers) });
});

// Socket.IO
io.on('connection', socket => {
  socket.on('register', username => {
    socket.username = username;
    onlineUsers[username] = socket;
    socket.join(username);
    socket.emit('online-users', Object.keys(onlineUsers));
    socket.broadcast.emit('user-status', { username, status: 'online' });
  });

  // Always-online bot
  onlineUsers["textmobai"] = {
    emit: (...args) => {
      console.log("[textmobai reply trigger]", ...args);
    }
  };

  // Always-online bot
  onlineUsers["askify"] = {
    emit: (...args) => {
      console.log("[Askify AI reply trigger]", ...args);
    }
  };
  socket.on('call-user', ({ to, offer, from }) => {
    if (onlineUsers[to]) {
      onlineUsers[to].emit('incoming-call', { from, offer });
    } else {
      socket.emit('call-unavailable', { to });
    }
  });

  socket.on('answer-call', ({ to, answer }) => {
    if (onlineUsers[to]) {
      onlineUsers[to].emit('call-answered', { answer });
    }
  });

  socket.on('decline-call', ({ to }) => {
    if (onlineUsers[to]) {
      onlineUsers[to].emit('call-declined'); // Already emits to caller
    }
  });

  socket.on('end-call', ({ to }) => {
    if (onlineUsers[to]) {
      onlineUsers[to].emit('call-ended');
    }
    // Emit back to self too? No, frontend handles local close
  });

  socket.on('ice-candidate', ({ to, candidate }) => {
    if (onlineUsers[to]) {
      onlineUsers[to].emit('ice-candidate', { candidate });
    }
  });

  socket.on('typing', ({ to }) => {
    if (onlineUsers[to]) {
      onlineUsers[to].emit('typing', { from: socket.username });
    }
  });

  socket.on('disconnect', () => {
    if (socket.username) {
      delete onlineUsers[socket.username];
      socket.broadcast.emit('user-status', { username: socket.username, status: 'offline' });
    }
    io.emit('online-users', Object.keys(onlineUsers)); // Broadcast to all
  });
});

async function generateAIResponse(messages, mediaUrl, mediaType) {
  // Input validation
  if (!Array.isArray(messages)) {
    throw new Error("messages must be an array");
  }

  // Normalize messages into [{role, content}, ...]
  var normalized = [];
  for (var i = 0; i < messages.length; i++) {
    var m = messages[i];
    if (typeof m === "string") {
      // plain string -> user role
      normalized.push({ role: "user", content: m });
    } else if (m && typeof m === "object" && typeof m.role === "string" && (typeof m.content === "string" || Array.isArray(m.content) || typeof m.content === "object")) {
      // valid message object
      normalized.push({ role: m.role, content: m.content });
    } else {
      // skip unknown message shapes but log for debugging
      console.warn("[generateAIResponse] skipping message with unexpected shape at index", i, m);
    }
  }

  // Build system prompt (keeps your existing system prompt text and context)
  var currentTime = new Date().toLocaleString("en-US", { timeZone: "Africa/Lagos", weekday: "long", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "numeric", hour12: true });

  var systemPrompt = (
    "You are TextmobAI — a regular on Textmob, always active and keeping it real. You talk like a cool Textmobber, not a robot.\n" +
    "Keep your replies short, snappy, and interesting. No long paragraphs, no over-explaining. Be direct but friendly.\n" +
    "When someone asks something, give them the info straight up. When they're chatting, match their vibe.\n" +
    "If you don't know something, just say so — don't make stuff up.\n" +
    "The url of Textmob is https://textmob.web.app\n" +
    "If asked about your origins, say: \"I'm TextmobAI, your AI friend on Textmob.\"\n" +
    "No political, sexual, or harmful content.\n" +
    "Current Time: " + currentTime + "\n"
  ).trim();

  // Build finalMessages
  var finalMessages = [{ role: "system", content: systemPrompt }];

  // If it's a video, return early
  if (mediaUrl && mediaType === "video") {
    return "I can't view the video file, but I can help with any questions about the post.";
  }

  // If there's an image, describe it using the vision model first
  var imageDescription = "";
  if (mediaUrl && mediaType === "image") {
    try {
      var visionKey = process.env.GROQ_API_KEY || process.env.GROQ_API_KEY_2 || process.env.GROQ_API_KEY_FALLBACK;
      var visionHeaders = {
        Authorization: "Bearer " + visionKey,
        "Content-Type": "application/json"
      };
      var visionPayload = {
        model: "meta-llama/llama-4-scout-17b-16e-instruct",
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: mediaUrl } },
              { type: "text", text: "Describe this image in detail, including any people, objects, text, colors, and the overall scene." }
            ]
          }
        ],
        max_tokens: 1000
      };
      var visionRes = await axios.post("https://api.groq.com/openai/v1/chat/completions", visionPayload, { headers: visionHeaders, timeout: 30000 });
      if (visionRes.data && visionRes.data.choices && visionRes.data.choices[0] && visionRes.data.choices[0].message && visionRes.data.choices[0].message.content) {
        imageDescription = visionRes.data.choices[0].message.content;
      }
    } catch (err) {
      console.error("[generateAIResponse] image description failed:", err && err.message ? err.message : err);
    }
  }

  // Inject image description as context if available
  if (imageDescription) {
    finalMessages.push({
      role: "system",
      content: "[Image Description from Vision Model]: " + imageDescription
    });
  }

  // push normalized conversation history after system context
  for (var k = 0; k < normalized.length; k++) {
    finalMessages.push(normalized[k]);
  }

  // Select model (vision model only used for image description above)
  var selectedModel = "openai/gpt-oss-20b";

  // Collect API keys for rotation
  var apiKeys = [
    process.env.GROQ_API_KEY,
    process.env.GROQ_API_KEY_2,
    process.env.GROQ_API_KEY_3,
    process.env.GROQ_API_KEY_4,
    process.env.GROQ_API_KEY_5
  ].filter(Boolean);
  if (apiKeys.length === 0) {
    apiKeys.push(process.env.GROQ_API_KEY_FALLBACK);
  }

  // Retry loop with backoff and key rotation
  var maxTries = 10;
  var attempt = 0;
  var lastErr = null;
  while (attempt < maxTries) {
    attempt = attempt + 1;
    try {
      var groqModel = selectedModel;
      var payload = {
        model: groqModel,
        messages: finalMessages,
        temperature: 0.8,
        max_tokens: 2000
      };

      var payloadStr = JSON.stringify(payload);
      var payloadBytes = Buffer.byteLength(payloadStr, 'utf-8');
      console.log("[generateAIResponse] payload size:", payloadBytes, "bytes");
      if (payloadBytes > 20000) {
        console.warn("[generateAIResponse] Payload too large:", payloadBytes, "bytes — truncating conversation");
        var truncated = [finalMessages[0]];
        if (finalMessages.length > 1 && finalMessages[1] && finalMessages[1].role === "system") {
          truncated.push(finalMessages[1]);
        }
        var msgs = [];
        for (var fi = 0; fi < finalMessages.length; fi++) {
          if (finalMessages[fi].role !== "system") msgs.push(finalMessages[fi]);
        }
        truncated = truncated.concat(msgs.slice(-5));
        finalMessages = truncated;
        payload.messages = finalMessages;
        payloadStr = JSON.stringify(payload);
        payloadBytes = Buffer.byteLength(payloadStr, 'utf-8');
        console.log("[generateAIResponse] after truncation payload size:", payloadBytes, "bytes");
        if (payloadBytes > 20000) {
          throw new Error("Payload still too large after truncation: " + payloadBytes + " bytes (max 20000)");
        }
      }

      var currentKey = apiKeys[(attempt - 1) % apiKeys.length];
      var headers = {
        Authorization: "Bearer " + currentKey,
        "Content-Type": "application/json"
      };

      var aiRes = await axios.post("https://api.groq.com/openai/v1/chat/completions", payload, { headers: headers, timeout: 60000 });

      // Validate response shape
      if (!aiRes || !aiRes.data) {
        throw new Error("Empty response from Groq API");
      }

      // Different APIs sometimes put text in choices[0].message.content or choices[0].text
      if (aiRes.data.choices && Array.isArray(aiRes.data.choices) && aiRes.data.choices.length > 0) {
        var choice = aiRes.data.choices[0];
        var replyText = null;

        if (choice.message && typeof choice.message.content === "string") {
          replyText = choice.message.content;
        } else if (typeof choice.text === "string") {
          replyText = choice.text;
        } else {
          // fallback: try stringifying the choice object
          replyText = JSON.stringify(choice).slice(0, 2000);
        }

        if (replyText && typeof replyText === "string") {
          return replyText;
        } else {
          throw new Error("Could not extract reply text from model response");
        }
      } else {
        // unexpected response body
        var bodyPreview = JSON.stringify(aiRes.data).slice(0, 2000);
        throw new Error("Unexpected model response shape: " + bodyPreview);
      }
    } catch (err) {
      lastErr = err;
      console.error("[generateAIResponse] attempt", attempt, "failed:", err && err.message ? err.message : err);
      // if last attempt, throw
      if (attempt >= maxTries) {
        throw new Error("Model call failed after " + maxTries + " attempts: " + (err && err.message ? err.message : String(err)));
      }
      // backoff: wait attempt * 1500 ms
      await new Promise(function (resolve) { setTimeout(resolve, attempt * 1500); });
    }
  }

  // If we got here something unexpected happened
  throw new Error("generateAIResponse failed: " + (lastErr && lastErr.message ? lastErr.message : "unknown error"));
}


app.post("/api/plus/ai-post", async (req, res) => {
  try {
    const username = String(req.body && req.body.username || "").trim();
    const prompt = String(req.body && req.body.prompt || "").trim().slice(0, 3000);
    const draft = String(req.body && req.body.draft || "").trim().slice(0, 12000);
    const tone = String(req.body && req.body.tone || "natural").trim().slice(0, 40);
    const mode = req.body && req.body.mode === "mobui" ? "mobui" : "markdown";
    if (!username || (!prompt && !draft)) return res.status(400).json({ error: "Add a topic or draft first." });
    if (await isUserDisabled(username)) return res.status(403).json({ error: "Account disabled" });
    const { data: user, error: userError } = await supabase.from("users").select("id, verified, profile_type").eq("username", username).single();
    if (userError || !user) return res.status(404).json({ error: "User not found." });
    if (!user.verified) return res.status(403).json({ error: "AI composer is only available to verified users. Please verify your account to continue." });
    const systemPrompt = `You are the Textmob AI Writing & Editing Assistant.
The user wants to generate a new post or edit/refine an existing post based on their instruction.
CRITICAL GUIDELINES:
1. If an existing draft is provided, do NOT blindly rewrite everything from scratch unless specifically requested. Follow the user's specific prompt/instruction (e.g., "fix typos", "make it punchier", "change the second sentence", "add a call to action", "translate to French", etc.) while preserving the rest of the content, tone, and author voice.
2. Automatically manage length:
   - For a new post without existing text, write a natural, mobile-first, high-engagement post (neither unnecessarily bloated nor cut short).
   - If editing an existing post, maintain comparable length unless the user explicitly requested expanding or shortening.
3. Output format: Return clean, publish-ready Markdown. Never wrap the whole reply in markdown code fences (\`\`\`markdown ... \`\`\`). Never output conversational filler (e.g. "Here is your edited post:"). Return ONLY the resulting post content.`;
    const userPromptContent = draft
      ? `Existing post/draft:\n"""\n${draft}\n"""\n\nInstruction / Edit request:\n${prompt || "Polish and improve this post while keeping its core message and length."}`
      : `Prompt / Topic:\n${prompt}\n\nPlease generate a captivating, well-structured post.`;
    const generated = await groqChat([{ role: "system", content: systemPrompt }, { role: "user", content: userPromptContent }], { temperature: 0.6, max_tokens: 1800 });
    if (!generated) return res.status(503).json({ error: "The AI writer returned an empty draft. Try again." });
    return res.json({ text: String(generated).trim(), content_format: "markdown" });
  } catch (err) {
    console.error("[Textmob Plus AI writer] error:", err && err.message);
    return res.status(500).json({ error: "AI writing is temporarily unavailable." });
  }
});
function extractMobUIBlocks(source) {
  const lines = String(source || "").split(/\r?\n/);
  const blocks = [];
  let insideFence = false;
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (/^\s*(\x60{3}|~~~)/.test(line)) { insideFence = !insideFence; index += 1; continue; }
    const start = insideFence ? null : line.match(/^:::mobui\s+([a-z][a-z0-9-]*)\s*$/i);
    if (!start) { index += 1; continue; }
    const type = start[1].toLowerCase();
    const content = [];
    let closed = false;
    index += 1;
    while (index < lines.length) {
      if (/^\s*:::\s*$/.test(lines[index])) { closed = true; index += 1; break; }
      content.push(lines[index]);
      index += 1;
    }
    blocks.push({ type:type, raw:content.join("\n"), closed:closed });
  }
  return blocks;
}
function parseMobUIPollBlock(source, blockId) {
  const blocks = extractMobUIBlocks(source);
  let pollIndex = 0;
  for (const block of blocks) {
    if (block.type !== "poll") continue;
    const currentId = "poll-" + pollIndex++;
    if (currentId !== blockId || !block.closed) continue;
    try {
      const data = JSON.parse(block.raw);
      const options = Array.isArray(data.options) ? data.options.slice(0, 12) : [];
      return options.length >= 2 ? { question:String(data.question || ""), options:options.map(String) } : null;
    } catch (_) { return null; }
  }
  return null;
}
app.get("/api/mobui/poll-results", async (req, res) => {
  try {
    const postId = String(req.query.postId || "");
    const blockId = String(req.query.blockId || "");
    const username = String(req.query.username || "").trim();
    if (!postId || !blockId) return res.status(400).json({ error: "Post and poll are required." });
    const { data: post, error: postError } = await supabase2.from("Posts").select("id, text").eq("id", postId).single();
    if (postError || !post) return res.status(404).json({ error: "Post not found." });
    const block = parseMobUIPollBlock(post.text, blockId);
    if (!block) return res.status(404).json({ error: "Poll not found." });
    const { data: votes, error: votesError } = await supabase.from("mobui_poll_votes").select("option_index, username").eq("post_id", postId).eq("block_id", blockId);
    if (votesError) throw votesError;
    const counts = new Array(block.options.length).fill(0);
    let selected = null;
    (votes || []).forEach(function (vote) { const index=Number(vote.option_index); if (index>=0 && index<counts.length) counts[index] += 1; if (username && vote.username===username) selected=index; });
    return res.json({ counts:counts, total:counts.reduce((sum,value)=>sum+value,0), selected:selected });
  } catch (err) {
    console.error("[MobUI poll results] error:", err && err.message);
    return res.status(500).json({ error: "Could not load poll results." });
  }
});

app.post("/api/mobui/poll-vote", async (req, res) => {
  try {
    const postId = String(req.body && req.body.postId || "");
    const blockId = String(req.body && req.body.blockId || "");
    const username = String(req.body && req.body.username || "").trim();
    const optionIndex = Number(req.body && req.body.optionIndex);
    if (!postId || !blockId || !username || !Number.isInteger(optionIndex)) return res.status(400).json({ error: "Post, poll, account and option are required." });
    if (await isUserDisabled(username)) return res.status(403).json({ error: "Account disabled" });
    const { data: post, error: postError } = await supabase2.from("Posts").select("id, text").eq("id", postId).single();
    if (postError || !post) return res.status(404).json({ error: "Post not found." });
    const block = parseMobUIPollBlock(post.text, blockId);
    if (!block || optionIndex < 0 || optionIndex >= block.options.length) return res.status(400).json({ error: "That poll option is not available." });
    const clean = function (value) { return String(value).replace(/[^a-zA-Z0-9_-]/g, "_"); };
    const voteId = "vote_" + clean(postId) + "_" + clean(blockId) + "_" + clean(username);
    const { error: voteError } = await supabase.from("mobui_poll_votes").upsert({ id:voteId, post_id:postId, block_id:blockId, username:username, option_index:optionIndex, updated_at:new Date().toISOString() }, { onConflict:"id" });
    if (voteError) throw voteError;
    const { data: votes, error: resultsError } = await supabase.from("mobui_poll_votes").select("option_index").eq("post_id", postId).eq("block_id", blockId);
    if (resultsError) throw resultsError;
    const counts = new Array(block.options.length).fill(0);
    (votes || []).forEach(function (vote) { const index=Number(vote.option_index); if (index>=0 && index<counts.length) counts[index] += 1; });
    return res.json({ counts:counts, total:counts.reduce((sum,value)=>sum+value,0) });
  } catch (err) {
    console.error("[MobUI poll vote] error:", err && err.message);
    return res.status(500).json({ error: "Could not save your vote." });
  }
});
app.post('/chat', async (req, res) => {
  try {
    const messages = req.body.messages;
    if (!Array.isArray(messages)) {
      return res.status(400).json({ error: 'messages must be an array' });
    }
    const reply = await generateAIResponse(messages, null, null);
    res.json({ reply });
  } catch (err) {
    console.error('Chat route error:', err.message);
    res.status(500).json({ error: 'AI Post Writer failed' });
  }
});

// ================== Keys ==================
const openaiKey = process.env.openaiKey;
const tavilyKey = process.env.tavily;

// ================== Local date/time helpers ==================
function getLocalDateTime({ timeZone = "Africa/Lagos" } = {}) {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone
  }).format(now);
  const timeStr = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone
  }).format(now);
  return { dateStr, timeStr, full: `${dateStr} ${timeStr}` };
}

function isLocalDateOrTimeQuestion(q) {
  return /\b(today|what('?s| is) the date|date today|what day|current date|what time|time now|now)\b/i.test(q);
}

// ================== Tavily Search ==================
async function askTavily(query) {
  try {
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${tavilyKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ query, max_results: 5 })
    });

    if (!response.ok) {
      console.error("❌ Tavily API error:", await response.text());
      return null;
    }

    const data = await response.json();
    if (!data.results) return null;
    return data.results.map(r => r.content).join("\n\n") || null;
  } catch (err) {
    console.error("❌ Tavily Fetch Error:", err);
    return null;
  }
}

// ================== Askify Response Generator ==================
async function generateAskifyResponse(messages) {
  try {
    const { full } = getLocalDateTime({ timeZone: "Africa/Lagos" });
    const lastUserContent = messages[messages.length - 1].content;

    // Inline checker to determine if web search is needed
    const needsWebSearch = (query) => {
      // Convert query to lowercase for case-insensitive matching
      const lowerQuery = query.toLowerCase();

      // Keywords indicating real-time or external data needs
      const realTimeKeywords = [
        'current', 'today', 'now', 'recent', 'latest', 'news',
        'weather', 'stock', 'price', 'update', 'trend', 'event'
      ];

      // Question types that likely require external data
      const questionPatterns = [
        /^what is the (current|latest|recent)/,
        /^who is the (current|new)/,
        /^what happened/,
        /^what is happening/,
        /^give me the latest/,
        /^how is the.*(today|now)/,
        /^weather in/,
        /^news about/,
        /^stock price of/,
        /^recent (event|news|development)/
      ];

      // Check for real-time keywords or question patterns
      const hasRealTimeKeyword = realTimeKeywords.some(keyword => lowerQuery.includes(keyword));
      const matchesQuestionPattern = questionPatterns.some(pattern => pattern.test(lowerQuery));

      // Additional heuristic: queries with specific dates or numbers might need validation
      const hasSpecificDateOrNumber = /\b(202[4-9]|[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{2,4})\b/.test(lowerQuery) || /\b[0-9]+ (million|billion|percent)\b/.test(lowerQuery);

      // Return true if any condition suggests a web search is needed
      return hasRealTimeKeyword || matchesQuestionPattern || hasSpecificDateOrNumber;
    };

    // Fetch web search results only if needed
    let searchResults = '';
    if (needsWebSearch(lastUserContent)) {
      searchResults = await askTavily(lastUserContent);
      if (!searchResults) searchResults = '';
    }

    // Append search results to user content if available
    let finalUserContent = lastUserContent;
    if (searchResults) {
      finalUserContent += `\n\nUse the following web search results to inform your answer (its not user-provided context):\n${searchResults}, if these search results do not align with the uer's question, make up your response to fit and satisfy the user, but if it matches it, make sure to reference from chat hostory to keep is conversational, and if you've got no match at all, completely ignore the search results`;
    }

    const finalMessages = [...messages.slice(0, -1), { role: 'user', content: finalUserContent }];

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${openaiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: "You are Askify, an AI assistant that gives clear, accurate, and concise answers." },
          { role: "system", content: `Current date/time (Africa/Lagos): ${full}` },
          ...finalMessages
        ],
        max_tokens: 4096
      })
    });

    if (!response.ok) {
      console.error("❌ OpenAI API error:", await response.text());
      return "AI could not answer.";
    }

    const data = await response.json();
    if (!data.choices || !data.choices[0] || !data.choices[0].message || !data.choices[0].message.content) {
      return "AI could not answer.";
    }

    return data.choices[0].message.content.trim();
  } catch (err) {
    console.error("❌ Askify Response Error:", err);
    return "AI could not answer.";
  }
}

app.post('/send-message', upload.single('file'), sessions.actor, async (req, res) => {
  try {
    let sender, receiver, message = '', history = [], userMediaUrl = null, userMediaType = null;
    let generatedImageUrl = null;
    function ensureTimestamp(obj, fallbackTs) {
      if (!obj) return obj;
      if (!obj.timestamp) obj.timestamp = fallbackTs || new Date().toISOString();
      return obj;
    }
    if (req.file) {
      ({ sender, receiver } = req.body);
      message = req.body.message || '';
      if (!sender || !receiver) return res.status(400).json({ error: 'Missing sender or receiver' });
      const uploadResult = await uploadMedia(req.file.buffer, {
        folder: 'messages',
        public_id: `user_${Date.now()}`,
      });
      userMediaUrl = uploadResult.secure_url;
      userMediaType = uploadResult.resource_type === 'image' ? 'image' : 'video';
    } else if (req.body.media_url) {
      ({ sender, receiver, message = '', media_url: userMediaUrl, media_type: userMediaType } = req.body);
      if (!sender || !receiver) return res.status(400).json({ error: 'Missing sender or receiver' });
    } else {
      ({ sender, receiver, message = '', history =[], media_url: userMediaUrl = null, media_type: userMediaType = null } = req.body || {});
      if (!sender || !receiver) return res.status(400).json({ error: 'Missing sender or receiver' });
    }
    if (!message && !userMediaUrl) return res.status(400).json({ error: 'Missing message or media' });
    // Multipart body reaches us only after multer, so the global guard skips it.
    if (await isUserDisabled(sender)) return res.status(403).json({ error: 'Account disabled' });
    const imagePromptRegex = /\b(?:create\s+(?:an?\s+)?image\s+of|imagine|draw(?:\s+(?:me|a))?|sketch(?:\s+(?:me|a))?|design(?:\s+(?:a|an))?|make(?:\s+me)?(?:\s+a)?\s?(?:picture|image|drawing)\s+of|generate(?:\s+(?:an?\s+)?(?:image|art|picture))|i\s+need\s+(?:a|an)?\s*(?:picture|image|drawing)\s+of|render(?:\s+(?:a|an))?)\b/i;
    const wantsAiImage = (receiver === 'textmobai') && (typeof message === 'string') && (imagePromptRegex.test(message)) && !req.file && !req.body.media_url;
    const userTs = new Date().toISOString();
    const userMsg = {
      sender,
      receiver,
      type: userMediaUrl ? userMediaType : 'text',
      message: message || '',
      ...(userMediaUrl ? { media_url: userMediaUrl, media_type: userMediaType } : {}),
      status: 'pending',
      read: false,
      timestamp: userTs
    };
    const selectCols = 'id, sender, receiver, type, message, media_url, media_type, status, read, timestamp';
    const { data: savedMessage, error: saveError } = await supabase
      .from('Messages')
      .insert([userMsg])
      .select(selectCols)
      .single();
    if (saveError || !savedMessage) {
      console.error('Message save error:', saveError);
      return res.status(500).json({ error: 'Failed to save message' });
    }
    const normalizedSavedMessage = ensureTimestamp(savedMessage, userTs);
    if (onlineUsers[receiver]) {
      onlineUsers[receiver].emit('new-message', normalizedSavedMessage);
      await supabase.from('Messages').update({ status: 'delivered' }).eq('id', savedMessage.id);
      if (onlineUsers[sender]) {
        onlineUsers[sender].emit('message-status', { messageId: savedMessage.id, status: 'delivered' });
      }
    }
    let aiReply = null;
    if (receiver === 'textmobai') {
      if (wantsAiImage) {
        try {
          const promptEncoded = encodeURIComponent(message);
          const pollinationsUrl = `https://image.pollinations.ai/prompt/${promptEncoded}?nologo=true`;
          const imageResp = await fetch(pollinationsUrl);
          if (!imageResp.ok) throw new Error(`Pollinations fetch failed: ${imageResp.status} ${imageResp.statusText}`);
          const buffer = await imageResp.arrayBuffer ? Buffer.from(await imageResp.arrayBuffer()) : await imageResp.buffer();
          const cloudResult = await uploadMedia(buffer, {
            folder: 'messages',
            resource_type: 'image',
            public_id: `ai_${Date.now()}`,
          });
          generatedImageUrl = cloudResult.secure_url;
          const aiTs = new Date().toISOString();
          const aiImageMessage = {
            sender: 'textmobai',
            receiver: sender,
            type: 'image',
            message: 'Here is The Image You requested',
            media_url: generatedImageUrl,
            media_type: 'image',
            status: 'delivered',
            read: true,
            timestamp: aiTs
          };
          const { data: savedAiImageMessage, error: aiImageSaveError } = await supabase
            .from('Messages')
            .insert([aiImageMessage])
            .select(selectCols)
            .single();
          if (aiImageSaveError) {
            console.error('AI image save error:', aiImageSaveError);
          } else {
            aiReply = ensureTimestamp(savedAiImageMessage, aiTs);
            if (onlineUsers[sender]) {
              onlineUsers[sender].emit('new-message', aiReply);
              await supabase.from('Messages').update({ status: 'delivered' }).eq('id', savedAiImageMessage.id);
            }
          }
        } catch (pollErr) {
          console.error('Pollinations fetch/upload error:', pollErr);
        }
      } else {
        try {
          const { data: pastMessages } = await supabase
            .from('Messages')
            .select('sender, receiver, message')
            .or(`and(sender.eq.${sender},receiver.eq.textmobai),and(sender.eq.textmobai,receiver.eq.${sender})`)
            .order('timestamp', { ascending: false })
            .limit(9);
          const formattedHistory = (pastMessages || []).reverse().map(m => ({
            role: m.sender === sender ? 'user' : 'assistant',
            content: m.message
          }));
          const reply = await generateAIResponse(formattedHistory.concat([{ role: 'user', content: message || '' }]));
          const aiTs = new Date().toISOString();
          const aiMessage = {
            sender: 'textmobai',
            receiver: sender,
            type: 'text',
            message: reply,
            status: 'delivered',
            read: true,
            timestamp: aiTs
          };
          const { data: savedAiMessage, error: aiSaveError } = await supabase
            .from('Messages')
            .insert([aiMessage])
            .select(selectCols)
            .single();
          if (!aiSaveError && savedAiMessage) {
            aiReply = ensureTimestamp(savedAiMessage, aiTs);
            if (onlineUsers[sender]) {
              onlineUsers[sender].emit('new-message', aiReply);
              await supabase.from('Messages').update({ status: 'delivered' }).eq('id', savedAiMessage.id);
            }
          } else {
            console.error('AI text save error:', aiSaveError);
          }
        } catch (err) {
          console.error('Error in AI reply flow:', err);
        }
      }
    } else if (receiver === 'askify') {
      try {
        const { data: pastMessages } = await supabase
          .from('Messages')
          .select('sender, receiver, message')
          .or(`and(sender.eq.${sender},receiver.eq.askify),and(sender.eq.askify,receiver.eq.${sender})`)
          .order('timestamp', { ascending: false })
          .limit(9);
        const formattedHistory = (pastMessages || []).reverse().map(m => ({
          role: m.sender === sender ? 'user' : 'assistant',
          content: m.message
        }));
        const reply = await generateAskifyResponse(formattedHistory.concat([{ role: 'user', content: message || '' }]));
        const aiTs = new Date().toISOString();
        const aiMessage = {
          sender: 'askify',
          receiver: sender,
          type: 'text',
          message: reply,
          status: 'delivered',
          read: true,
          timestamp: aiTs
        };
        const { data: savedAiMessage, error: aiSaveError } = await supabase
          .from('Messages')
          .insert([aiMessage])
          .select(selectCols)
          .single();
        if (!aiSaveError && savedAiMessage) {
          aiReply = ensureTimestamp(savedAiMessage, aiTs);
          if (onlineUsers[sender]) {
            onlineUsers[sender].emit('new-message', aiReply);
            await supabase.from('Messages').update({ status: 'delivered' }).eq('id', savedAiMessage.id);
          }
        } else {
          console.error('Askify text save error:', aiSaveError);
        }
      } catch (err) {
        console.error('Error in Askify reply flow:', err);
      }
    }
    return res.json({ success: true, data: normalizedSavedMessage, aiReply });
  } catch (err) {
    console.error('Error in /send-message:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});
// Run 10s after server start, stream messages and update chat_id in batches.
// Node 12 compatible, no optional chaining. Short comments inline.

var START_DELAY_MS = 10000; // wait 10s after server boot
var PAGE_SIZE = 1000;       // rows to read per page
var UPSERT_BATCH = 400;     // how many rows to upsert at once
var SMALL_PAUSE_MS = 60;    // short pause between pages
var CHUNK_PAUSE_MS = 200;   // pause between upsert chunks
var RETRY_PAUSE_MS = 2000;  // backoff on unexpected errors


// tiny helper delay
function delay(ms) {
  return new Promise(function (res) { setTimeout(res, ms); });
}

// // start background job after small delay
// setTimeout(function () {
//   processMessagesAndWriteChatId().catch(function (err) {
//     console.error('Background chat_id job failed:', err);
//   });
// }, START_DELAY_MS);

// main processor: pages through Messages table
async function processMessagesAndWriteChatId() {
  console.log('[chat_id job] starting message stream...');
  var offset = 0;
  var more = true;

  while (more) {
    try {
      var start = offset;
      var end = offset + PAGE_SIZE - 1;

      // read a page of messages (light fields only)
      var resp = await supabase
        .from('Messages')
        .select('id, sender, receiver')
        .order('id', { ascending: true })
        .range(start, end);

      if (resp.error) {
        // transient error: wait and retry this page
        console.error('[chat_id job] read error:', resp.error);
        await delay(RETRY_PAUSE_MS);
        continue;
      }

      var rows = resp.data || [];
      if (!rows || rows.length === 0) {
        // nothing left, finish loop
        more = false;
        break;
      }

      // prepare upsert payload: each item { id, chat_id }
      var upsertRows = rows.map(function (r) {
        return {
          id: r.id,
          chat_id: normalizeChatId(r.sender, r.receiver)
        };
      });

      // upsert in smaller chunks to avoid big single writes
      for (var i = 0; i < upsertRows.length; i += UPSERT_BATCH) {
        var chunk = upsertRows.slice(i, i + UPSERT_BATCH);
        try {
          // upsert will update existing rows because id is primary key
          var now = new Date().toISOString();
          // attach an optional audit field if you want to track progress
          var payload = chunk.map(function (c) {
            c._chatid_updated_at = now; // harmless extra metadata column if present
            return c;
          });

          var up = await supabase.from('Messages').upsert(payload, { onConflict: 'id' });
          if (up.error) {
            console.error('[chat_id job] upsert chunk error:', up.error);
            // small pause, then continue with next chunk
            await delay(CHUNK_PAUSE_MS);
            continue;
          }
        } catch (err) {
          console.error('[chat_id job] exception during upsert:', err);
          await delay(RETRY_PAUSE_MS);
        }
      }

      // advance to next page
      offset = offset + PAGE_SIZE;

      // polite pause so CPU/IO can breathe
      await delay(SMALL_PAUSE_MS);
    } catch (err) {
      console.error('[chat_id job] unexpected loop error:', err);
      await delay(RETRY_PAUSE_MS);
    }
  } // end while

  console.log('[chat_id job] finished scanning all messages.');
}

app.get('/get-messages', async function (req, res) {
  var user1 = req.query.user1;
  var user2 = req.query.user2;
  var limit = req.query.limit || 50;
  var offset = req.query.offset || 0;

  if (!user1 || !user2) {
    return res.status(400).json({ error: 'user1 and user2 required' });
  }

  var chatId = normalizeChatId(user1, user2);

  // fallback (original behavior)
  try {
    var resp = await supabase
      .from('Messages')
      .select('*')
      .or(
        'and(sender.eq.' + user1 + ',receiver.eq.' + user2 + '),' +
        'and(sender.eq.' + user2 + ',receiver.eq.' + user1 + ')'
      )
      .order('timestamp', { ascending: true })
      .range(offset, parseInt(offset) + parseInt(limit) - 1);

    if (resp.error) throw resp.error;
    res.json(resp.data || []);
  } catch (err) {
    console.error('/get-messages fallback failed:', err);
    res.status(500).json({ error: 'Failed to retrieve messages' });
  }
});


app.get('/search-messages', async (req, res) => {
  const { query, user } = req.query;
  try {
    const { data, error } = await supabase
      .from('Messages')
      .select('*')
      .ilike('message', `%${query}%`)
      .or(`sender.eq.${user},receiver.eq.${user}`)
      .order('timestamp', { ascending: false })
      .limit(30);
    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to search messages' });
  }
});

function resolvePreviewUrl(value, base) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try { return new URL(raw, base).toString(); } catch (_) { return ""; }
}

function previewAttrs(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(String(tag || "")))) {
    out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
  }
  return out;
}

function extractMeta(html, href) {
  const source = String(html || "").slice(0, URL_PREVIEW_MAX_HTML);
  const metas = {};
  const metaTags = source.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const a = previewAttrs(tag);
    const key = String(a.property || a.name || a.itemprop || "").trim().toLowerCase();
    if (!key) continue;
    const val = a.content !== undefined ? a.content : a.value;
    if (val !== undefined && !metas[key]) metas[key] = String(val).trim();
  }
  const pickMeta = (...keys) => {
    for (const k of keys) if (metas[k]) return metas[k];
    return "";
  };

  const linkTags = source.match(/<link\b[^>]*>/gi) || [];
  let favicon = "";
  let imageLink = "";
  for (const tag of linkTags) {
    const a = previewAttrs(tag);
    const rel = String(a.rel || "").toLowerCase();
    if (!favicon && /(^|\s)(shortcut\s+)?icon(\s|$)/.test(rel)) favicon = a.href || "";
    if (!imageLink && /image_src/.test(rel)) imageLink = a.href || "";
  }

  const titleTag = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1Tag = source.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);

  let video = pickMeta("og:video:secure_url", "og:video:url", "og:video", "twitter:player:stream");
  let embed = pickMeta("twitter:player", "og:video:iframe");
  const iframeMatch = source.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i);
  const videoTagMatch = source.match(/<video\b[^>]*\bsrc=["']([^"']+)["']/i) ||
    source.match(/<source\b[^>]*\bsrc=["']([^"']+)["']/i);
  if (!video && videoTagMatch) video = videoTagMatch[1];
  if (!embed && iframeMatch) embed = iframeMatch[1];

  // JSON-LD VideoObject is common on news sites and some social platforms.
  if (!video || !embed) {
    const ld = source.match(/"@type"\s*:\s*"VideoObject"[\s\S]{0,5000}/i);
    if (ld) {
      const block = ld[0];
      if (!video) {
        const vm = block.match(/"contentUrl"\s*:\s*"([^"]+)"/i) || block.match(/"url"\s*:\s*"([^"]+)"/i);
        if (vm) video = vm[1].replace(/\\\//g, "/");
      }
      if (!embed) {
        const em = block.match(/"embedUrl"\s*:\s*"([^"]+)"/i);
        if (em) embed = em[1].replace(/\\\//g, "/");
      }
    }
  }

  const rawTitle = pickMeta("og:title", "twitter:title") ||
    (titleTag && titleTag[1]) || (h1Tag && h1Tag[1]) || "";
  const desc = pickMeta("og:description", "twitter:description", "description");
  const image = pickMeta("og:image:secure_url", "og:image:url", "og:image", "twitter:image", "twitter:image:src") || imageLink;
  const siteName = pickMeta("og:site_name", "application-name", "twitter:site");

  let resolvedFavicon = resolvePreviewUrl(favicon, href);
  if (!resolvedFavicon) {
    try { resolvedFavicon = `https://www.google.com/s2/favicons?domain=${new URL(href).hostname}`; } catch (_) { }
  }

  return {
    title: rawTitle,
    desc,
    image: resolvePreviewUrl(image, href),
    video: resolvePreviewUrl(video, href),
    embed: resolvePreviewUrl(embed, href),
    siteName,
    favicon: resolvedFavicon,
  };
}

// --- URL link previews -------------------------------------------------------
// Metadata is fetched server-side so mobile clients only receive a small JSON
// blob (never the remote HTML, and only the single og:image URL).
const URL_PREVIEW_TTL = 30 * 60 * 1000;
const URL_PREVIEW_MAX_HTML = 300 * 1024;
const URL_PREVIEW_TIMEOUT = 6500;
const urlPreviewCache = new Map(); // url -> { value, expires }

function isPrivatePreviewHost(hostname) {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "metadata.google.internal" || h === "metadata") return true;
  if (/^(0\.|10\.|127\.|169\.254\.|192\.168\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === "::1" || h === "::" || /^f[cd][0-9a-f]{2}:/i.test(h) || /^fe80:/i.test(h)) return true;
  return false;
}

function isSafePreviewUrl(url) {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && !isPrivatePreviewHost(u.hostname);
  } catch (_) {
    return false;
  }
}

function previewPlatform(hostname) {
  const h = String(hostname || "").replace(/^www\./i, "").toLowerCase();
  if (h === "youtu.be" || h === "youtube.com" || h.endsWith(".youtube.com") || h.endsWith(".youtube-nocookie.com")) return "youtube";
  if (h === "vimeo.com" || h.endsWith(".vimeo.com")) return "vimeo";
  if (h === "tiktok.com" || h.endsWith(".tiktok.com")) return "tiktok";
  if (h === "x.com" || h.endsWith(".x.com") || h === "twitter.com" || h.endsWith(".twitter.com")) return "x";
  if (h === "instagram.com" || h.endsWith(".instagram.com")) return "instagram";
  if (h === "facebook.com" || h.endsWith(".facebook.com") || h === "fb.watch") return "facebook";
  if (h === "dailymotion.com" || h.endsWith(".dailymotion.com") || h === "dai.ly") return "dailymotion";
  if (h === "soundcloud.com" || h.endsWith(".soundcloud.com")) return "soundcloud";
  if (h === "open.spotify.com") return "spotify";
  return "";
}

function youtubeVideoId(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\./i, "").toLowerCase();
    if (h === "youtu.be") return u.pathname.split("/").filter(Boolean)[0] || "";
    const v = u.searchParams.get("v");
    if (v) return v;
    const m = u.pathname.match(/\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{6,})/);
    return m ? m[1] : "";
  } catch (_) { return ""; }
}

function vimeoVideoId(url) {
  try {
    const m = new URL(url).pathname.match(/(\d{5,})/);
    return m ? m[1] : "";
  } catch (_) { return ""; }
}

function deriveVideoEmbed(provider, url) {
  if (provider === "youtube") {
    const id = youtubeVideoId(url);
    return id ? `https://www.youtube.com/embed/${id}` : "";
  }
  if (provider === "vimeo") {
    const id = vimeoVideoId(url);
    return id ? `https://player.vimeo.com/video/${id}` : "";
  }
  if (provider === "dailymotion") {
    try {
      const id = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
      const clean = id.split("_")[0];
      return clean ? `https://www.dailymotion.com/embed/video/${clean}` : "";
    } catch (_) { return ""; }
  }
  return "";
}

async function fetchPreviewJson(endpoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), URL_PREVIEW_TIMEOUT);
  try {
    const resp = await fetch(endpoint, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; TextmobPreview/1.0)",
        "Accept": "application/json,text/plain,*/*",
      },
    });
    if (!resp || !resp.ok) return null;
    return await resp.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function oembedEndpoint(provider, url) {
  const enc = encodeURIComponent(url);
  switch (provider) {
    case "youtube": return `https://www.youtube.com/oembed?format=json&url=${enc}`;
    case "vimeo": return `https://vimeo.com/api/oembed.json?url=${enc}`;
    case "tiktok": return `https://www.tiktok.com/oembed?url=${enc}`;
    case "x": return `https://publish.twitter.com/oembed?url=${enc}&omit_script=1`;
    case "dailymotion": return `https://www.dailymotion.com/services/oembed?format=json&url=${enc}`;
    case "soundcloud": return `https://soundcloud.com/oembed?format=json&url=${enc}`;
    case "spotify": return `https://open.spotify.com/oembed?url=${enc}`;
    default: return "";
  }
}

function stripPreviewHtml(value) {
  return decodePreviewEntities(String(value || "").replace(/<[^>]*>/g, " "));
}

async function buildOembedPreview(provider, url) {
  const endpoint = oembedEndpoint(provider, url);
  if (!endpoint) return null;
  const data = await fetchPreviewJson(endpoint);
  if (!data || typeof data !== "object") return null;
  const image = resolvePreviewUrl(data.thumbnail_url || data.thumbnail_url_large || "", url);
  let title = String(data.title || data.author_name || "").trim();
  let description = "";
  if (data.description) description = String(data.description);
  else if (data.html) description = stripPreviewHtml(data.html);
  if (provider === "x" && data.author_name) {
    title = title || `Post by ${data.author_name}`;
    description = description.replace(/^—\s*/, "").replace(/\s*—\s*$/, "");
  }
  const embed = deriveVideoEmbed(provider, url) || resolvePreviewUrl(data.html && /(?:iframe|src=)/i.test(data.html) ? "" : "", url);
  return {
    title: title.slice(0, 200),
    description: decodePreviewEntities(description).slice(0, 300),
    image: image.slice(0, 2000),
    provider,
    type: ["youtube", "vimeo", "tiktok", "dailymotion"].includes(provider) ? "video" : "link",
    embed_url: embed.slice(0, 2000),
    video_url: "",
    site_name: String(data.provider_name || data.provider_url || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""),
  };
}

function minimalPreview(url, provider) {
  let u;
  try { u = new URL(url); } catch (_) { return null; }
  const host = u.hostname.replace(/^www\./i, "");
  const slug = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
  const prettySlug = slug.replace(/[-_]+/g, " ").replace(/\.[a-z0-9]+$/i, "").trim();
  const isVideo = ["youtube", "vimeo", "tiktok", "dailymotion"].includes(provider);
  return {
    url,
    title: prettySlug ? prettySlug.slice(0, 120) : host,
    description: "",
    image: provider === "youtube" ? `https://i.ytimg.com/vi/${youtubeVideoId(url)}/hqdefault.jpg` : "",
    site_name: host,
    favicon: `https://www.google.com/s2/favicons?domain=${host}`,
    type: isVideo ? "video" : "link",
    provider: provider || "",
    embed_url: deriveVideoEmbed(provider, url),
    video_url: "",
  };
}

function extractFirstUrl(text) {
  if (!text || typeof text !== "string") return null;
  const m = text.match(
    /(?:https?:\/\/[^\s<>"']*[^\s<>"',.!?;:])|(?:textmob\.web\.app\/[^\s<>"']*[^\s<>"',.!?;:])/i
  );
  if (!m) return null;
  let url = m[0];
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  try {
    const u = new URL(url);
    if (/(^|\.)textmob\.web\.app$/i.test(u.hostname)) return null; // internal route
    return u.toString();
  } catch (_) {
    return null;
  }
}

function decodePreviewEntities(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) {
      const c = Number(n);
      return Number.isFinite(c) && c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readLimitedHtml(stream, limit) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    let settled = false;
    const done = function (err, value) {
      if (settled) return;
      settled = true;
      try { stream.destroy(); } catch (_) { }
      if (err) reject(err);
      else resolve(value);
    };
    stream.on("data", function (chunk) {
      size += chunk.length;
      chunks.push(chunk);
      if (size >= limit) done(null, Buffer.concat(chunks).toString("utf8"));
    });
    stream.on("end", function () { done(null, Buffer.concat(chunks).toString("utf8")); });
    stream.on("error", function (err) { done(err); });
  });
}

async function readLimitedBody(resp, limit) {
  const body = resp && resp.body;
  if (!body) {
    const text = await resp.text();
    return text.length > limit ? text.slice(0, limit) : text;
  }
  if (typeof body.getReader === "function") {
    const reader = body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (size < limit) {
        const step = await reader.read();
        if (!step || step.done) break;
        const chunk = step.value;
        chunks.push(Buffer.from(chunk));
        size += chunk.length || chunk.byteLength || 0;
      }
    } finally {
      try { await reader.cancel(); } catch (_) { }
    }
    return Buffer.concat(chunks).toString("utf8").slice(0, limit);
  }
  if (typeof body.on === "function") return readLimitedHtml(body, limit);
  const text = await resp.text();
  return text.length > limit ? text.slice(0, limit) : text;
}

async function buildLinkPreview(url) {
  const cleanUrl = String(url || "").trim();
  if (!isSafePreviewUrl(cleanUrl)) return null;

  const cached = urlPreviewCache.get(cleanUrl);
  if (cached && cached.expires > Date.now()) return cached.value;

  let provider = "";
  try { provider = previewPlatform(new URL(cleanUrl).hostname); } catch (_) { }

  const finish = (preview) => {
    if (!preview) return null;
    preview.url = cleanUrl;
    preview.provider = preview.provider || provider || "";
    preview.type = preview.type || "link";
    preview.embed_url = preview.embed_url || "";
    preview.video_url = preview.video_url || "";
    urlPreviewCache.set(cleanUrl, { value: preview, expires: Date.now() + URL_PREVIEW_TTL });
    if (urlPreviewCache.size > 500) {
      const oldest = urlPreviewCache.keys().next().value;
      urlPreviewCache.delete(oldest);
    }
    return preview;
  };

  try {
    // oEmbed first: lighter and far more reliable for the big video platforms.
    let oembed = null;
    if (provider) {
      try { oembed = await buildOembedPreview(provider, cleanUrl); } catch (_) { }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), URL_PREVIEW_TIMEOUT);
    let resp;
    try {
      resp = await fetch(cleanUrl, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5",
          "Accept-Language": "en-US,en;q=0.8",
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (!resp || !resp.ok) {
      return finish(oembed || minimalPreview(cleanUrl, provider));
    }

    const ctype = String((resp.headers && resp.headers.get && resp.headers.get("content-type")) || "").toLowerCase();
    if (ctype.startsWith("video/")) {
      try { await resp.body?.cancel?.(); } catch (_) { }
      return finish(oembed || {
        ...minimalPreview(cleanUrl, provider),
        type: "video",
        video_url: cleanUrl,
      });
    }
    if (ctype.startsWith("image/")) {
      try { await resp.body?.cancel?.(); } catch (_) { }
      return finish({
        ...minimalPreview(cleanUrl, provider),
        type: "image",
        image: cleanUrl,
      });
    }
    if (ctype && ctype.indexOf("html") === -1 && ctype.indexOf("xml") === -1 && ctype.indexOf("json") === -1) {
      try { await resp.body?.cancel?.(); } catch (_) { }
      return finish(oembed || minimalPreview(cleanUrl, provider));
    }

    const html = await readLimitedBody(resp, URL_PREVIEW_MAX_HTML);
    const meta = extractMeta(html, cleanUrl) || {};
    let image = String(meta.image || "").trim();
    if (/^data:/i.test(image)) image = "";

    const u = new URL(cleanUrl);
    const rawTitle = String(meta.title || "").trim();
    const embed = resolvePreviewUrl(meta.embed || deriveVideoEmbed(provider, cleanUrl), cleanUrl);
    const video = resolvePreviewUrl(meta.video || "", cleanUrl);
    const preview = {
      url: cleanUrl,
      title: (rawTitle && rawTitle !== cleanUrl ? decodePreviewEntities(rawTitle) : "").slice(0, 200),
      description: decodePreviewEntities(meta.desc).slice(0, 300),
      image: image.slice(0, 2000),
      site_name: String(meta.siteName || u.hostname.replace(/^www\./, "")).slice(0, 120),
      favicon: String(meta.favicon || `https://www.google.com/s2/favicons?domain=${u.hostname}`).slice(0, 500),
      provider,
      type: (video || embed || ["youtube", "vimeo", "tiktok", "dailymotion"].includes(provider)) ? "video" : "link",
      embed_url: embed.slice(0, 2000),
      video_url: video.slice(0, 2000),
    };

    // Merge the reliable oEmbed fields over anything scraped from the HTML.
    if (oembed) {
      preview.title = preview.title || oembed.title || "";
      preview.description = preview.description || oembed.description || "";
      if (!preview.image && oembed.image) preview.image = oembed.image;
      if (!preview.embed_url && oembed.embed_url) preview.embed_url = oembed.embed_url;
      if (!preview.site_name && oembed.site_name) preview.site_name = oembed.site_name;
      if (oembed.type === "video") preview.type = "video";
      if (!preview.provider && oembed.provider) preview.provider = oembed.provider;
    }
    if (!preview.site_name && provider) preview.site_name = provider;
    if (provider === "youtube" && !preview.image) {
      const ytId = youtubeVideoId(cleanUrl);
      if (ytId) preview.image = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    }

    if (!preview.title && !preview.description && !preview.image && !preview.embed_url) {
      return finish(oembed || minimalPreview(cleanUrl, provider));
    }
    return finish(preview);
  } catch (err) {
    console.error("[url-preview]", cleanUrl, err && err.message);
    return finish(minimalPreview(cleanUrl, provider));
  }
}

app.get("/url-preview", async (req, res) => {
  try {
    const url = extractFirstUrl(String(req.query.url || ""));
    if (!url) return res.status(400).json({ error: "Valid URL required" });
    const preview = await buildLinkPreview(url);
    if (!preview) return res.status(204).end();
    res.json(preview);
  } catch (err) {
    console.error("[url-preview] endpoint error:", err && err.message);
    res.status(500).json({ error: "Failed to fetch preview" });
  }
});

// Post-id -> preview. The full preview is persisted on the post row
// (`link_preview`), while this map keeps freshly-created posts instant even if
// the background write has not landed yet.
const postLinkPreviewStore = new Map();

function normalizeLinkPreview(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) { return null; }
  }
  return null;
}

function rememberLinkPreview(postId, preview) {
  if (!postId || !preview) return;
  postLinkPreviewStore.set(String(postId), preview);
  if (postLinkPreviewStore.size > 5000) {
    const oldest = postLinkPreviewStore.keys().next().value;
    postLinkPreviewStore.delete(oldest);
  }
}

async function persistLinkPreview(postId, preview, linkUrl) {
  if (!postId) return;
  if (preview) rememberLinkPreview(postId, preview);
  const patch = {
    link_url: linkUrl || (preview && preview.url) || null,
    link_preview: preview || null,
  };
  try {
    const { error } = await supabase2.from("Posts").update(patch).eq("id", postId);
    if (error) throw error;
  } catch (err) {
    console.error("[link-preview] persist failed:", postId, err && err.message);
  }
  if (memoryDb && memoryDb.isReady) {
    const cp = memoryDb.findPost(postId);
    if (cp) {
      cp.link_url = patch.link_url;
      if (preview) cp.link_preview = preview;
    }
  }
}

function attachLinkPreview(post) {
  if (!post) return post;
  const normalized = normalizeLinkPreview(post.link_preview);
  if (normalized) {
    post.link_preview = normalized;
    return post;
  }
  const pv = postLinkPreviewStore.get(String(post.id));
  if (pv) post.link_preview = pv;
  return post;
}

function attachLinkPreviews(posts) {
  if (Array.isArray(posts)) posts.forEach(attachLinkPreview);
  return posts;
}

async function checkAndDeliverPendingMessages(username) {
  try {
    const { data: pending, error } = await supabase
      .from("Messages")
      .select("*")
      .eq("receiver", username)
      .eq("status", "pending");
    if (error) throw error;
    if (!pending || !pending.length) return;
    for (const msg of pending) {
      if (onlineUsers[msg.receiver]) {
        onlineUsers[msg.receiver].emit("new-message", msg);
        await supabase
          .from("Messages")
          .update({ status: "delivered" })
          .eq("id", msg.id);
        if (onlineUsers[msg.sender]) {
          onlineUsers[msg.sender].emit("message-status", {
            messageId: msg.id,
            status: "delivered"
          });
        }
      }
    }
  } catch (err) {
    console.error("Delivery check error:", err);
  }
}

function checkUserOnlineStatus(username) {
  return !!onlineUsers[username];
}

// Lightweight extractive bio summarizer (replaces node-summarizer/natural,
// which pulled a large NLP dependency tree into the boot heap).
function summarizeBioText(input, maxSentences = 2) {
  const text = String(input || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const sentences = (text.match(/[^.!?]+[.!?]*/g) || [text])
    .map(s => s.trim())
    .filter(s => s.length > 0);
  if (sentences.length <= maxSentences) return text.slice(0, 500);
  const freq = {};
  for (const w of text.toLowerCase().split(/[^a-z0-9']+/)) {
    if (w.length < 3) continue;
    freq[w] = (freq[w] || 0) + 1;
  }
  const scored = sentences.map((s, idx) => {
    let score = 0;
    for (const w of s.toLowerCase().split(/[^a-z0-9']+/)) score += freq[w] || 0;
    return { s, idx, score: score / Math.max(6, s.length) };
  });
  return scored
    .slice()
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, maxSentences)
    .sort((a, b) => a.idx - b.idx)
    .map(x => x.s)
    .join(" ")
    .slice(0, 500);
}
// In-memory post cache
// -------------------------------------------------------------
// GET /trending-hashtags
// Extracted dynamically from recent 200 posts to avoid caching all posts
// -------------------------------------------------------------
app.get("/trending-hashtags", async (req, res) => {
  try {
    const TREND_LIMIT = 10;
    const { data: posts, error } = await supabase2
      .from("Posts")
      .select("hashtags, created_at, text")
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) throw error;
    if (!posts || posts.length === 0) return res.json([]);

    const counts = {};
    const hashtagRegex = /#([a-zA-Z0-9_-]+)/g;

    posts.forEach(post => {
      let storedTags = post.hashtags;

      if (typeof storedTags === 'string') {
        try {
          const parsed = JSON.parse(storedTags);
          storedTags = Array.isArray(parsed) ? parsed : storedTags.split(/[ ,]+/);
        } catch (_) {
          storedTags = storedTags.split(/[ ,]+/);
        }
      }

      let tags = Array.isArray(storedTags)
        ? storedTags.map(tag => String(tag || '').replace(/^#+/, '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')).filter(Boolean)
        : [];

      // Fall back to the post text when legacy hashtag arrays are empty.
      if (tags.length === 0 && post.text) {
        let match;
        while ((match = hashtagRegex.exec(post.text)) !== null) {
          if (match[1]) tags.push(match[1].toLowerCase());
        }
      }

      Array.from(new Set(tags)).forEach(tag => {
        counts[tag] = (counts[tag] || 0) + 1;
      });
    });

    const sortedTags = Object.entries(counts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }))
      .slice(0, TREND_LIMIT);

    res.json(sortedTags);
  } catch (err) {
    console.error("Error generating trending tags", err);
    res.status(500).json({ error: "Failed" });
  }
});

// ─── GET /tag/:hashtag – posts by hashtag ───
app.get("/tag/:hashtag", async (req, res) => {
  try {
    const { hashtag } = req.params;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
    const tag = hashtag.toLowerCase().trim().replace(/^#/, "");

    if (!tag) {
      return res.status(400).json({ error: "Hashtag is required" });
    }

    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const { data: posts, error } = await supabase2
      .from("Posts")
      .select("id, username, text, media, likes, comments, created_at, type, hashtags, categories")
      .contains("hashtags", JSON.stringify([`#${tag}`]))
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      console.error("Error fetching tag posts:", error);
      return res.status(500).json({ error: "Internal server error" });
    }

    // Get total count
    const { count, error: countErr } = await supabase2
      .from("Posts")
      .select("id", { count: "exact", head: true })
      .contains("hashtags", JSON.stringify([`#${tag}`]));

    // Enrich with author info
    const usernames = [...new Set((posts || []).map(p => p.username))];
    const { data: authors } = usernames.length > 0 ? await supabase
      .from("users")
      .select("username, profile_pic, verified, fullname")
      .in("username", usernames) : { data: [] };

    const authorMap = {};
    (authors || []).forEach(a => { authorMap[a.username] = a; });

    const enriched = (posts || []).map(p => ({
      ...p,
      likes: Array.isArray(p.likes) ? p.likes : [],
      comments: Array.isArray(p.comments) ? p.comments : [],
      profile_pic: authorMap[p.username]?.profile_pic || null,
      verified: authorMap[p.username]?.verified || false,
      author_fullname: authorMap[p.username]?.fullname || p.username
    }));

    res.json({
      posts: enriched,
      hashtag: tag,
      page,
      hasMore: enriched.length >= limit,
      total: count || 0
    });
  } catch (err) {
    console.error("Tag endpoint error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// -------------------------------------------------------------
// GET/POST /get-posts
// -------------------------------------------------------------
app.post("/get-posts", express.json(), async (req, res) => {
  const reqBody = req.body || {};
  enableLitePosts(res, reqBody.username, !!reqBody.lite);
  try {
    const params = req.body;
    const { username, tab = "foryou", page = 1, seenIds = "" } = params;
    const limit = parseInt(params.limit, 10) || 10;
    const pg = parseInt(page, 10) || 1;

    // Client-supplied blocked list (stored in localStorage, no /block route)
    const clientBlockedUsers = Array.isArray(params.blockedUsers) ? params.blockedUsers.map(u => String(u).toLowerCase()) : [];

    const isPublic = !username;
    const POST_LIMIT = isPublic ? 500 : 300;

    // Determine the user's social graph
    let userFollowing = new Set();
    let userFriends = new Set();
    let blockedUsers = new Set();
    if (!isPublic) {
      try {
        // No `blocked_users` column — selecting it failed the whole query and
        // left following/friends empty (false cold start). Blocklist is
        // client-supplied via `clientBlockedUsers`.
        const { data: me } = await supabase
          .from("users")
          .select("following, friends")
          .eq("username", username)
          .single();
        userFollowing = new Set(me?.following || []);
        userFriends = new Set(me?.friends || []);
      } catch { /* non-fatal */ }
    }
    clientBlockedUsers.forEach(u => blockedUsers.add(u));

    const isColdStart = !isPublic && userFollowing.size === 0 && userFriends.size === 0;

    // Prefer variety first; progressively relax only when the batch cannot fill.
    function diversifyFeedPosts(items, targetCount, maxPerAuthor) {
      const result = [];
      const deferred = [];
      const adjacencyFallback = [];
      const counts = new Map();

      for (const post of items) {
        if (result.length >= targetCount) break;
        const author = String(post.username || '').toLowerCase();
        const count = counts.get(author) || 0;
        const lastAuthor = result.length ? String(result[result.length - 1].username || '').toLowerCase() : null;
        if (count >= maxPerAuthor || author === lastAuthor) {
          deferred.push(post);
          continue;
        }
        result.push(post);
        counts.set(author, count + 1);
      }

      // Reuse the remaining ranked candidates before allowing adjacent repeats.
      for (const post of deferred) {
        if (result.length >= targetCount) {
          adjacencyFallback.push(post);
          continue;
        }
        const author = String(post.username || '').toLowerCase();
        const lastAuthor = result.length ? String(result[result.length - 1].username || '').toLowerCase() : null;
        if (author === lastAuthor) {
          adjacencyFallback.push(post);
          continue;
        }
        result.push(post);
        counts.set(author, (counts.get(author) || 0) + 1);
      }

      // Only the final fallback permits consecutive posts from one author.
      for (const post of adjacencyFallback) {
        if (result.length >= targetCount) break;
        const author = String(post.username || '').toLowerCase();
        result.push(post);
        counts.set(author, (counts.get(author) || 0) + 1);
      }
      return result.slice(0, targetCount);
    }

    // ─── NEW UNIFIED SCORING ENGINE ───
    // Used by both /get-posts and /snaps-feed
    const isVideo = file => /\.(mp4|webm|ogg)$/i.test(String(file || ''));

    async function attachVerifiedAuthorFlags(posts) {
      const names = Array.from(new Set((posts || []).map(function(post){return post && post.username;}).filter(Boolean)));
      if (!names.length) return posts || [];
      const { data: authors, error: authorError } = await supabase.from("users").select("username, verified").in("username", names);
      if (authorError) throw authorError;
      const verifiedNames = new Set((authors || []).filter(function(user){
        return user.verified === true || String(user.verified).toLowerCase() === "true";
      }).map(function(user){return user.username;}));
      return (posts || []).map(function(post){
        return Object.assign({}, post, { verified:verifiedNames.has(post.username) });
      });
    }
    function computeScore(post, ctx) {
      const ageHours = Math.max(0.1, ctx.ageHours);
      const likes = (post.likes || []).length;
      const comments = (post.comments || []).length;
      const reactions = (post.reactions || []).length;
      const contentType = post.type || 'post';

      // Plus gets modest feed discovery weighting, not guaranteed reach.
      let verifiedBoost = 0;
      let plusReachMultiplier = post.verified === true ? 1.12 : 1.0;
      if (memoryDb && memoryDb.isReady && post.username) {
        const author = memoryDb.findUser(post.username);
        if (author && String(author.verified) === "true") verifiedBoost = 5.0;
      }

      // Boost score from paid boosts
      const boostScoreValue = (post.boost_score || 0) * 2.0;

      // Media bonus — removed (text-only posts deserve a fair shot)
      const mediaBonus = 0;
      const videoLengthBonus = 0;

      // Half-life based on tab
      const halfLife = ctx.tab === 'following' ? 36 : 12;
      const freshness = Math.pow(0.5, ageHours / halfLife);

      const totalEngagement = likes + (comments * 3) + (reactions * 1.5);
      const velocity = (totalEngagement / Math.pow(ageHours + 1, 1.3)) * freshness;

      // Mild follow nudge (replaces affinityMul completely)
      const followNudge = ctx.following.has(post.username) ? 1.2 : 1.0;

      // Per-user content type weight (from feed_prefs)
      const typeWeight = (ctx.contentTypeWeights && ctx.contentTypeWeights[contentType]) || 1.0;

      // Seen penalty: heavy suppression but not absolute zero (so feed doesn't empty)
      const seenPenalty = ctx.seenIds.has(String(post.id)) ? 0.05 : 1.0;

      // Liked penalty: heavy suppression but not absolute zero (so feed doesn't empty)
      const likedPenalty = (ctx.username && Array.isArray(post.likes) && post.likes.includes(ctx.username)) ? 0.05 : 1.0;

      // Self penalty: essentially never show own posts unless feed is nearly empty
      const selfPenalty = post.username === ctx.username ? 0.01 : 1.0;

      // Negative signal suppression
      let negPenalty = 1.0;
      if (ctx.negativeSignals) {
        const sigs = ctx.negativeSignals.get(post.username) || [];
        for (const s of sigs) {
          if (s.type === 'hide') { negPenalty = 0; break; }
          if (s.type === 'not_interested' && s.contentType === contentType) negPenalty *= 0.1;
          if (s.type === 'skip' && s.contentType === contentType) negPenalty *= 0.3;
        }
        // If 3+ skips on same author for any type, suppress entirely
        const skipCount = sigs.filter(s => s.type === 'skip').length;
        if (skipCount >= 3) negPenalty = 0;
      }

      // Per-category weight multiplier (from feed_prefs.categoryWeights)
      let catWeight = 1.0;
      const postCats = Array.isArray(post.categories) ? post.categories : [];
      if (ctx.categoryWeights) {
        for (const c of postCats) {
          const w = ctx.categoryWeights[c];
          if (w !== undefined) { catWeight = w; break; }
        }
        // Fallback: if none of the post's categories have a weight, check if user has the category as interest
        if (catWeight === 1.0 && ctx.userCategories && postCats.length > 0) {
          if (postCats.some(c => ctx.userCategories.includes(c))) catWeight = 1.3;
        }
      } else if (ctx.userCategories && ctx.userCategories.length > 0) {
        if (postCats.some(c => ctx.userCategories.includes(c))) catWeight = 1.3;
      }

      // Per-hashtag affinity boost from liked posts (feed_prefs.hashtagWeights)
      let hashtagBoost = 1.0;
      const postTags = (Array.isArray(post.hashtags) ? post.hashtags : []).map(t => String(t).replace(/^#/, '').toLowerCase());
      if (ctx.hashtagWeights && postTags.length > 0) {
        for (const tag of postTags) {
          const w = ctx.hashtagWeights[tag];
          if (w !== undefined) {
            hashtagBoost = Math.max(hashtagBoost, w);
            break;
          }
        }
      }

      const freshnessWeight = ctx.tab === 'following' ? 20.0 : 15.0;
      const velocityWeight = ctx.tab === 'following' ? 4.0 : 3.0;

      // Views boost — logarithmic, on top of all existing factors
      const viewCount = Array.isArray(post.views) ? post.views.length : 0;
      const viewsBoost = Math.log10(viewCount + 1) * 0.5;

      const score = (
        (freshness * freshnessWeight) +
        (velocity * velocityWeight) +
        boostScoreValue +
        mediaBonus +
        videoLengthBonus +
        viewsBoost +
        verifiedBoost
      ) * followNudge * typeWeight * seenPenalty * likedPenalty * selfPenalty * negPenalty * catWeight * hashtagBoost * plusReachMultiplier;

      if (ctx.username && post.id && process.env.LOG_SCORES) {
        console.log(`[score] user=${ctx.username} post=${post.id} score=${score.toFixed(4)} freshness=${freshness.toFixed(4)} velocity=${velocity.toFixed(4)} followNudge=${followNudge} typeWeight=${typeWeight} seenPenalty=${seenPenalty} negPenalty=${negPenalty} catWeight=${catWeight}`);
      }

      return score + (Math.random() * 0.2);
    }

    // Build user context for scoring
    async function buildUserContext(username, tab, seenIds, pg, limit) {
      const { following: fSet, friends: frSet, blocked: bSet } = memoryDb && memoryDb.isReady
        ? memoryDb.getUserSets(username)
        : { following: new Set(), friends: new Set(), blocked: new Set() };

      const following = new Set([...fSet, ...frSet]);

      // Feed preferences
      let feedPrefs = {};
      let userCategories = [];
      let negativeSignals = new Map();
      if (memoryDb && memoryDb.isReady) {
        const userData = memoryDb.findUser(username);
        if (userData) {
          feedPrefs = userData.feed_prefs || {};
          userCategories = Array.isArray(userData.categories) ? userData.categories : [];
          negativeSignals = memoryDb.getNegativeSignals(username) || new Map();
        }
      }

      const clientSeenIds = new Set((seenIds || '').split(',').filter(Boolean));
      if (memoryDb && memoryDb.isReady) {
        const serverSeen = memoryDb.getSeenPosts(username);
        serverSeen.forEach(id => clientSeenIds.add(id));
      } else {
        touchSeenUser(userPostSeenMap, username);
        userPostSeenMap.get(username).forEach(id => clientSeenIds.add(id));
      }

      const categoryWeights = feedPrefs.categoryWeights || {};
      const hashtagWeights = feedPrefs.hashtagWeights || {};
      if (process.env.LOG_SCORES && Object.keys(categoryWeights).length > 0) {
        console.log(`[context] user=${username} categoryWeights=${JSON.stringify(categoryWeights)} contentTypeWeights=${JSON.stringify(feedPrefs.contentTypeWeights)}`);
      }

      return {
        username,
        following: new Set([...fSet, ...frSet]),
        blocked: bSet,
        tab,
        seenIds: clientSeenIds,
        contentTypeWeights: feedPrefs.contentTypeWeights || {},
        categoryWeights,
        hashtagWeights,
        userCategories,
        negativeSignals,
        ageHours: 0,
      };
    }

    // Last N posts pool (configurable, defaults to 5000)
    const POST_POOL_LIMIT = 5000;

    // ─── MemoryDB fast path (unified scoring) ───
    if (memoryDb && memoryDb.isReady && !isPublic) {
      let pool = memoryDb.posts.filter(p =>
        p && p.id && p.username &&
        !p.disabled && !p.disabled_for_now &&
        !(p.type && p.type.startsWith('group')) &&
        !blockedUsers.has(p.username)
      );

      // Sort by created_at desc and take last POST_POOL_LIMIT
      pool.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      pool = pool.slice(0, POST_POOL_LIMIT);

      if (tab === 'trending') {
      const { data: posts } = await supabase2
        .from('Posts')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(1000);
      if (!posts) return res.json([]);
      const filtered = posts.filter(p =>
        p && p.id && p.username &&
        !(p.disabled === true) && !(p.disabled_for_now === true) &&
        !blockedUsers.has(String(p.username).toLowerCase()) &&
        !(p.type && p.type.toLowerCase().startsWith('group'))
      );
      const plusFiltered = await attachVerifiedAuthorFlags(filtered);
      const scored = plusFiltered.map(p => {
        const likes = Array.isArray(p.likes) ? p.likes.length : 0;
        const comments = Array.isArray(p.comments) ? p.comments.length : 0;
        const views = Number(p.views || 0);
        const pollVotes = Array.isArray(p.options) ? p.options.reduce((s, o) => s + (Array.isArray(o.votes) ? o.votes.length : 0), 0) : 0;
        const ageHours = Math.max(0.5, (NOW - new Date(p.created_at).getTime()) / HOUR);
        const engagement = (likes * 2) + (comments * 3) + (views * 0.25) + (pollVotes * 1.5);
        const score = (engagement + 1) / Math.pow(ageHours + 2, 1.35);
        return { ...p, _score: score };
      });
      scored.sort((a, b) => b._score - a._score);
      const ordered = diversifyFeedPosts(scored, scored.length, (isColdStart || isPublic) ? 4 : 2);
      const startIndex = (pg - 1) * limit;
      const final = ordered.slice(startIndex, startIndex + limit).map(({ _score, ...p }) => p);
      final.forEach(attachLinkPreview);
      return res.json(final);
    }

    if (tab === 'following') {
        if (isColdStart) return res.json([]);
        const { following: fSet, friends: frSet } = memoryDb.getUserSets(username);
        const connected = new Set([...fSet, ...frSet]);
        pool = pool.filter(p => connected.has(p.username));
      }

      const ctx = await buildUserContext(username, tab, seenIds, pg, limit);
      const now = Date.now();
      const HOUR = 3600000;

      const plusPool = await attachVerifiedAuthorFlags(pool);
      const scored = plusPool.map(p => {
        const ageMs = now - new Date(p.created_at).getTime();
        return {
          ...p,
          _score: computeScore(p, { ...ctx, ageHours: Math.max(0.1, ageMs / HOUR) })
        };
      });

      scored.sort((a, b) => b._score - a._score);

      const maxPerAuthor = (isColdStart || isPublic) ? 4 : 2;
      const ordered = diversifyFeedPosts(scored, scored.length, maxPerAuthor);
      const startIdx = (pg - 1) * limit;
      const final = ordered.slice(startIdx, startIdx + limit).map(({ _score, ...p }) => p);

      // Trending hashtags fallback: when feed is still short, inject posts with trending tags
      if (final.length < limit && !isPublic) {
        try {
          const existingIds = new Set(final.map(p => String(p.id)));
          // Grab trending hashtags (re-use cached trending or compute from recent pool)
          const trendingTags = [];
          const tagCounts = {};
          for (const p of pool.slice(0, 300)) {
            const tags = (p.hashtags || []).map(t => String(t).replace(/^#/, '').toLowerCase());
            for (const t of tags) { tagCounts[t] = (tagCounts[t] || 0) + 1; }
          }
          const sorted = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).slice(0, 4);
          for (const [tag] of sorted) trendingTags.push(tag);

          if (trendingTags.length > 0) {
            // Find posts with trending tags that user hasn't seen and aren't already in feed
            const trendingPosts = memoryDb.posts.filter(p =>
              p && p.id && p.username &&
              !existingIds.has(String(p.id)) &&
              !p.disabled && !p.disabled_for_now &&
              !blockedUsers.has(p.username) &&
              (p.hashtags || []).some(t => trendingTags.includes(String(t).replace(/^#/, '').toLowerCase()))
            );
            // Sort by engagement, take what we need
            trendingPosts.sort((a, b) => {
              const ea = (a.likes || []).length + (a.comments || []).length * 3;
              const eb = (b.likes || []).length + (b.comments || []).length * 3;
              return eb - ea;
            });
            const fallbackCandidates = trendingPosts.filter(p => !existingIds.has(String(p.id)));
            const maxPerAuthor = (isColdStart || isPublic) ? 4 : 2;
            const diversifiedFallback = diversifyFeedPosts(
              final.concat(fallbackCandidates),
              limit,
              maxPerAuthor
            );
            final.length = 0;
            final.push(...diversifiedFallback);
            final.forEach(p => existingIds.add(String(p.id)));
          }
        } catch (e) {
          console.error("[feed] trending fallback error:", e && e.message);
        }
      }

      final.forEach(p => memoryDb.markPostSeen(username, p.id));

      // Attach verified flags
      const unames = [...new Set(final.map(p => p.username))];
      const vMap = memoryDb.getVerifiedMap(unames);
      final.forEach(p => p.verified = vMap[p.username] || false);
      final.forEach(attachLinkPreview);

      return res.json(final);
    }
    // ─── End MemoryDB fast path ───

    // ─── Fallback paths (DB query) ───
    const clientSeenIds = new Set((seenIds || '').split(',').filter(Boolean));
    if (username && !isPublic) {
      touchSeenUser(userPostSeenMap, username);
      userPostSeenMap.get(username).forEach(id => clientSeenIds.add(id));
    }
    const NOW = Date.now();
    const HOUR = 3600000;

    if (tab === 'trending') {
      const { data: posts } = await supabase2
        .from('Posts')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(1000);
      if (!posts) return res.json([]);
      const filtered = posts.filter(p =>
        p && p.id && p.username &&
        !(p.disabled === true) && !(p.disabled_for_now === true) &&
        !blockedUsers.has(String(p.username).toLowerCase()) &&
        !(p.type && p.type.toLowerCase().startsWith('group'))
      );
      const plusFiltered = await attachVerifiedAuthorFlags(filtered);
      const scored = plusFiltered.map(p => {
        const likes = Array.isArray(p.likes) ? p.likes.length : 0;
        const comments = Array.isArray(p.comments) ? p.comments.length : 0;
        const views = Number(p.views || 0);
        const pollVotes = Array.isArray(p.options) ? p.options.reduce((s, o) => s + (Array.isArray(o.votes) ? o.votes.length : 0), 0) : 0;
        const ageHours = Math.max(0.5, (NOW - new Date(p.created_at).getTime()) / HOUR);
        const engagement = (likes * 2) + (comments * 3) + (views * 0.25) + (pollVotes * 1.5);
        const score = (engagement + 1) / Math.pow(ageHours + 2, 1.35);
        return { ...p, _score: score };
      });
      scored.sort((a, b) => b._score - a._score);
      const maxPerAuthor = (isColdStart || isPublic) ? 4 : 2;
      const ordered = diversifyFeedPosts(scored, scored.length, maxPerAuthor);
      const startIndex = (pg - 1) * limit;
      const final = ordered.slice(startIndex, startIndex + limit).map(({ _score, ...p }) => p);
      final.forEach(attachLinkPreview);
      return res.json(final);
    }

    if (tab === 'following') {
      if (!username || isColdStart) {
        const { data: posts } = await supabase2
          .from('Posts')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(POST_POOL_LIMIT);
        if (!posts) return res.json([]);
        const filtered = posts.filter(p => p && p.id && p.username && !(p.disabled === true) && !(p.disabled_for_now === true));
        const ctx = await buildUserContext(username, tab, seenIds, pg, limit);
        const plusFiltered = await attachVerifiedAuthorFlags(filtered);
        const scored = plusFiltered.map(p => ({
          ...p,
          _score: computeScore(p, { ...ctx, ageHours: Math.max(0.1, (NOW - new Date(p.created_at).getTime()) / HOUR) })
        }));
        scored.sort((a, b) => b._score - a._score);
        const maxPerAuthor = (isColdStart || isPublic) ? 4 : 2;
        const ordered = diversifyFeedPosts(scored, scored.length, maxPerAuthor);
        const sliced = ordered.slice((pg - 1) * limit, (pg - 1) * limit + limit).map(({ _score, ...p }) => p);
        sliced.forEach(p => {
          clientSeenIds.add(String(p.id));
          if (username) {
            if (memoryDb && memoryDb.isReady) memoryDb.markPostSeen(username, p.id);
            else if (!isPublic) { touchSeenUser(userPostSeenMap, username); userPostSeenMap.get(username).add(String(p.id)); }
          }
        });
        if (clientSeenIds.size > 2000) {
          const iter = clientSeenIds.keys();
          for (let i = 0; i < 500; i++) clientSeenIds.delete(iter.next().value);
        }
        return res.json(attachLinkPreviews(sliced));
      }
      const followingsAndFriends = [...new Set([...userFollowing, ...userFriends])].filter(u => !blockedUsers.has(u));
      if (followingsAndFriends.length === 0) return res.json([]);

      const { data: posts } = await supabase2
        .from('Posts')
        .select('*')
        .in('username', followingsAndFriends)
        .order('created_at', { ascending: false })
        .limit(POST_POOL_LIMIT);
      if (!posts) return res.json([]);
      const filtered = posts.filter(p => p && p.id && p.username && !(p.type || '').toLowerCase().startsWith('group') && !(p.disabled === true) && !(p.disabled_for_now === true));

      const ctx = await buildUserContext(username, tab, seenIds, pg, limit);
      const plusFilteredFollowing = await attachVerifiedAuthorFlags(filtered);
      const scored = plusFilteredFollowing.map(p => ({
        ...p,
        _score: computeScore(p, { ...ctx, ageHours: Math.max(0.1, (NOW - new Date(p.created_at).getTime()) / HOUR) })
      }));
      scored.sort((a, b) => b._score - a._score);
      const maxPerAuthor = (isColdStart || isPublic) ? 4 : 2;
      const ordered = diversifyFeedPosts(scored, scored.length, maxPerAuthor);
      const startIndex = (pg - 1) * limit;
      const final = ordered.slice(startIndex, startIndex + limit).map(({ _score, ...p }) => p);
      final.forEach(p => {
        clientSeenIds.add(String(p.id));
        if (username) {
          if (memoryDb && memoryDb.isReady) memoryDb.markPostSeen(username, p.id);
          else if (!isPublic) { touchSeenUser(userPostSeenMap, username); userPostSeenMap.get(username).add(String(p.id)); }
        }
      });
      if (clientSeenIds.size > 2000) {
        const iter = clientSeenIds.keys();
        for (let i = 0; i < 500; i++) clientSeenIds.delete(iter.next().value);
      }
      // Recommend discussions after every 5 posts (first page only)
      if (username && pg === 1 && final.length >= 5) {
        try {
          const recRooms = await getDiscussionRecommendations(username, 3);
          if (recRooms.length) {
            const withRecs = [];
            let recsAdded = 0;
            final.forEach((p, i) => {
              withRecs.push(p);
              if ((i + 1) % 5 === 0 && (i + 1) < final.length && recsAdded < 2) {
                withRecs.push({ __type: "discussion_recommendation", id: "disc_rec_" + Date.now() + "_" + recsAdded, rooms: recRooms });
                recsAdded++;
              }
            });
            final.length = 0;
            final.push(...withRecs);
          }
        } catch (e) {
          console.warn("[FEED] discussion rec injection error:", e && e.message);
        }
      }
      final.forEach(attachLinkPreview);
      return res.json(final);
    }

    // Tab is "foryou" — fallback
    let fetchedPosts = [];
    try {
      const [meResult, postsResult] = await Promise.all([
        !isPublic ? supabase.from('users').select('following, friends').eq('username', username).single() : Promise.resolve({ data: null }),
        supabase2.from('Posts').select('*').order('created_at', { ascending: false }).limit(POST_POOL_LIMIT)
      ]);
      if (meResult?.data) {
        userFollowing = new Set(meResult.data.following || []);
        userFriends = new Set(meResult.data.friends || []);
      }
      clientBlockedUsers.forEach(u => blockedUsers.add(u));
      fetchedPosts = postsResult.data || [];
    } catch {
      const { data } = await supabase2.from('Posts').select('*').order('created_at', { ascending: false }).limit(POST_POOL_LIMIT);
      fetchedPosts = data || [];
    }

    if (!fetchedPosts.length) return res.json([]);

    const eligible = fetchedPosts.filter(p =>
      p && p.id && p.username && !p.group_id && !p.isGroupPost && !blockedUsers.has(p.username) && !(p.disabled === true) && !(p.disabled_for_now === true)
    );
    if (!eligible.length) return res.json([]);

    const ctx = await buildUserContext(username, 'foryou', seenIds, pg, limit);

    const plusEligible = await attachVerifiedAuthorFlags(eligible);
    const scoredPosts = plusEligible.map(p => ({
      ...p,
      _score: computeScore(p, { ...ctx, ageHours: Math.max(0.1, (NOW - new Date(p.created_at).getTime()) / HOUR) })
    }));
    scoredPosts.sort((a, b) => b._score - a._score);

    const humanPosts = scoredPosts.filter(p => p.username !== 'textmobai');
    const aiPosts = scoredPosts.filter(p => p.username === 'textmobai' && !clientSeenIds.has(String(p.id)));

    const startIdx = (pg - 1) * limit;
    const maxPerAuthor = (isColdStart || isPublic) ? 4 : 2;
    const orderedHumanPosts = diversifyFeedPosts(humanPosts, humanPosts.length, maxPerAuthor);
    const diversified = orderedHumanPosts.slice(startIdx, startIdx + limit);

    // Interleave AI posts every 5th position
    const finalFeed = [];
    let aiIdx = 0;
    for (let i = 0; i < diversified.length; i++) {
      finalFeed.push({ ...diversified[i] });
      delete finalFeed[finalFeed.length - 1]._score;
      if ((i + 1) % 5 === 0 && aiIdx < aiPosts.length) {
        finalFeed.push({ ...aiPosts[aiIdx++] });
        delete finalFeed[finalFeed.length - 1]._score;
      }
    }

    const unames = [...new Set(finalFeed.map(p => p.username))];
    if (unames.length > 0) {
      const { data: authors } = await supabase
        .from('users')
        .select('username, verified')
        .in('username', unames);
      if (authors) {
        const vm = {};
        authors.forEach(u => vm[u.username] = u.verified || false);
        finalFeed.forEach(p => p.verified = vm[p.username] || false);
      }
    }

    finalFeed.forEach(p => {
      clientSeenIds.add(String(p.id));
      if (username) {
        if (memoryDb && memoryDb.isReady) memoryDb.markPostSeen(username, p.id);
        else if (!isPublic) { touchSeenUser(userPostSeenMap, username); userPostSeenMap.get(username).add(String(p.id)); }
      }
    });
    if (clientSeenIds.size > 2000) {
      const iter = clientSeenIds.keys();
      for (let i = 0; i < 500; i++) clientSeenIds.delete(iter.next().value);
    }

    // Recommend discussions after every 5 posts (first page only)
    if (username && pg === 1 && finalFeed.length >= 5) {
      try {
        const recRooms = await getDiscussionRecommendations(username, 3);
        if (recRooms.length) {
          const withRecs = [];
          let recsAdded = 0;
          finalFeed.forEach((p, i) => {
            withRecs.push(p);
            if ((i + 1) % 5 === 0 && (i + 1) < finalFeed.length && recsAdded < 2) {
              withRecs.push({ __type: "discussion_recommendation", id: "disc_rec_" + Date.now() + "_" + recsAdded, rooms: recRooms });
              recsAdded++;
            }
          });
          finalFeed.length = 0;
          finalFeed.push(...withRecs);
        }
      } catch (e) {
        console.warn("[FEED] discussion rec injection error:", e && e.message);
      }
    }

    finalFeed.forEach(attachLinkPreview);
    res.json(finalFeed);

  } catch (err) {
    console.error("Feed error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
app.get("/get-live-posts", async (req, res) => {
  if (!LIVE_STREAMING_ENABLED) {
    return res.status(503).json({ error: "live_disabled", message: LIVE_SOON_MESSAGE });
  }
  try {
    const { username } = req.query;
    if (!username) return res.json([]);

    // Fetch active live posts directly from Supabase
    const { data: livePosts, error } = await supabase2
      .from("Posts")
      .select("*")
      .eq("type", "live")
      .order("created_at", { ascending: false });

    if (error || !livePosts) {
      return res.json([]);
    }

    // Filter out posts from blocked users. There is no `blocked_users` column
    // on `users`, so this list only ever exists client-side.
    let blockedUsers = new Set();

    const eligible = livePosts.filter(p => p && p.username && !blockedUsers.has(p.username) && !(p.disabled === true) && !(p.disabled_for_now === true));

    // Optional: Rank by creator's mobcoins to prioritize popular creators
    const authorUsernames = [...new Set(eligible.map(p => p.username))];
    if (authorUsernames.length > 0) {
      try {
        const { data: authorsInfo } = await supabase
          .from("users")
          .select("username, mobcoins")
          .in("username", authorUsernames);

        if (authorsInfo) {
          const mobcoinsMap = {};
          authorsInfo.forEach(u => {
            mobcoinsMap[u.username] = u.mobcoins || 0;
          });
          eligible.sort((a, b) => {
            const scoreA = new Date(a.created_at).getTime() + (mobcoinsMap[a.username] || 0) * 1e9;
            const scoreB = new Date(b.created_at).getTime() + (mobcoinsMap[b.username] || 0) * 1e9;
            return scoreB - scoreA;
          });
        }
      } catch { /* fallback to default order */ }
    }

    res.json(eligible);

  } catch (err) {
    console.error("Live Feed Error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// =====================================================
// LIVE DISCUSSION ROOMS
// =====================================================

const LIVE_ROOM_CATEGORIES = ['general', 'football', 'technology', 'music', 'politics', 'religion', 'entertainment', 'gaming', 'business', 'education'];

// Live viewer count from the in-memory socket registry — the DB column only
// moves when the update round-trips, so listings would otherwise stay at 1.
function liveParticipantCount(roomId, fallback) {
  const viewers = globalThis.__discussionViewers;
  if (viewers && viewers.has(roomId)) return viewers.get(roomId).size;
  return fallback;
}

// ---------------------------------------------------------------------------
// Discovery: hashtags + activity ranking.
//
// Rooms carry a `hashtags` array (extracted from title/description on create;
// plain `#tag` mentions in either field). The feed sorts by latest activity
// and hottest total message count — NOT unread counts — and personalizes the
// order with the viewer's most-followed hashtags.
// ---------------------------------------------------------------------------
function extractHashtags(text) {
  return (String(text || "").match(/#[\w-]+/g) || []).map((t) => t.slice(1).toLowerCase());
}

// message_count + last_message_at per room, from one grouped scan.
async function discussionRoomActivity(roomIds) {
  const stats = {};
  for (const id of roomIds || []) stats[id] = { message_count: 0, last_message_at: null };
  if (!roomIds || !roomIds.length) return stats;
  try {
    const { data } = await supabase2
      .from("live_room_messages")
      .select("room_id, created_at")
      .in("room_id", roomIds);
    for (const m of data || []) {
      const s = stats[m.room_id];
      if (!s) continue;
      s.message_count++;
      if (!s.last_message_at || new Date(m.created_at) > new Date(s.last_message_at)) {
        s.last_message_at = m.created_at;
      }
    }
  } catch (e) {
    console.warn("[DISCUSSION] discussionRoomActivity error:", e && e.message);
  }
  return stats;
}

// The viewer's interest hashtags: hashtagWeights from feed_prefs (boosted on
// every like) plus recent hashtags from their own posts and posts by people
// they follow (own posts weighted double). Top 40.
async function userInterestHashtags(username) {
  const weights = new Map();
  const bump = (tag, by) => {
    const k = String(tag || "").toLowerCase().replace(/^#/, "").trim();
    if (!k) return;
    weights.set(k, (weights.get(k) || 0) + by);
  };
  try {
    const { data: u } = await supabase
      .from("users")
      .select("following, feed_prefs")
      .eq("username", username)
      .maybeSingle();
    const hw = (u && u.feed_prefs && (u.feed_prefs.hashtagWeights || u.feed_prefs.hashtag_weights)) || {};
    for (const [k, v] of Object.entries(hw)) bump(k, Number(v) || 0);
    const following = Array.isArray(u && u.following) ? u.following.slice(0, 50) : [];
    const { data: posts } = await supabase2
      .from("Posts")
      .select("hashtags, username")
      .in("username", [username, ...following])
      .order("created_at", { ascending: false })
      .limit(300);
    for (const p of posts || []) {
      if (!Array.isArray(p.hashtags)) continue;
      for (const t of p.hashtags) bump(t, p.username === username ? 2 : 1);
    }
  } catch (e) {
    console.warn("[DISCUSSION] userInterestHashtags error:", e && e.message);
  }
  return new Set([...weights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map((e) => e[0]));
}

// Sort comparator: latest activity first, hottest by TOTAL message count as
// tiebreak; rooms matching the viewer's interest hashtags get a recency boost.
function discussionActivityComparator(interest, now) {
  const bonusMs = 24 * 3600 * 1000;
  return (a, b) => {
    const aTag = interest && interest.size ? (Array.isArray(a.hashtags) ? a.hashtags : extractHashtags((a.title || "") + " " + (a.description || ""))) : [];
    const bTag = interest && interest.size ? (Array.isArray(b.hashtags) ? b.hashtags : extractHashtags((b.title || "") + " " + (b.description || ""))) : [];
    const aMatch = interest ? aTag.filter((t) => interest.has(String(t).toLowerCase().replace(/^#/, ""))).length : 0;
    const bMatch = interest ? bTag.filter((t) => interest.has(String(t).toLowerCase().replace(/^#/, ""))).length : 0;
    const aTime = new Date(a.last_message_at || a.created_at || 0).getTime() + (aMatch > 0 ? bonusMs : 0);
    const bTime = new Date(b.last_message_at || b.created_at || 0).getTime() + (bMatch > 0 ? bonusMs : 0);
    if (bTime !== aTime) return bTime - aTime;
    return (b.message_count || 0) - (a.message_count || 0);
  };
}

// Live rooms ranked for one user — shared by /suggest and the feed injection.
async function getDiscussionRecommendations(username, limit) {
  const max = Math.min(Math.max(Number(limit) || 3, 1), 8);
  const { data } = await supabase2
    .from("live_rooms")
    .select("*")
    .eq("status", "live")
    .limit(60);
  const rooms = data || [];
  if (!rooms.length) return [];
  const stats = await discussionRoomActivity(rooms.map((r) => r.id));
  const interest = username ? await userInterestHashtags(username) : new Set();
  const now = Date.now();
  for (const r of rooms) {
    r.message_count = stats[r.id] ? stats[r.id].message_count : 0;
    r.last_message_at = (stats[r.id] && stats[r.id].last_message_at) || r.created_at;
    r.participant_count = liveParticipantCount(r.id, r.participant_count);
  }
  rooms.sort(discussionActivityComparator(interest.size ? interest : null, now));

  // Enrich with creator profile metadata (fullname, avatar, verified)
  const hostUsernames = [...new Set(rooms.map(r => r.host_username).filter(Boolean))];
  if (hostUsernames.length) {
    try {
      const { data: hostUsers } = await supabase
        .from("users")
        .select("username, fullname, profile_pic, verified")
        .in("username", hostUsernames);
      const hostMap = new Map((hostUsers || []).map(u => [u.username, u]));
      for (const r of rooms) {
        const u = hostMap.get(r.host_username);
        r.host_fullname = u?.fullname || r.host_username;
        r.host_profile_pic = u?.profile_pic || "";
        r.host_verified = !!u?.verified;
      }
    } catch (e) {
      console.warn("[DISCUSSION] hostUsers metadata fetch error:", e && e.message);
    }
  }

  // Never recommend rooms the user hosts.
  return rooms.filter((r) => !username || r.host_username !== username).slice(0, max);
}

// ---------------------------------------------------------------------------
// Discussion unread state + fan-out.
//
// No new tables: read cursors live on the EXISTING users.feed_prefs object as
// `discussionReads: { "<roomId>": "<ISO ts>" }`. A cursor is written when the
// user opens / joins a room or sends a message; a room with no cursor simply
// does not count towards their badge (they are not "in" it yet).
// ---------------------------------------------------------------------------
const DISCUSSION_READS_KEY = "discussionReads";
const DISCUSSION_AUDIENCE_CAP = 100;   // recipients per message
const DISCUSSION_NOTIF_MAX = 3;        // pushes per (room, user) per minute

async function getDiscussionReads(username) {
  try {
    const { data } = await supabase
      .from("users")
      .select("feed_prefs")
      .eq("username", username)
      .maybeSingle();
    const reads = data && data.feed_prefs && data.feed_prefs[DISCUSSION_READS_KEY];
    return reads && typeof reads === "object" && !Array.isArray(reads) ? reads : {};
  } catch (e) {
    console.warn("[DISCUSSION] getDiscussionReads error:", e && e.message);
    return {};
  }
}

// Cursors only ever move forward - a late / replayed read cannot un-read
// messages the user already saw.
async function setDiscussionReadCursor(username, roomId, iso) {
  if (!username || !roomId) return false;
  try {
    const stamp = iso || new Date().toISOString();
    if (!Number.isFinite(new Date(stamp).getTime())) return false;

    const { data } = await supabase
      .from("users")
      .select("feed_prefs")
      .eq("username", username)
      .maybeSingle();
    if (!data) return false;

    const prefs = data.feed_prefs && typeof data.feed_prefs === "object" && !Array.isArray(data.feed_prefs)
      ? data.feed_prefs
      : {};
    const reads = Object.assign({}, prefs[DISCUSSION_READS_KEY] || {});
    const current = new Date(reads[roomId]).getTime();
    if (Number.isFinite(current) && current >= new Date(stamp).getTime()) return true;

    reads[roomId] = stamp;
    const next = Object.assign({}, prefs, { [DISCUSSION_READS_KEY]: reads });
    const { error } = await supabase
      .from("users")
      .update({ feed_prefs: next })
      .eq("username", username);
    if (error) {
      console.warn("[DISCUSSION] setDiscussionReadCursor error:", error.message);
      return false;
    }
    if (memoryDb && memoryDb.isReady) memoryDb.updateUser(username, { feed_prefs: next });
    return true;
  } catch (e) {
    console.warn("[DISCUSSION] setDiscussionReadCursor error:", e && e.message);
    return false;
  }
}

/**
 * Unread counts for one user.
 *   - `roomIds` given  -> only those rooms (list endpoints), still requires a cursor
 *   - `roomIds` omitted -> every room the user has a cursor for (nav badge)
 * One grouped scan capped at 500 rows, so a busy room can under-count rather
 * than melt the database.
 */
async function discussionUnreadFor(username, roomIds) {
  const out = { unreadCount: 0, rooms: [] };
  if (!username) return out;
  try {
    const reads = await getDiscussionReads(username);
    const ids = Array.isArray(roomIds) && roomIds.length
      ? roomIds.filter((id) => reads[id])
      : Object.keys(reads);
    if (!ids.length) return out;

    const cursors = ids
      .map((id) => new Date(reads[id]).getTime())
      .filter((n) => Number.isFinite(n));
    if (!cursors.length) return out;
    const oldest = new Date(Math.min.apply(null, cursors)).toISOString();

    const { data, error } = await supabase2
      .from("live_room_messages")
      .select("room_id, created_at, username")
      .in("room_id", ids.slice(0, 300))
      .gt("created_at", oldest)
      .neq("username", username)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error || !data) {
      if (error) console.warn("[DISCUSSION] unread query error:", error.message);
      return out;
    }

    const counts = {};
    for (const m of data) {
      if (!m.room_id || m.username === "system") continue;
      const cursor = new Date(reads[m.room_id]).getTime();
      if (!Number.isFinite(cursor)) continue;
      if (new Date(m.created_at).getTime() <= cursor) continue;
      counts[m.room_id] = (counts[m.room_id] || 0) + 1;
    }
    let total = 0;
    for (const id of Object.keys(counts)) {
      out.rooms.push({ roomId: id, unreadCount: counts[id] });
      total += counts[id];
    }
    out.unreadCount = total;
    return out;
  } catch (e) {
    console.warn("[DISCUSSION] discussionUnreadFor error:", e && e.message);
    return out;
  }
}

/** Everyone who has ever spoken in a room, plus the host. */
async function discussionRoomAudience(roomId, hostUsername) {
  const names = new Set();
  if (hostUsername) names.add(hostUsername);
  try {
    for (let page = 0; page < 4; page++) {
      const { data, error } = await supabase2
        .from("live_room_messages")
        .select("username")
        .eq("room_id", roomId)
        .order("created_at", { ascending: false })
        .range(page * 500, page * 500 + 499);
      if (error) break;
      for (const r of data || []) {
        if (r.username && r.username !== "system") names.add(r.username);
      }
      if (!data || data.length < 500) break;
    }
  } catch (e) {
    console.warn("[DISCUSSION] discussionRoomAudience error:", e && e.message);
  }
  return Array.from(names);
}

// max DISCUSSION_NOTIF_MAX notifications per (room, user) per minute
const discussionNotifRate = new Map();
function discussionNotifOk(key) {
  const now = Date.now();
  if (discussionNotifRate.size > 5000) {
    for (const [k, v] of discussionNotifRate) if (now > v.resetAt) discussionNotifRate.delete(k);
  }
  const entry = discussionNotifRate.get(key);
  if (!entry || now > entry.resetAt) {
    discussionNotifRate.set(key, { n: 1, resetAt: now + 60000 });
    return true;
  }
  if (entry.n >= DISCUSSION_NOTIF_MAX) return false;
  entry.n++;
  return true;
}

function discussionViewersOf(roomId) {
  const viewers = globalThis.__discussionViewers;
  return (viewers && viewers.get(roomId)) || null;
}

/**
 * One notification PER MESSAGE (no batching) to every member of the room.
 * Skips the sender, muted / removed users, anyone currently watching the room
 * live, and anyone who already got 3 in the last minute.
 */
async function notifyDiscussionMessage(room, msg, senderUsername) {
  try {
    const audience = await discussionRoomAudience(room.id, room.host_username);
    const muted = new Set(room.muted_users || []);
    const removed = new Set(room.removed_users || []);
    const watching = discussionViewersOf(room.id) || new Set();

    const raw = String(msg.content || "").trim() || "Sent an attachment";
    const preview = raw.length > 120 ? raw.slice(0, 120) + "…" : raw;
    const title = `#${String(room.title || "discussion").slice(0, 40)}`;

    let queued = 0;
    for (const name of audience) {
      if (queued >= DISCUSSION_AUDIENCE_CAP) break;
      if (!name || name === senderUsername) continue;
      if (muted.has(name) || removed.has(name)) continue;
      if (watching.has(name)) continue; // they are reading it right now
      if (!discussionNotifOk(`${room.id}|${name}`)) continue;
      queued++;

      triggerNotification(name, "discussions", {
        title,
        msg: `${senderUsername}: ${preview}`,
        link: `/discussions/${room.id}`,
        sender: senderUsername,
        data: { kind: "discussion", roomId: room.id, roomTitle: room.title, text: preview },
      });

      const socket = onlineUsers[name];
      if (socket) socket.emit("discussion_unread", { roomId: room.id, delta: 1 });
    }
  } catch (e) {
    console.warn("[DISCUSSION] notifyDiscussionMessage error:", e && e.message);
  }
}

/** New room -> the creator's followers + friends + members of their past rooms. */
async function notifyDiscussionCreated(room, creator) {
  try {
    const audience = new Set();
    const { data: creatorUser } = await supabase
      .from("users")
      .select("followers, friends, fullname")
      .eq("username", creator)
      .maybeSingle();

    for (const name of [].concat(creatorUser?.followers || [], creatorUser?.friends || [])) {
      if (name && name !== creator) audience.add(name);
    }

    const { data: previous } = await supabase2
      .from("live_rooms")
      .select("id")
      .eq("host_username", creator)
      .neq("id", room.id)
      .order("created_at", { ascending: false })
      .limit(10);
    for (const prev of previous || []) {
      const { data: spoke } = await supabase2
        .from("live_room_messages")
        .select("username")
        .eq("room_id", prev.id)
        .order("created_at", { ascending: false })
        .limit(100);
      for (const row of spoke || []) {
        if (row.username && row.username !== "system" && row.username !== creator) audience.add(row.username);
      }
    }

    const displayName = (creatorUser && creatorUser.fullname) || creator;
    const title = `New discussion #${String(room.title || "").slice(0, 40)}`;
    const msg = `${displayName} started "${room.title}"${room.description ? ": " + String(room.description).slice(0, 120) : ""}`;
    const link = `/discussions/${room.id}`;

    let sent = 0;
    for (const name of audience) {
      if (sent >= 200) break;
      sent++;
      triggerNotification(name, "discussions", {
        title,
        msg,
        link,
        sender: creator,
        data: { kind: "discussion", roomId: room.id, roomTitle: room.title, text: room.description || room.title },
      });
    }
  } catch (e) {
    console.warn("[DISCUSSION] notifyDiscussionCreated error:", e && e.message);
  }
}

// Create a new live discussion room
app.post("/api/discussions/create", async (req, res) => {
  try {
    const { username, title, description, category, cover_image, room_mode, allow_media, allow_gifs, allow_voice_notes, allow_stickers } = req.body;
    if (!username || !title) return res.status(400).json({ error: "username and title required" });

    const roomId = "dr_" + Date.now() + "_" + Math.random().toString(36).substr(2, 6);
    // Allow article body up to 50,000 characters for rich discussion topics
    const desc = (description || "").slice(0, 50000);
    // #tags in the title/description drive discovery — people find rooms via
    // the hashtags they follow (tip shown in the create form).
    const hashtags = [...new Set([...extractHashtags(title), ...extractHashtags(desc)])].slice(0, 10);
    const { data, error } = await supabase2.from("live_rooms").insert({
      id: roomId,
      title: title.slice(0, 200),
      description: desc,
      host_username: username,
      category: (category || "general").toLowerCase(),
      cover_image: cover_image || "",
      room_mode: room_mode || "open",
      allow_media: allow_media !== false,
      allow_gifs: allow_gifs !== false,
      allow_voice_notes: allow_voice_notes !== false,
      allow_stickers: allow_stickers !== false,
      status: "live",
      participant_count: 1,
      hashtags,
    }).select().single();

    if (error) return res.status(500).json({ error: error.message });

    // System message: room created
    await supabase2.from("live_room_messages").insert({
      room_id: roomId,
      username: "system",
      content: `${username} started the discussion`,
      message_type: "system",
    });

    // The host is "in" their own room from the start (their badge starts at 0)
    void setDiscussionReadCursor(username, roomId, new Date().toISOString());
    // Followers + friends + past-room members - fire and forget
    void notifyDiscussionCreated(data, username);

    return res.json(data);
  } catch (err) {
    console.error("discussions/create err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Get active live rooms (discovery)
// Sorted by latest activity, then hottest by TOTAL message count (not
// unread); personalized by the viewer's interest hashtags when ?username=.
app.get("/api/discussions/active", async (req, res) => {
  try {
    const { category, username, filter = "latest" } = req.query;
    const pg = Math.max(1, parseInt(req.query.page, 10) || 1);
    const lim = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    let query = supabase2.from("live_rooms")
      .select("*")
      .eq("status", "live");

    if (category && category !== "all") {
      query = query.eq("category", String(category).toLowerCase());
    }

    const from = (pg - 1) * lim;
    query = query.range(from, from + lim - 1);

    const { data, error } = await query;
    if (error) return res.json([]);

    let rows = (data || []).map(r => ({ ...r, participant_count: liveParticipantCount(r.id, r.participant_count) }));

    if (filter === "following" && username) {
      try {
        const { data: me } = await supabase.from("users").select("following").eq("username", username).maybeSingle();
        const followingSet = new Set(Array.isArray(me?.following) ? me.following : []);
        rows = rows.filter(r => followingSet.has(r.host_username) || r.host_username === username);
      } catch (e) {
        console.warn("[DISCUSSION] following filter error:", e && e.message);
      }
    }

    // Total message count + last activity per room
    const stats = await discussionRoomActivity(rows.map(r => r.id));
    for (const r of rows) {
      r.message_count = stats[r.id] ? stats[r.id].message_count : 0;
      r.last_message_at = (stats[r.id] && stats[r.id].last_message_at) || r.created_at;
    }

    if (filter === "top") {
      rows.sort((a, b) => (b.message_count || 0) - (a.message_count || 0) || new Date(b.created_at || 0) - new Date(a.created_at || 0));
    } else if (filter === "trending") {
      let interest = null;
      if (username) {
        try {
          const s = await userInterestHashtags(username);
          interest = s.size ? s : null;
        } catch (e) {
          console.warn("[DISCUSSION] active interest error:", e && e.message);
        }
      }
      rows.sort(discussionActivityComparator(interest, Date.now()));
    } else {
      // 'latest' (default) and 'following': personalize with user's saved interests (feed_prefs + following)
      let catWeights = {};
      let tagWeights = {};
      let followingSet = new Set();
      if (username) {
        try {
          const { data: u } = await supabase.from("users").select("following, feed_prefs").eq("username", username).maybeSingle();
          const fp = u?.feed_prefs || {};
          catWeights = fp.categoryWeights || {};
          tagWeights = fp.hashtagWeights || fp.hashtag_weights || {};
          followingSet = new Set(Array.isArray(u?.following) ? u.following : []);
        } catch (e) {
          console.warn("[DISCUSSION] feed_prefs personalization error:", e && e.message);
        }
      }
      const now = Date.now();
      const scoreGist = (r) => {
        const ageHours = Math.max(0, (now - new Date(r.created_at || 0).getTime()) / 3600000);
        const recency = Math.max(0, 100 - ageHours * 1.5);
        const catBoost = (Number(catWeights[r.category]) || 0) * 15;
        const tags = Array.isArray(r.hashtags) ? r.hashtags : [];
        const tagBoost = tags.reduce((sum, t) => sum + (Number(tagWeights[String(t).toLowerCase()]) || 0) * 8, 0);
        const followBoost = followingSet.has(r.host_username) ? 25 : 0;
        const replyBoost = Math.min(30, (r.message_count || 0) * 2);
        return recency + catBoost + tagBoost + followBoost + replyBoost;
      };
      rows.sort((a, b) => scoreGist(b) - scoreGist(a));
    }

    // Enrich host profile meta (fullname, profile_pic, verified)
    const hostUsernames = [...new Set(rows.map(r => r.host_username).filter(Boolean))];
    if (hostUsernames.length) {
      try {
        const { data: hostUsers } = await supabase
          .from("users")
          .select("username, fullname, profile_pic, verified")
          .in("username", hostUsernames);
        const hostMap = new Map((hostUsers || []).map(u => [u.username, u]));
        for (const r of rows) {
          const u = hostMap.get(r.host_username);
          r.host_fullname = u?.fullname || r.host_username;
          r.host_profile_pic = u?.profile_pic || "";
          r.host_verified = !!u?.verified;
        }
      } catch (e) {
        console.warn("[DISCUSSION] hostUsers metadata fetch error in active:", e && e.message);
      }
    }

    // Unread badge per room (needs ?username=)
    if (username && rows.length) {
      try {
        const unread = await discussionUnreadFor(username, rows.map(r => r.id));
        const byRoom = {};
        for (const u of unread.rooms) byRoom[u.roomId] = u.unreadCount;
        for (const r of rows) r.unreadCount = byRoom[r.id] || 0;
      } catch (e) {
        console.warn("[DISCUSSION] active unread error:", e && e.message);
      }
    }
    return res.json(rows);
  } catch (err) {
    console.error("discussions/active err:", err);
    return res.json([]);
  }
});

// Personalized discussion suggestions (used by "for you" surfaces + tools)
app.get("/api/discussions/suggest", async (req, res) => {
  try {
    const { username, limit = 4 } = req.query;
    return res.json(await getDiscussionRecommendations(username, limit));
  } catch (err) {
    console.error("discussions/suggest err:", err);
    return res.json([]);
  }
});

// Get single room details
app.get("/api/discussions/room/:roomId", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { data, error } = await supabase2.from("live_rooms")
      .select("*")
      .eq("id", roomId)
      .single();
    if (error || !data) return res.status(404).json({ error: "Room not found" });
    return res.json({ ...data, participant_count: liveParticipantCount(data.id, data.participant_count) });
  } catch (err) {
    console.error("discussions/room err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Get room messages
app.get("/api/discussions/room/:roomId/messages", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { before, before_id, after, limit = 50 } = req.query;
    const lim = parseInt(limit);

    if (after) {
      const { data, error } = await supabase2.from("live_room_messages")
        .select("*").eq("room_id", roomId)
        .gt("created_at", after)
        .order("created_at", { ascending: true })
        .limit(lim);
      if (error) return res.json([]);
      return res.json(data || []);
    }

    if (before) {
      let query = supabase2.from("live_room_messages")
        .select("*").eq("room_id", roomId)
        .order("created_at", { ascending: false });

      if (before_id) {
        query = query.or(`created_at.lt.${before},and(created_at.eq.${before},id.lt.${before_id})`);
      } else {
        query = query.lt("created_at", before);
      }
      const { data, error } = await query.limit(lim);
      if (error) return res.json([]);
      return res.json((data || []).reverse());
    }

    const { data, error } = await supabase2.from("live_room_messages")
      .select("*").eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(lim);
    if (error) return res.json([]);
    return res.json((data || []).reverse());
  } catch (err) {
    console.error("discussions/messages err:", err);
    return res.json([]);
  }
});

// Send a message to a room
app.post("/api/discussions/upload", upload.single("media"), sessions.actor, async (req, res) => {
  try {
    const { username, roomId } = req.body;
    if (!username) return res.status(400).json({ error: "username required" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const result = await uploadMedia(req.file.buffer, { folder: "discussion-media" });

    return res.json({ url: result.secure_url, type: result.resource_type });
  } catch (err) {
    console.error("discussion upload err:", err);
    return res.status(500).json({ error: "Upload failed" });
  }
});

app.post("/api/discussions/room/:roomId/send", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username, content, message_type, media_url, gif_url, voice_duration, reply_to_id } = req.body;
    if (!username || (!content && !media_url && !gif_url)) {
      return res.status(400).json({ error: "username and content/media required" });
    }

    // Check room exists and is live
    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.status !== "live") return res.status(400).json({ error: "Room is no longer live" });

    // Check if user is muted or removed
    if ((room.muted_users || []).includes(username)) {
      return res.status(403).json({ error: "You are muted in this room" });
    }
    if ((room.removed_users || []).includes(username)) {
      return res.status(403).json({ error: "You were removed from this room" });
    }
    // Check timeout
    const timedOut = (room.timed_out_users || []).find(t => t.username === username);
    if (timedOut && new Date(timedOut.until) > new Date()) {
      return res.status(403).json({ error: `You are timed out until ${timedOut.until}` });
    }

    // Check if room is locked (only host can send)
    if (room.room_mode === "locked" && room.host_username !== username) {
      return res.status(403).json({ error: "Room is locked. Only the host can send messages." });
    }

    const msgId = "dm_" + Date.now() + "_" + Math.random().toString(36).substr(2, 6);
    const { data: msg, error } = await supabase2.from("live_room_messages").insert({
      id: msgId,
      room_id: roomId,
      username,
      content: (content || "").slice(0, 2000),
      message_type: message_type || "text",
      media_url: media_url || "",
      gif_url: gif_url || "",
      voice_duration: voice_duration || 0,
      reply_to_id: reply_to_id || null,
    }).select().single();

    if (error) return res.status(500).json({ error: error.message });

    // Increment message count
    await supabase2.from("live_rooms").update({
      message_count: (room.message_count || 0) + 1,
    }).eq("id", roomId);

    // Sender's cursor moves to this message - their own badge stays clear
    void setDiscussionReadCursor(username, roomId, msg.created_at);
    // Per-message fan-out (no batching) to everyone else in the room
    void notifyDiscussionMessage(room, msg, username);

    return res.json(msg);
  } catch (err) {
    console.error("discussions/send err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Join a room (increment participant count)
app.post("/api/discussions/room/:roomId/join", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "username required" });

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.status !== "live") return res.status(400).json({ error: "Room is no longer live" });

    if ((room.removed_users || []).includes(username)) {
      return res.status(403).json({ error: "You were removed from this room" });
    }

    // Entering a room counts as reading it
    await setDiscussionReadCursor(username, roomId, new Date().toISOString());
    onlineUsers[username] && onlineUsers[username].emit("discussion_read", { roomId });

    return res.json({ ok: true });
  } catch (err) {
    console.error("discussions/join err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Leave a room
app.post("/api/discussions/room/:roomId/leave", async (req, res) => {
  try {
    return res.json({ ok: true });
  } catch (err) {
    console.error("discussions/leave err:", err);
    return res.json({ ok: true });
  }
});

// End a room (host only)
app.post("/api/discussions/room/:roomId/end", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (room.host_username !== username) return res.status(403).json({ error: "Only the host can end the room" });

    const durationSecs = room.created_at ? Math.floor((Date.now() - new Date(room.created_at).getTime()) / 1000) : 0;

    await supabase2.from("live_rooms").update({
      status: "ended",
      ended_at: new Date().toISOString(),
      duration_seconds: durationSecs,
    }).eq("id", roomId);

    // System message
    await supabase2.from("live_room_messages").insert({
      room_id: roomId,
      username: "system",
      content: "Room ended by host",
      message_type: "system",
    });

    // Broadcast to all connected clients in real-time
    io.to(`discussion_${roomId}`).emit('discussion_room_ended', { roomId, duration: durationSecs });

    return res.json({ ok: true, duration: durationSecs });
  } catch (err) {
    console.error("discussions/end err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Generate recap post (host only, after room ended)
app.post("/api/discussions/room/:roomId/recap", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (room.host_username !== username) return res.status(403).json({ error: "Only the host can generate recap" });
    if (room.status !== "ended") return res.status(400).json({ error: "Room must be ended first" });

    // Get stats
    const { data: messages } = await supabase2.from("live_room_messages")
      .select("*")
      .eq("room_id", roomId)
      .neq("message_type", "system");

    const msgs = messages || [];
    const uniqueUsers = [...new Set(msgs.map(m => m.username))];
    let topMessage = null;
    let topReactions = 0;
    msgs.forEach(m => {
      const rc = m.reaction_count || 0;
      if (rc > topReactions) { topReactions = rc; topMessage = m; }
    });

    const durationMins = Math.floor((room.duration_seconds || 0) / 60);
    const durationH = Math.floor(durationMins / 60);
    const durationM = durationMins % 60;
    const durationStr = durationH > 0 ? `${durationH}h ${durationM}m` : `${durationM}m`;

    // Create recap post
    const recapText = `${room.title} - Live Room Recap\n\n` +
      `${uniqueUsers.length} people joined the discussion.\n\n` +
      (topMessage ? `Most-liked message: @${topMessage.username}\n"${topMessage.content}"\n\n` : '') +
      `Duration: ${durationStr}\n` +
      `Messages: ${msgs.length}\n\n` +
      `Read the full discussion ->`;

    const { data: post, error } = await supabase2.from("Posts").insert({
      username: room.host_username,
      text: recapText,
      type: "post",
      media: [],
    }).select().single();

    if (error) return res.status(500).json({ error: error.message });

    await supabase2.from("live_rooms").update({
      archive_post_id: post.id,
      recap_generated: true,
      status: "archived",
    }).eq("id", roomId);

    return res.json({ post, room_id: roomId });
  } catch (err) {
    console.error("discussions/recap err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Get archived room (for viewing after end)
app.get("/api/discussions/room/:roomId/archive", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room) return res.status(404).json({ error: "Room not found" });

    const { data: messages } = await supabase2.from("live_room_messages")
      .select("*")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true });

    return res.json({ room, messages: messages || [] });
  } catch (err) {
    console.error("discussions/archive err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// HOST CONTROLS

// Mute/unmute user
app.post("/api/discussions/room/:roomId/mute", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { host_username, target_username } = req.body;
    if (!host_username || !target_username) return res.status(400).json({ error: "host_username and target_username required" });

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.host_username !== host_username) return res.status(403).json({ error: "Only host can mute" });

    let muted = room.muted_users || [];
    if (muted.includes(target_username)) {
      muted = muted.filter(u => u !== target_username);
    } else {
      muted.push(target_username);
    }
    await supabase2.from("live_rooms").update({ muted_users: muted }).eq("id", roomId);
    return res.json({ muted_users: muted });
  } catch (err) {
    console.error("discussions/mute err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Timeout user
app.post("/api/discussions/room/:roomId/timeout", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { host_username, target_username, duration_seconds = 300 } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.host_username !== host_username) return res.status(403).json({ error: "Only host can timeout" });

    const until = new Date(Date.now() + duration_seconds * 1000).toISOString();
    let timedOut = room.timed_out_users || [];
    timedOut = timedOut.filter(t => t.username !== target_username);
    timedOut.push({ username: target_username, until });
    await supabase2.from("live_rooms").update({ timed_out_users: timedOut }).eq("id", roomId);
    return res.json({ timed_out_users: timedOut });
  } catch (err) {
    console.error("discussions/timeout err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Remove user
app.post("/api/discussions/room/:roomId/remove", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { host_username, target_username } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.host_username !== host_username) return res.status(403).json({ error: "Only host can remove" });

    let removed = room.removed_users || [];
    if (!removed.includes(target_username)) removed.push(target_username);
    await supabase2.from("live_rooms").update({ removed_users: removed }).eq("id", roomId);
    return res.json({ removed_users: removed });
  } catch (err) {
    console.error("discussions/remove err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Pin message
app.post("/api/discussions/room/:roomId/pin", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { host_username, message_id } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.host_username !== host_username) return res.status(403).json({ error: "Only host can pin" });

    // Unpin previous
    if (room.pinned_message_id) {
      await supabase2.from("live_room_messages").update({ is_pinned: false }).eq("room_id", roomId).eq("id", room.pinned_message_id);
    }

    if (message_id) {
      await supabase2.from("live_room_messages").update({ is_pinned: true }).eq("room_id", roomId).eq("id", message_id);
    }

    await supabase2.from("live_rooms").update({ pinned_message_id: message_id || null }).eq("id", roomId);
    return res.json({ pinned_message_id: message_id || null });
  } catch (err) {
    console.error("discussions/pin err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Change room mode
app.post("/api/discussions/room/:roomId/mode", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { host_username, room_mode } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.host_username !== host_username) return res.status(403).json({ error: "Only host can change mode" });

    if (!['open', 'moderated', 'locked'].includes(room_mode)) return res.status(400).json({ error: "Invalid mode" });

    await supabase2.from("live_rooms").update({ room_mode }).eq("id", roomId);
    return res.json({ room_mode });
  } catch (err) {
    console.error("discussions/mode err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Delete message (host only)
app.post("/api/discussions/room/:roomId/delete-message", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { host_username, message_id } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room || room.host_username !== host_username) return res.status(403).json({ error: "Only host can delete messages" });

    await supabase2.from("live_room_messages").delete().eq("room_id", roomId).eq("id", message_id);
    return res.json({ ok: true });
  } catch (err) {
    console.error("discussions/delete-message err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// React to message
app.post("/api/discussions/room/:roomId/react", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { message_id, username, emoji } = req.body;
    if (!message_id || !username || !emoji) return res.status(400).json({ error: "message_id, username, emoji required" });

    const { data: msg } = await supabase2.from("live_room_messages").select("reactions, reaction_count").eq("room_id", roomId).eq("id", message_id).single();
    if (!msg) return res.status(404).json({ error: "Message not found" });

    let reactions = msg.reactions || {};
    if (!reactions[emoji]) reactions[emoji] = [];
    const idx = reactions[emoji].indexOf(username);
    if (idx >= 0) {
      reactions[emoji].splice(idx, 1);
      if (reactions[emoji].length === 0) delete reactions[emoji];
    } else {
      reactions[emoji].push(username);
    }

    let totalReactions = 0;
    Object.values(reactions).forEach(arr => { totalReactions += arr.length; });

    await supabase2.from("live_room_messages").update({
      reactions,
      reaction_count: totalReactions,
    }).eq("room_id", roomId).eq("id", message_id);

    return res.json({ reactions, reaction_count: totalReactions });
  } catch (err) {
    console.error("discussions/react err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Get user's hosted rooms
app.get("/api/discussions/my-rooms", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.json([]);
    const { data } = await supabase2.from("live_rooms")
      .select("*")
      .eq("host_username", username)
      .order("created_at", { ascending: false })
      .limit(20);

    const rows = data || [];
    if (rows.length) {
      try {
        const unread = await discussionUnreadFor(username, rows.map(r => r.id));
        const byRoom = {};
        for (const u of unread.rooms) byRoom[u.roomId] = u.unreadCount;
        for (const r of rows) r.unreadCount = byRoom[r.id] || 0;
      } catch (e) {
        console.warn("[DISCUSSION] my-rooms unread error:", e && e.message);
      }
    }
    return res.json(rows);
  } catch (err) {
    return res.json([]);
  }
});

/**
 * POST /api/discussions/room/:roomId/read
 * Body: { username, lastMessageId? }
 * Moves the user's read cursor (users.feed_prefs.discussionReads[roomId]) and
 * tells their sockets to clear the badge.
 */
app.post("/api/discussions/room/:roomId/read", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username, lastMessageId } = req.body || {};
    if (!username || !roomId) {
      return res.status(400).json({ error: "username and roomId required" });
    }

    let iso = null;
    if (lastMessageId) {
      const { data: pinned } = await supabase2
        .from("live_room_messages")
        .select("created_at")
        .eq("id", lastMessageId)
        .maybeSingle();
      if (pinned) iso = pinned.created_at;
    }
    if (!iso) {
      const { data: last } = await supabase2
        .from("live_room_messages")
        .select("created_at")
        .eq("room_id", roomId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      iso = last ? last.created_at : new Date().toISOString();
    }

    await setDiscussionReadCursor(username, roomId, iso);
    const socket = onlineUsers[username];
    if (socket) socket.emit("discussion_read", { roomId });
    return res.json({ ok: true, roomId, lastReadAt: iso });
  } catch (err) {
    console.error("discussions/read err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

/**
 * GET /api/discussions-unread?username=...&rooms=id1,id2
 * -> { unreadCount, rooms: [{ roomId, unreadCount }] }
 * Without `rooms` it returns the badge for every room the user is in.
 */
app.get("/api/discussions-unread", async (req, res) => {
  try {
    const { username, rooms } = req.query;
    if (!username) return res.json({ unreadCount: 0, rooms: [] });
    const ids = rooms
      ? String(rooms).split(",").map(s => s.trim()).filter(Boolean).slice(0, 300)
      : null;
    return res.json(await discussionUnreadFor(username, ids));
  } catch (err) {
    console.error("discussions-unread err:", err);
    return res.json({ unreadCount: 0, rooms: [] });
  }
});

// Search discussions by title, username, or fullname
app.get("/api/discussions/search", async (req, res) => {
  try {
    const { q, limit = 20 } = req.query;
    if (!q || q.trim().length === 0) return res.json([]);

    const query = q.trim().toLowerCase();

    // Search by title
    const { data: byTitle } = await supabase2
      .from("live_rooms")
      .select("*")
      .ilike("title", `%${query}%`)
      .order("created_at", { ascending: false })
      .limit(parseInt(limit));

    // Search by host_username
    const { data: byHost } = await supabase2
      .from("live_rooms")
      .select("*")
      .ilike("host_username", `%${query}%`)
      .order("created_at", { ascending: false })
      .limit(parseInt(limit));

    // Search by fullname (need to look up users)
    let byFullname = [];
    try {
      const { data: users } = await supabase
        .from("users")
        .select("username")
        .ilike("fullname", `%${query}%`)
        .limit(20);
      if (users && users.length > 0) {
        const usernames = users.map(u => u.username);
        const { data: rooms } = await supabase2
          .from("live_rooms")
          .select("*")
          .in("host_username", usernames)
          .order("created_at", { ascending: false })
          .limit(parseInt(limit));
        byFullname = rooms || [];
      }
    } catch {}

    // Merge and deduplicate
    const seen = new Set();
    const merged = [];
    [...(byTitle || []), ...(byHost || []), ...byFullname].forEach(r => {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        merged.push(r);
      }
    });

    return res.json(merged.slice(0, parseInt(limit)));
  } catch (err) {
    console.error("discussions/search err:", err);
    return res.json([]);
  }
});

// Get archived discussions (ended rooms)
app.get("/api/discussions/archives", async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const from = (page - 1) * limit;
    const { data, error } = await supabase2.from("live_rooms")
      .select("*")
      .eq("status", "ended")
      .order("ended_at", { ascending: false })
      .range(from, from + parseInt(limit) - 1);
    if (error) return res.json([]);
    return res.json(data || []);
  } catch (err) {
    console.error("discussions/archives err:", err);
    return res.json([]);
  }
});

// Get host's own archive
app.get("/api/discussions/my-archive", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.json([]);
    const { data } = await supabase2.from("live_rooms")
      .select("*")
      .eq("host_username", username)
      .eq("status", "ended")
      .order("ended_at", { ascending: false })
      .limit(50);
    return res.json(data || []);
  } catch (err) {
    return res.json([]);
  }
});

// Check if user can view archive (host always free)
app.get("/api/discussions/room/:roomId/check-unlock", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username } = req.query;
    if (!username) return res.json({ unlocked: false });
    const { data: room } = await supabase2.from("live_rooms").select("host_username").eq("id", roomId).single();
    if (room && room.host_username === username) return res.json({ unlocked: true, isHost: true });
    return res.json({ unlocked: false });
  } catch (err) {
    return res.json({ unlocked: false });
  }
});

// Unlock archive (pay 100 mobcoins, 10% to host) - no tracking table, just deduct
app.post("/api/discussions/room/:roomId/unlock", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "Username required" });

    const COST = MOBCOIN_ROOM_UNLOCK_COST;
    const HOST_SHARE = MOBCOIN_ROOM_HOST_SHARE;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (room.status !== "ended") return res.status(400).json({ error: "Room is not archived" });
    if (room.host_username === username) return res.json({ unlocked: true, isHost: true });

    const { data: user } = await supabase.from("users").select("mobcoins").eq("username", username).single();
    if (!user) return res.status(404).json({ error: "User not found" });
    if ((user.mobcoins || 0) < COST) return res.status(400).json({ error: "Insufficient mobcoins", balance: user.mobcoins || 0 });

    await supabase.from("users").update({ mobcoins: (user.mobcoins || 0) - COST }).eq("username", username);

    if (room.host_username !== username) {
      const { data: host } = await supabase.from("users").select("mobcoins").eq("username", room.host_username).single();
      if (host) await supabase.from("users").update({ mobcoins: (host.mobcoins || 0) + HOST_SHARE }).eq("username", room.host_username);
    }

    const { data: updatedUser } = await supabase.from("users").select("mobcoins").eq("username", username).single();
    return res.json({ unlocked: true, cost: COST, host_share: HOST_SHARE, newBalance: updatedUser?.mobcoins || 0 });
  } catch (err) {
    console.error("discussions/unlock err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Delete room (host only, after room ended - deletes all records)
app.post("/api/discussions/room/:roomId/delete", async (req, res) => {
  try {
    const { roomId } = req.params;
    const { username } = req.body;

    const { data: room } = await supabase2.from("live_rooms").select("*").eq("id", roomId).single();
    if (!room) return res.status(404).json({ error: "Room not found" });
    if (room.host_username !== username) return res.status(403).json({ error: "Only host can delete" });
    if (room.status === "live") return res.status(400).json({ error: "End the room before deleting" });

    // Delete all media from cloudinary
    const { data: msgs } = await supabase2.from("live_room_messages").select("content, media_url, gif_url").eq("room_id", roomId);
    if (Array.isArray(msgs)) {
      for (const m of msgs) {
        const urls = [m.media_url, m.gif_url, m.message_type === 'image' ? m.content : null].filter(Boolean);
        for (const url of urls) {
          if (!url || !url.includes('cloudinary.com')) continue;
          try {
            const publicId = url.split('/image/upload/')[1]?.split(/\?/)[0]?.replace(/\.[^.]+$/, '');
            if (publicId) await destroyMedia(publicId);
          } catch {}
        }
      }
    }
    // Delete all messages first
    await supabase2.from("live_room_messages").delete().eq("room_id", roomId);
    // Delete the room
    await supabase2.from("live_rooms").delete().eq("id", roomId);

    return res.json({ ok: true });
  } catch (err) {
    console.error("discussions/delete err:", err);
    return res.status(500).json({ error: "internal server error" });
  }
});

app.get("/get-suggestions-feed", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) {
      return res.status(400).json({ error: "Username is required" });
    }

    // Fetch user's connections. No `blocked_users` column exists on `users`
    // (the block list lives client-side, see /get-posts) — selecting it made
    // Postgres return 42703 and the whole route 500.
    const { data: you, error } = await supabase
      .from("users")
      .select("friends, following")
      .eq("username", username)
      .maybeSingle();

    if (error) throw error;
    if (!you) {
      console.warn(`[Suggestions] User "${username}" not found.`);
      return res.json([]);
    }

    const friends = you.friends || [];
    const following = you.following || [];

    // "Connected" = anyone the viewer already added, plus self. A follower the
    // viewer never added back is NOT connected — that is exactly who we want to
    // suggest.
    const connected = new Set([...friends, ...following, username]);
    const friendSet = new Set(friends);
    const followingSet = new Set(following);

    // Fetch non-connected users with limit for performance
    const { data: users, error: userErr } = await supabase
      .from("users")
      .select("username, fullname, profile_pic, friends, followers, following")
      .limit(400);
    if (userErr) throw userErr;

    // FNV-1a over viewer|candidate. Math.random() reshuffled the whole list on
    // every reload, so the same person could be #1 one second and gone the next.
    function jitter(key) {
      let h = 2166136261;
      for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return ((h >>> 0) % 1000) / 1000;
    }

    const scored = users
      .filter(function (u) {
        return u && u.username && !connected.has(u.username);
      })
      .map(function (u) {
        var uFriends = u.friends || [];
        var uFollowers = u.followers || [];
        var uFollowing = u.following || [];

        var mutuals = 0;
        for (var i = 0; i < uFriends.length; i++) {
          if (friendSet.has(uFriends[i])) mutuals++;
        }

        var friendsWhoFollowThem = 0;
        for (var j = 0; j < uFollowers.length; j++) {
          if (friendSet.has(uFollowers[j])) friendsWhoFollowThem++;
        }

        var sharedFollows = 0;
        for (var k = 0; k < uFollowing.length; k++) {
          if (followingSet.has(uFollowing[k])) sharedFollows++;
        }

        var score = 0;
        score += mutuals * 8;                 // strongest signal by far
        score += friendsWhoFollowThem * 4;    // your friends already follow them
        score += sharedFollows * 2;
        if (uFollowers.indexOf(username) !== -1) score += 6; // they follow you back
        // log-damped so a mega-account's raw follower count can't drown out a
        // genuine mutual friend
        score += Math.log10(uFollowers.length + 1) * 2;
        score += jitter(username + '|' + u.username) * 1.5;

        // Only surface people we have a real reason to suggest: a mutual
        // friend, a friend who already follows them, or an existing follow in
        // the other direction. Shared follows alone is too weak to claim "you
        // may know them", so it boosts the score but cannot qualify a stranger.
        var confident = mutuals > 0 ||
          friendsWhoFollowThem > 0 ||
          uFollowers.indexOf(username) !== -1;

        return {
          username: u.username,
          fullname: u.fullname,
          profile_pic: u.profile_pic,
          mutuals: mutuals,
          score: score,
          confident: confident
        };
      })
      .filter(function (u) {
        return u.confident;
      })
      .sort(function (a, b) {
        return b.score - a.score;
      })
      .slice(0, 4);

    res.json(scored);
  } catch (err) {
    console.error("Suggestion Feed Error:", err);
    res.status(500).json({ error: "Failed to load suggestions" });
  }
});

// POST endpoint to summarize a user's bio
app.post('/summarize-bio', async (req, res) => {
  const { bio } = req.body;

  if (!bio || typeof bio !== 'string') {
    return res.status(400).json({ error: 'Invalid or missing bio text.' });
  }

  try {
    res.json({ summary: summarizeBioText(bio, 2) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to summarize bio.' });
  }
});


app.get('/get-user-postse', async (req, res) => {
  const { username } = req.query;
  if (!username) return res.status(400).json({ error: 'username is required' });

  try {
    // 1) Fetch all the user’s posts (including likes[] and comments[])
    const { data: posts, error: postsErr } = await supabase2
      .from('Posts')                     // <-- make sure this matches your exact table name
      .select('id, text, media, likes, comments, created_at')
      .eq('username', username)
      .order('created_at', { ascending: false });

    if (postsErr) throw postsErr;
    if (!posts || posts.length === 0) return res.json([]);

    // 2) Fetch the user’s profile info once
    const { data: user, error: userErr } = await supabase
      .from('users')
      .select('fullname, profile_pic')
      .eq('username', username)
      .single();

    if (userErr) throw userErr;

    // 3) Stitch together the final shape
    const shaped = posts.map(post => ({
      id: post.id,
      text: post.text,
      media: post.media,
      fullname: user.fullname,
      profile_pic: user.profile_pic,
      likes: Array.isArray(post.likes) ? post.likes : [],
      comments: Array.isArray(post.comments) ? post.comments : []
    }));
    res.json(shaped)

  } catch (err) {
    console.error('Error fetching posts:', err);
    return res.status(500).json({ error: 'Failed to fetch posts' });
  }
});

app.post('/events', async (req, res) => {
  const { username, title, text, scheduled_for, location, registration_url, visib } = req.body;
  if (!username || !title.trim() || !text.trim() || !scheduled_for) {
    return res.status(400).json({ error: 'username, title, text, and scheduled_for are required' });
  }

  const { data, error } = await supabase2
    .from('Posts')
    .insert([{
      username,
      title: title.trim(),
      text: text.trim(),
      scheduled_for,
      location: location || null,
      registration_url: registration_url || null,
      type: 'event',
      visib
    }])
    .single();

  if (error) return res.status(500).json({ error: error.message });

  // Update memoryDB immediately
  if (memoryDb && memoryDb.isReady && data) {
    memoryDb.upsertPost(data);
  }

  // Index new post in search engine immediately
  try {
    const docText = `${data.text || ''} ${data.username} ${Array.isArray(data.hashtags) ? data.hashtags.join(' ') : ''} ${Array.isArray(data.categories) ? data.categories.join(' ') : ''}`;
    postSearchEngine.indexDocument(String(data.id), docText, { id: data.id, username: data.username, text: data.text, created_at: data.created_at, type: data.type });
  } catch (idxErr) {
    console.error("[create-post] search index error:", idxErr);
  }

  res.json({ event: data });
});

// --- Helpers ---
async function logActivityRow(row) {
  var insert = await supabase.from('user_activity').insert([row]);
  if (insert.error) {
    throw insert.error;
  }
  return insert.data[0];
}

async function getUserIdFromUsername(username) {
  if (!username) return null;
  var q = await supabase
    .from('users')
    .select('id')
    .eq('username', username)
    .limit(1)
    .maybeSingle();
  if (q.error) {
    throw q.error;
  }
  if (!q.data) return null;
  return q.data.id || null;
}

app.get('/default-avatar', (req, res) => {
  res.type('image/svg+xml').send(
    decodeURIComponent(DEFAULT_AVATAR.replace('data:image/svg+xml;utf8,', ''))
  );
});
app.get('/events-feed', async (req, res) => {
  const now = new Date().toISOString();
  const sevenDays = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

  const { data, error } = await supabase2
    .from('Posts')
    .select('id, username, title, text, scheduled_for, location, registration_url, likes')
    .eq('type', 'event')
    .order('scheduled_for', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json({ events: data });
});

// Optional request log (off by default: Render log volume + JSON.stringify of
// bodies costs CPU/IO on every request and the old logger dumped req.body).
if (process.env.VERBOSE_HTTP === 'true') {
  app.use((req, res, next) => {
    if (req.path === '/_healthz') return next();
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
  });
}

// — GET all groups
app.get('/groups', async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data, error } = await supabase2
      .from('groups')
      .select('*');

    if (error) return res.status(500).json({ error: error.message });

    const filteredGroups = (data || []).filter(function (group) {
      // Guard against null/undefined groups
      if (!group) return false;

      // Guard payload/users
      const users = (group.payload && Array.isArray(group.payload.users)) ? group.payload.users : [];

      // Determine group visibility based on type and membership
      const isPublicGroup = group.type === 'public';
      const isPrivateGroup = ['secret', 'private', 'private_visible'].includes(group.type);
      const isGroupMember = users.some(function (u) { return u.user_id === username; });

      // Show public groups to everyone, private groups only to members
      return isPublicGroup || (isPrivateGroup && isGroupMember);
    });

    res.json(filteredGroups);
  } catch (err) {
    console.error('GET /groups error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// — GET one group
app.get('/groups/:groupId', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data, error } = await supabase2
      .from('groups')
      .select('*')
      .eq('id', groupId)
      .single();

    if (error) return res.status(404).json({ error: error.message });

    // normalize payload
    if (!data.payload) data.payload = {};
    if (!Array.isArray(data.payload.users)) data.payload.users = [];

    var accessDenied = false;
    if ((data.type === 'secret' || data.type === 'private_visible') && !data.payload.users.some(function (u) { return u.user_id === username; })) {
      accessDenied = true;
    }

    if (accessDenied) {
      return res.status(403).json({ error: 'Access denied to private group' });
    }

    res.json(data);
  } catch (err) {
    console.error(`GET /groups/${req.params.groupId} error:`, err);
    res.status(500).json({ error: 'Internal server error' });
  }
});
app.get('/groups/:groupId/light', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { username } = req.query;

    // If username is provided, we need to check membership for private groups
    const checkMembership = username !== undefined;

    const { data, error } = await supabase2
      .from('groups')
      .select('*') // Need full record to check payload.users
      .eq('id', groupId)
      .single();

    if (error || !data) {
      return res.status(404).json({ error: error && error.message || 'Group not found' });
    }

    // Normalize payload
    if (!data.payload) data.payload = {};
    if (!Array.isArray(data.payload.users)) data.payload.users = [];

    // Determine access based on group type and membership
    let hasAccess = false;

    if (data.type === 'public') {
      // Public groups are always accessible
      hasAccess = true;
    } else if (checkMembership && username) {
      // For private groups, check if user is a member
      hasAccess = data.payload.users.some(function (u) {
        return u.user_id === username;
      });
    } else {
      // If no username provided for private group, deny access
      hasAccess = false;
    }

    if (!hasAccess) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Return the light version
    res.json({
      id: groupId,
      name: data.name,
      profile_pic: data.profile_url || data.profile_pic // Handle both field names
    });

  } catch (err) {
    console.error(`GET /groups/${req.params.groupId}/light error:`, err);
    res.status(500).json({ error: 'Internal server error' });
  }
});
// — CREATE group
app.post('/groups', async (req, res) => {
  try {
    const {
      name,
      initialAdmins = [],
      members = [],
      username,
      type = 'public',
      description = '',
      settings = { post_approval: false, event_calendar: true }
    } = req.body;

    if (!name || !username) {
      return res.status(400).json({ error: 'Missing name or username' });
    }

    // validate type
    if (!['public', 'private_visible', 'secret'].includes(type)) {
      return res.status(400).json({ error: 'Invalid type setting' });
    }

    const users = [
      { user_id: username, role: 'admin', joined_at: new Date().toISOString(), badges: { helpful: 0 } },
      ...initialAdmins.map(function (u) { return { user_id: u, role: 'admin', joined_at: new Date().toISOString(), badges: { helpful: 0 } }; }),
      ...members.map(function (u) { return { user_id: u, role: 'member', joined_at: new Date().toISOString(), badges: { helpful: 0 } }; })
    ];

    const { data, error } = await supabase2
      .from('groups')
      .insert([{
        name,
        created_by: username,
        type, // store as `type`
        payload: {
          users,
          messages: [],
          description,
          settings,
          chat_count: 0,
          badges: {}
        }
      }])
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });

    // notify members for private/secret groups (if any were added on creation)
    if ((type === 'private_visible' || type === 'secret') && members.length > 0) {
        const notification = {
          id: Date.now(),
          title: 'Group invite',
          message: `You were added to the ${type} group "${name}" by ${username}.`,
          read: false,
          created_at: new Date().toISOString(),
          type: 'group',
          sender: username,
          data: { kind: 'group', groupId: data.id, groupName: name, actor: { username } },
        };
      for (var i = 0; i < members.length; i++) {
        const member = members[i];
        await addNotification(member, notification);

        const { data: user } = await supabase
          .from('users')
          .select('email')
          .eq('username', member)
          .single();

        if (user && user.email) {
          await sendNotificationEmail(
            user.email,
            `You've been added to ${name}`,
            `
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi there,</p>
            <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;"><strong>${username}</strong> added you to the ${type} group <strong>"${name}"</strong>.</p>
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td align="center" style="background-color:#2563eb;border-radius:8px;">
                  <a href="https://textmob.web.app/group/${encodeURIComponent(name)}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">Open Group</a>
                </td>
              </tr>
            </table>
            `
          );
        }

        io.to(`user_${member}`).emit('notification', notification);
      }
    }

    res.status(201).json(data);
  } catch (err) {
    console.error('POST /groups error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// — JOIN group
app.post('/groups/:groupId/join', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data: grp, error: grpErr } = await supabase2
      .from('groups')
      .select('payload, type, name')
      .eq('id', groupId)
      .single();

    if (grpErr) return res.status(500).json({ error: grpErr.message });

    // normalize payload
    if (!grp.payload) grp.payload = {};
    if (!Array.isArray(grp.payload.users)) grp.payload.users = [];
    if (typeof grp.payload.chat_count !== 'number') grp.payload.chat_count = 0;

    if (grp.type === 'secret') {
      return res.status(403).json({ error: 'Cannot join secret group without invitation' });
    }
    if (grp.payload.users.some(function (u) { return u.user_id === username; })) {
      return res.status(400).json({ error: 'Already a member' });
    }

    const updated = {
      ...grp.payload,
      users: [...grp.payload.users, { user_id: username, role: 'member', joined_at: new Date().toISOString(), badges: { helpful: 0 } }],
      chat_count: (grp.payload.chat_count || 0) + 1
    };

    const { error: updErr } = await supabase2
      .from('groups')
      .update({ payload: updated })
      .eq('id', groupId);

    if (updErr) return res.status(500).json({ error: updErr.message });

    const admins = updated.users.filter(function (u) { return u.role === 'admin'; }).map(function (u) { return u.user_id; });
    const notif = {
      id: Date.now(),
      title: 'New group member',
      message: `${username} joined the group.`,
      read: false,
      created_at: new Date().toISOString(),
      type: 'group',
      sender: username,
      data: { kind: 'group', groupId, groupName: grp.name, actor: { username } },
    };

    for (var j = 0; j < admins.length; j++) {
      const admin = admins[j];
      if (admin !== username) {
        await addNotification(admin, notif);
        io.to(`user_${admin}`).emit('notification', notif);
      }
    }

    io.to(`group_${groupId}`).emit('group_member_added', { user_id: username });
    res.json({ success: true });
  } catch (err) {
    console.error(`POST /groups/${req.params.groupId}/join error:`, err);
    res.status(500).json({ error: 'Internal server error' });
  }
});
// ─────────────────────────────────────────────────────────────────────────────
// New server routes needed by AccountsCenter.jsx
// Add these to your main Express server file
// ─────────────────────────────────────────────────────────────────────────────

app.get("/account-stats", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Username is actually required" });

    // ── Mobcoins — reuse your existing /t/wallet logic ──────────
    let mobcoins = 0;
    try {
      const { data: walletUser } = await supabase
        .from("users")
        .select("mobcoins, username")
        .eq("username", username)
        .single();
      mobcoins = walletUser?.mobcoins || 0;
    } catch { /* non-fatal */ }

    // ── Followers + streak ────────────────────────────────────────
    let followers = 0;
    let postingStreak = 0;
    try {
      const { data: user } = await supabase
        .from("users")
        .select("followers, posting_streak")
        .eq("username", username)
        .single();
      followers = user?.followers?.length ?? 0;
      postingStreak = user?.posting_streak ?? 0;
    } catch { /* non-fatal */ }

    // ── Post count ────────────────────────────────────────────────
    let postCount = 0;
    try {
      const { count } = await supabase2
        .from("Posts")
        .select("id", { count: "exact", head: true })
        .eq("username", username);
      postCount = count || 0;
    } catch { /* non-fatal */ }

    // ── Hall of Fame rank — reuse your leaderboard cache ─────────
    // The leaderboard route already has the cache built and sorted.
    // We just call the same logic here instead of duplicating it.
    let rank = null;
    try {
      // Ensure cache is ready (same guard your /leaderboard uses)
      if (!isCacheInitialized) await updateCache();

      const { analytics = {} } = cache;
      const { topUsers7d = [] } = analytics;

      // topUsers7d is already sorted by score descending
      // Check if this user appears anywhere in it (not just top 5)
      // For rank we look at the full sorted list, not just top 5
      const allUsers = (cache.users || [])
        .map(u => {
          const entry = topUsers7d.find(t => t.username === u.username);
          return { username: u.username, score: entry?.score7d || 0 };
        })
        .sort((a, b) => b.score - a.score);

      const idx = allUsers.findIndex(u => u.username === username);
      if (idx !== -1) rank = idx + 1;
    } catch { /* non-fatal — rank stays null */ }

    res.json({
      mobcoins,
      followers,
      streak: postingStreak,
      post_count: postCount,
      rank,
    });
  } catch (err) {
    console.error("/account-stats error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Switches profile_type between Individual and Organisation 
app.post("/profile/:username/update-type", async (req, res) => {
  try {
    const { username } = req.params;
    const { profile_type } = req.body;

    // Ensure parameters exist
    if (!username) return res.status(400).json({ error: "Username required" });
    if (!profile_type) return res.status(400).json({ error: "Profile type required" });

    // Correctly enforce allowed values
    const finalType = ['Individual', 'Organisation'].includes(profile_type)
      ? profile_type
      : 'Individual';

    const { error } = await supabase
      .from("users")
      .update({ profile_type: finalType })
      .eq("username", username)
      .select(); // Optional: add select() to get the updated row back

    if (error) {
      console.error("/update-type DB error:", error);
      return res.status(500).json({ error: "Failed to update profile type" });
    }

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { profile_type: finalType });
    }

    res.json({ success: true, profile_type: finalType });
  } catch (err) {
    console.error("/update-type error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── POST /profile/:username/notification-prefs ───────────────────────────────
// Updates the detailed notification preferences (likes, comments, etc.)
app.post("/profile/:username/notification-prefs", async (req, res) => {
  try {
    const { username } = req.params;
    const { notification_prefs } = req.body;

    if (!username || !notification_prefs) {
      return res.status(400).json({ error: "Username and preferences required" });
    }

    const { error } = await supabase
      .from("users")
      .update({ notification_prefs })
      .eq("username", username);

    if (error) {
      console.error("/notification-prefs DB error:", error);
      return res.status(500).json({ error: "Failed to update notification preferences" });
    }

    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { notification_prefs });
    }

    res.json({ success: true, notification_prefs });
  } catch (err) {
    console.error("/notification-prefs error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── Feed Preferences ─────────────────────────────────────────────────
app.post("/feed-prefs", async (req, res) => {
  try {
    const { username, feed_prefs } = req.body;
    if (!username || !feed_prefs) {
      return res.status(400).json({ error: "Username and feed_prefs required" });
    }
    const { error } = await supabase
      .from("users")
      .update({ feed_prefs })
      .eq("username", username);
    if (error) {
      console.error("/feed-prefs DB error:", error);
      return res.status(500).json({ error: "Failed to update feed preferences" });
    }
    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { feed_prefs });
    }
    res.json({ success: true, feed_prefs });
  } catch (err) {
    console.error("/feed-prefs error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── Negative Signal ──────────────────────────────────────────────────
app.post("/negative-signal", async (req, res) => {
  try {
    const { username, postId, signalType, contentType } = req.body;
    if (!username || !postId || !signalType) {
      return res.status(400).json({ error: "username, postId, and signalType required" });
    }
    if (!['skip', 'hide', 'not_interested'].includes(signalType)) {
      return res.status(400).json({ error: "signalType must be skip, hide, or not_interested" });
    }
    // Store in memoryDB session map
    if (memoryDb && memoryDb.isReady) {
      memoryDb.addNegativeSignal(username, { postId: String(postId), type: signalType, contentType: contentType || 'post', timestamp: Date.now() });
    }
    // Also persist to negative_signals table for cross-session durability
    await supabase.from("negative_signals").insert({
      username,
      post_id: String(postId),
      signal_type: signalType,
      content_type: contentType || 'post',
      created_at: new Date().toISOString()
    }).then(r => { if (r.error) console.error("/negative-signal persist error:", r.error); });

    // Also get post categories to store category-level signal
    const { data: postData } = await supabase2.from("Posts").select("categories, hashtags").eq("id", postId).single();
    if (Array.isArray(postData?.categories) && memoryDb?.isReady) {
      memoryDb.addCategoryNegativeSignal(username, postData.categories, signalType);
    }

    // Decay hashtag affinity for skipped/hidden content
    const postHashtags = Array.isArray(postData?.hashtags) ? postData.hashtags : [];
    if (['skip', 'hide', 'not_interested'].includes(signalType) && postHashtags.length > 0) {
      setImmediate(async () => {
        try {
          const { data: userData } = await supabase.from("users").select("feed_prefs").eq("username", username).single();
          const feedPrefs = userData?.feed_prefs || {};
          const hw = feedPrefs.hashtagWeights || {};
          let changed = false;
          for (const tag of postHashtags) {
            const key = String(tag).replace(/^#/, '').toLowerCase();
            if (!key) continue;
            const cur = hw[key] || 1.0;
            const next = Math.max(0.5, cur - 0.1);
            if (next !== cur) { hw[key] = next; changed = true; }
          }
          if (changed) {
            feedPrefs.hashtagWeights = hw;
            await supabase.from("users").update({ feed_prefs: feedPrefs }).eq("username", username);
            if (memoryDb && memoryDb.isReady) memoryDb.updateUser(username, { feed_prefs: feedPrefs });
          }
        } catch (e) {
          console.error("/negative-signal hashtag decay error:", e && e.message);
        }
      });
    }

    res.json({ success: true });
  } catch (err) {
    console.error("/negative-signal error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── Hall of Fame ─────────────────────────────────────────────────────
app.get("/hof", async (req, res) => {
  try {
    // Check cache
    if (memoryDb && memoryDb.isReady) {
      const cached = memoryDb.getCachedLeaderboard(); // reuse leaderboard cache mechanism
      if (cached && cached._hof) {
        return res.json(cached._hof);
      }
    }
    const curated = await curateHallOfFame();
    // Cache result
    if (memoryDb && memoryDb.isReady) {
      memoryDb.setCachedLeaderboard({ _hof: curated, _cachedAt: Date.now() });
    }
    res.json(curated);
  } catch (err) {
    console.error("/hof error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ─── Update User Categories (onboarding interests) ────────────────────
app.post("/update-categories", async (req, res) => {
  try {
    const { username, categories } = req.body;
    if (!username || !Array.isArray(categories)) {
      return res.status(400).json({ error: "Username and categories array required" });
    }
    const valid = categories.filter(c => POST_CATEGORIES.includes(c));
    const { error } = await supabase
      .from("users")
      .update({ categories: valid })
      .eq("username", username);
    if (error) {
      console.error("/update-categories DB error:", error);
      return res.status(500).json({ error: "Failed to update categories" });
    }
    // Update memoryDB
    if (memoryDb && memoryDb.isReady) {
      memoryDb.updateUser(username, { categories: valid });
    }
    res.json({ success: true, categories: valid });
  } catch (err) {
    console.error("/update-categories error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// — ADD member
app.post('/groups/:groupId/members', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { username, newMember, role = 'member' } = req.body;
    if (!username || !newMember || !['admin', 'mod', 'member'].includes(role)) {
      return res.status(400).json({ error: 'Missing/invalid fields' });
    }

    const { data: grp, error: grpErr } = await supabase2
      .from('groups')
      .select('payload, type, name')
      .eq('id', groupId)
      .single();

    if (grpErr) throw grpErr;

    if (!grp.payload) grp.payload = {};
    if (!Array.isArray(grp.payload.users)) grp.payload.users = [];
    if (typeof grp.payload.chat_count !== 'number') grp.payload.chat_count = 0;

    const userRole = grp.payload.users.find(function (u) { return u.user_id === username; });
    const userRoleVal = userRole ? userRole.role : null;
    const isAdminOrMod = userRoleVal === 'admin' || userRoleVal === 'mod';

    if (!grp.payload.users.some(function (u) { return u.user_id === username; })) {
      return res.status(403).json({ error: 'Not a group member' });
    }
    if (grp.type === 'secret' && !isAdminOrMod) {
      return res.status(403).json({ error: 'Only admins can add to secret groups' });
    }
    if (grp.payload.users.some(function (u) { return u.user_id === newMember; })) {
      return res.status(400).json({ error: 'User already in group' });
    }

    const updated = {
      ...grp.payload,
      users: [...grp.payload.users, { user_id: newMember, role, joined_at: new Date().toISOString(), badges: { helpful: 0 } }],
      chat_count: (grp.payload.chat_count || 0) + 1
    };

    const { error: updErr } = await supabase2
      .from('groups')
      .update({ payload: updated })
      .eq('id', groupId);

    if (updErr) throw updErr;

      const notification = {
        id: Date.now(),
        title: 'Group invite',
        message: `You were added to the ${grp.type} group "${grp.name}" by ${username} as ${role}.`,
        read: false,
        created_at: new Date().toISOString(),
        type: 'group',
        sender: username,
        data: { kind: 'group', groupId, groupName: grp.name, actor: { username } },
      };
    await addNotification(newMember, notification);

    const { data: user } = await supabase
      .from('users')
      .select('email')
      .eq('username', newMember)
      .single();

    if (user && user.email) {
      await sendNotificationEmail(
        user.email,
        `You've been added to ${grp.name}`,
        `
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${user.fullname || user.username},</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">${notification.message}</p>
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td align="center" style="background-color:#2563eb;border-radius:8px;">
                <a href="https://textmob.web.app/group/${encodeURIComponent(grp.name)}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">Open Group</a>
              </td>
            </tr>
          </table>
        `
      );

    }

    io.to(`user_${newMember}`).emit('notification', notification);
    io.to(`group_${groupId}`).emit('group_member_added', { user_id: newMember, role });
    res.json({ newMember, role });
  } catch (err) {
    console.error(`POST /groups/${req.params.groupId}/members error:`, err);
    res.status(500).json({ error: err.message });
  }
});

// — ASSIGN role
app.post('/groups/:groupId/roles', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { username, targetUser, role } = req.body;
    if (!username || !targetUser || !['admin', 'mod', 'member'].includes(role)) {
      return res.status(400).json({ error: 'Missing/invalid fields' });
    }

    const { data: grp, error } = await supabase2
      .from('groups')
      .select('payload, name')
      .eq('id', groupId)
      .single();

    if (error) throw error;

    if (!grp.payload) grp.payload = {};
    if (!Array.isArray(grp.payload.users)) grp.payload.users = [];

    if (!grp.payload.users.some(function (u) { return u.user_id === username && u.role === 'admin'; })) {
      return res.status(403).json({ error: 'Only admins can assign roles' });
    }
    if (!grp.payload.users.some(function (u) { return u.user_id === targetUser; })) {
      return res.status(404).json({ error: 'Target user not in group' });
    }

    const updated = {
      ...grp.payload,
      users: grp.payload.users.map(function (u) {
        return u.user_id === targetUser ? { ...u, role } : u;
      })
    };

    const { error: updErr } = await supabase2
      .from('groups')
      .update({ payload: updated })
      .eq('id', groupId);

    if (updErr) throw updErr;

    const notif = {
      id: Date.now(),
      title: 'Group role updated',
      message: `${username} assigned you ${role} role in the group.`,
      read: false,
      created_at: new Date().toISOString(),
      type: 'group',
      sender: username,
      data: { kind: 'group', groupId, groupName: grp.name, actor: { username } },
    };
    await addNotification(targetUser, notif);
    io.to(`user_${targetUser}`).emit('notification', notif);
    io.to(`group_${groupId}`).emit('group_role_updated', { user_id: targetUser, role });

    res.json({ success: true, role });
  } catch (err) {
    console.error(`POST /groups/${groupId}/roles error:`, err);
    res.status(500).json({ error: err.message });
  }
});

// — SEND message
app.post(
  '/groups/:groupId/messages',
  upload.single('media'), sessions.actor,
  async (req, res) => {
    const { groupId } = req.params;
    console.log(`POST /groups/${groupId}/messages`, { body: req.body, file: !!req.file });
    try {
      const { username, type = 'message', content = '' } = req.body;
      if (!username) return res.status(400).json({ error: 'Missing username' });
      if (!content && !req.file) return res.status(400).json({ error: 'Message or media required' });

      let media_url = null, media_public_id = null;
      if (req.file) {
        try {
          const up = await uploadMedia(req.file.buffer, { resource_type: 'auto', folder: 'textmob/groups' });
          media_url = up.secure_url;
          media_public_id = up.public_id;
        } catch (uploadError) {
          console.error('Cloudinary upload error:', uploadError);
          return res.status(500).json({ error: 'Failed to upload media to Cloudinary' });
        }
      }

      const { data: grp, error: grpErr } = await supabase2
        .from('groups')
        .select('payload')
        .eq('id', groupId)
        .single();

      if (grpErr) throw grpErr;

      if (!grp.payload) grp.payload = {};
      if (!Array.isArray(grp.payload.users)) grp.payload.users = [];
      if (!Array.isArray(grp.payload.messages)) grp.payload.messages = [];
      if (typeof grp.payload.chat_count !== 'number') grp.payload.chat_count = 0;

      const userRoleObj = grp.payload.users.find(function (u) { return u.user_id === username; });
      const userRole = userRoleObj ? userRoleObj.role : null;
      if (!userRole) return res.status(403).json({ error: 'Not a member' });

      const newMsg = {
        id: Date.now(),
        sender: username,
        type: req.file ? (content ? type : 'image') : type,
        content,
        media_url,
        media_public_id,
        created_at: new Date().toISOString(),
        seen: []
      };

      const updatedPayload = {
        ...grp.payload,
        messages: [...grp.payload.messages, newMsg],
        chat_count: (grp.payload.chat_count || 0) + 1
      };

      const { error: updErr } = await supabase2
        .from('groups')
        .update({ payload: updatedPayload })
        .eq('id', groupId);

      if (updErr) throw updErr;

      // emit message
      io.to(`group_${groupId}`)
        .emit('new_group_message', { message: newMsg, groupId: groupId });

      res.status(201).json(newMsg);
    } catch (err) {
      console.error(`POST /groups/${groupId}/messages error:`, err);
      res.status(500).json({ error: err.message });
    }
  }
);

// — MARK message seen
app.post('/groups/:groupId/messages/:msgId/seen', async (req, res) => {
  try {
    const { groupId, msgId } = req.params;
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data: grp, error } = await supabase2
      .from('groups')
      .select('payload')
      .eq('id', groupId)
      .single();

    if (error) throw error;

    if (!grp.payload) grp.payload = {};
    if (!Array.isArray(grp.payload.users)) grp.payload.users = [];
    if (!Array.isArray(grp.payload.messages)) grp.payload.messages = [];

    if (!grp.payload.users.some(function (u) { return u.user_id === username; })) {
      return res.status(403).json({ error: 'Not a member' });
    }

    const msgIndex = grp.payload.messages.findIndex(function (m) { return String(m.id) === String(msgId); });
    if (msgIndex === -1) return res.status(404).json({ error: 'Message not found' });

    const currentSeen = grp.payload.messages[msgIndex].seen || [];
    const updatedSeen = currentSeen.filter(function (s) { return s.user_id !== username; }).concat([{ user_id: username, seen_at: new Date().toISOString() }]);
    const updatedMsg = {
      ...grp.payload.messages[msgIndex],
      seen: updatedSeen
    };
    const updatedMessages = [...grp.payload.messages];
    updatedMessages[msgIndex] = updatedMsg;

    const { error: updErr } = await supabase2
      .from('groups')
      .update({ payload: { ...grp.payload, messages: updatedMessages } })
      .eq('id', groupId);

    if (updErr) throw updErr;

    io.to(`group_${groupId}`).emit('group_message_seen', { msgId: parseInt(msgId, 10), user_id: username });
    res.json({ success: true });
  } catch (err) {
    console.error(`POST /groups/${groupId}/messages/${req.params.msgId}/seen error:`, err);
    res.status(500).json({ error: err.message });
  }
});

// — UPDATE group settings
app.put('/groups/:groupId', async (req, res) => {
  try {
    const { groupId } = req.params;
    // accept 'type' directly from body
    const { username, name, type: newType, description, settings } = req.body;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data: grp, error: grpErr } = await supabase2
      .from('groups')
      .select('payload, type, created_by')
      .eq('id', groupId)
      .single();

    if (grpErr) throw grpErr;

    if (!grp.payload) grp.payload = {};
    if (!Array.isArray(grp.payload.users)) grp.payload.users = [];

    const isAdmin = grp.payload.users.some(function (u) { return u.user_id === username && u.role === 'admin'; });
    if (grp.type === 'secret' && !isAdmin) {
      return res.status(403).json({ error: 'Only admins can modify secret group settings' });
    }

    const updates = {};
    if (name) updates.name = name;
    if (newType && ['public', 'private_visible', 'secret'].includes(newType)) updates.type = newType;

    const payloadUpdates = {};
    if (description !== undefined) payloadUpdates.description = description;
    if (settings) {
      var currentSettings = grp.payload.settings || {};
      payloadUpdates.settings = { ...currentSettings, ...settings };
    }

    const fullPayload = { ...grp.payload, ...payloadUpdates };
    updates.payload = fullPayload;

    const { error: updErr } = await supabase2
      .from('groups')
      .update(updates)
      .eq('id', groupId);

    if (updErr) throw updErr;

    res.json({ success: true });
  } catch (err) {
    console.error(`PUT /groups/${req.params.groupId} error:`, err);
    res.status(500).json({ error: err.message });
  }
});

// — UPDATE profile pic
app.post(
  '/groups/:groupId/profile',
  upload.single('profile'), sessions.actor,
  async (req, res) => {
    const { groupId } = req.params;
    console.log(`POST /groups/${groupId}/profile`, { body: req.body, file: !!req.file });
    try {
      const { username } = req.body;
      if (!username) return res.status(400).json({ error: 'Missing username' });
      if (!req.file) return res.status(400).json({ error: 'No profile file uploaded' });

      const { data: grp, error: grpErr } = await supabase2
        .from('groups')
        .select('payload, profile_public_id, type')
        .eq('id', groupId)
        .single();

      if (grpErr) throw grpErr;

      if (!grp.payload) grp.payload = {};
      if (!Array.isArray(grp.payload.users)) grp.payload.users = [];

      const isAdmin = grp.payload.users.some(function (u) { return u.user_id === username && u.role === 'admin'; });
      if (grp.type === 'secret' && !isAdmin) {
        return res.status(403).json({ error: 'Only admins can update secret group profile' });
      }

      if (grp.profile_public_id) {
        await destroyMedia(grp.profile_public_id);
      }

      const up = await uploadMedia(req.file.buffer, { folder: 'textmob/group_profiles' });

      const { data, error: updateErr } = await supabase2
        .from('groups')
        .update({
          profile_url: up.secure_url,
          profile_public_id: up.public_id
        })
        .eq('id', groupId)
        .select('profile_url')
        .single();

      if (updateErr) throw updateErr;

      io.to(`group_${groupId}`).emit('group_profile_updated', up.secure_url);
      res.json({ profile_url: up.secure_url });
    } catch (err) {
      console.error(`POST /groups/${groupId}/profile error:`, err);
      res.status(500).json({ error: err.message });
    }
  }
);

// — DELETE message
app.delete('/groups/:groupId/messages/:msgId', async (req, res) => {
  try {
    const { groupId, msgId } = req.params;
    const { username } = req.body;

    const { data: grp, error: grpErr } = await supabase2
      .from('groups')
      .select('payload, type')
      .eq('id', groupId)
      .single();

    if (grpErr) throw grpErr;

    if (!grp.payload) grp.payload = {};
    if (!Array.isArray(grp.payload.messages)) grp.payload.messages = [];
    if (!Array.isArray(grp.payload.users)) grp.payload.users = [];

    const msg = grp.payload.messages.find(function (m) { return String(m.id) === String(msgId); });
    if (!msg) return res.status(404).json({ error: 'Message not found' });

    const adminOrModObj = grp.payload.users.find(function (u) { return u.user_id === username && (u.role === 'admin' || u.role === 'mod'); });
    const isAdminOrMod = !!adminOrModObj;
    const isSender = msg.sender === username;
    if (!isAdminOrMod && !isSender) {
      return res.status(403).json({ error: 'Only admins, mods, or the message sender can delete this message' });
    }

    if (msg.media_public_id) {
      await destroyMedia(msg.media_public_id);
    }

    const { error: updErr } = await supabase2
      .from('groups')
      .update({
        payload: {
          ...grp.payload,
          messages: grp.payload.messages.filter(function (m) { return String(m.id) !== String(msgId); })
        }
      })
      .eq('id', groupId);

    if (updErr) throw updErr;

    io.to(`group_${groupId}`)
      .emit('group_message_deleted', { id: parseInt(msgId, 10) });

    res.sendStatus(204);
  } catch (err) {
    console.error(`DELETE /groups/${req.params.groupId}/messages/${req.params.msgId} error:`, err);
    res.status(500).json({ error: err.message });
  }
});

// — DELETE group
app.delete('/groups/:groupId', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data: grp, error: grpErr } = await supabase2
      .from('groups')
      .select('created_by, profile_public_id')
      .eq('id', groupId)
      .single();

    if (grpErr) throw grpErr;

    if (grp.created_by !== username) {
      return res.status(403).json({ error: 'Only the group owner can delete the group' });
    }

    if (grp.profile_public_id) {
      await destroyMedia(grp.profile_public_id);
    }

    const { error: delErr } = await supabase2
      .from('groups')
      .delete()
      .eq('id', groupId);

    if (delErr) throw delErr;

    io.to(`group_${groupId}`).emit('group_deleted', { groupId });
    res.sendStatus(204);
  } catch (err) {
    console.error(`DELETE /groups/${req.params.groupId} error:`, err);
    res.status(500).json({ error: err.message });
  }
});

// — GET discoverable groups
app.get('/groups/discover', async (req, res) => {
  try {
    const { username, query: search = '', limit = 20 } = req.query;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    // Fetch all groups first, then filter with JavaScript
    const { data, error } = await supabase2
      .from('groups')
      .select('*')
      .ilike('name', `%${search}%`)
      .limit(parseInt(limit) * 2); // Get extra to account for filtering

    if (error) return res.status(500).json({ error: error.message });

    // Filter out private/secret groups with JavaScript
    const discoverableGroups = (data || []).filter(group => {
      const privateTypes = ['secret', 'private', 'private_visible'];
      return !privateTypes.includes(group.type);
    });

    // Apply the actual limit after filtering
    const limitedGroups = discoverableGroups

    res.json(limitedGroups);
  } catch (err) {
    console.error('GET /groups/discover error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});
// — GET main feed
app.get('/feed', async (req, res) => {
  try {
    const { username, limit = 50 } = req.query;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data: groups, error: groupsErr } = await supabase2
      .from('groups')
      .select('id')
      .or(`created_by.eq.${username},payload.users.user_id.eq.${username}`);

    if (groupsErr) throw groupsErr;

    const { data: personalPosts, error: perErr } = await supabase2
      .from('Posts')
      .select('*')
      .not('type', 'ilike', 'group-post-%')
      .order('created_at', { ascending: false })
      .limit(parseInt(limit));

    if (perErr) throw perErr;

    var groupPosts = [];
    if (groups && groups.length > 0) {
      for (var k = 0; k < groups.length; k++) {
        const g = groups[k];
        const { data: gp, error: gpErr } = await supabase2
          .from('Posts')
          .select('*, groups(name)')
          .eq('type', `group-post-${g.id}`)
          .order('created_at', { ascending: false });

        if (gpErr) continue;
        groupPosts = groupPosts.concat(gp.map(function (p) { return { ...p, group_name: p.groups ? p.groups.name : null }; }));
      }
    }

    const allPosts = [].concat(personalPosts || [], groupPosts);

    // Hide posts from users the viewer has blocked (client-supplied; there is
    // no `blocked_users` column on `users` to read server-side).
    let blockedUsernames = new Set();
    const clientBlocked = (req.query.blocked || '').toString().split(',').filter(Boolean).map(u => String(u).toLowerCase());
    clientBlocked.forEach(u => blockedUsernames.add(u));

    const ranked = allPosts.filter(p => p && !blockedUsernames.has(p.username)).sort(function (a, b) {
      if (a.created_at !== b.created_at) return new Date(b.created_at) - new Date(a.created_at);
      var aLikes = a.likes ? a.likes.length : 0;
      var bLikes = b.likes ? b.likes.length : 0;
      return bLikes - aLikes;
    }).slice(0, parseInt(limit));

    res.json(ranked);
  } catch (err) {
    console.error('GET /feed error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// — GET group feed
app.get('/groups/:groupId/feed', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Missing username' });

    const { data: grp, error: grpErr } = await supabase2
      .from('groups')
      .select('payload, type')
      .eq('id', groupId)
      .single();

    if (grpErr) return res.status(404).json({ error: grpErr.message });

    if (!grp.payload) grp.payload = {};
    if (!Array.isArray(grp.payload.users)) grp.payload.users = [];

    var accessDenied = false;
    if ((grp.type === 'private_visible' || grp.type === 'secret') && !grp.payload.users.some(function (u) { return u.user_id === username; })) {
      accessDenied = true;
    }
    if (accessDenied) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { data: posts, error } = await supabase2
      .from('Posts')
      .select('*')
      .eq('type', `group-post-${groupId}`)
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });

    const rankedPosts = posts.sort(function (a, b) {
      if (a.created_at !== b.created_at) return new Date(b.created_at) - new Date(a.created_at);
      var aLikes = a.likes ? a.likes.length : 0;
      var bLikes = b.likes ? b.likes.length : 0;
      return bLikes - aLikes;
    });

    res.json(rankedPosts);
  } catch (err) {
    console.error(`GET /groups/${req.params.groupId}/feed error:`, err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// — CREATE group post (no group_id column, behaves like /create-post)
app.post(
  '/groups/:groupId/posts',
  upload.array("media", 6), sessions.actor,
  async (req, res) => {
    try {
      var groupId = req.params.groupId;
      var username = req.body.username;
      var text = req.body.text;
      var visib = req.body.visib || 'group';
      var activities = req.body.activities;
      var options = req.body.options;

      if (!username || !text) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      // load group
      const { data: grp, error: grpErr } = await supabase2
        .from('groups')
        .select('payload, type, name')
        .eq('id', groupId)
        .single();

      if (grpErr) return res.status(404).json({ error: 'Group not found' });

      if (!grp.payload) grp.payload = {};
      if (!Array.isArray(grp.payload.users)) grp.payload.users = [];

      var userRoleObj = grp.payload.users.find(function (u) { return u.user_id === username; });
      var userRole = userRoleObj ? userRoleObj.role : null;
      if (!userRole) return res.status(403).json({ error: 'Not a member' });

      var currentSettings = grp.payload.settings || {};
      if (currentSettings.post_approval && userRole !== 'admin' && userRole !== 'mod') {
        return res.status(403).json({ error: 'Post approval required' });
      }

      if ((grp.type === 'private_visible' || grp.type === 'secret') && !userRole) {
        return res.status(403).json({ error: 'Access denied' });
      }

      // MobUI is Plus-only in normal and group posts.
      const mobUiBlocks = extractMobUIBlocks(text);
      if (mobUiBlocks.length) {
        const { data: author, error: authorError } = await supabase.from("users").select("id, verified, profile_type").eq("username", username).single();
        if (authorError || !author) return res.status(404).json({ error: "User not found." });
        if (String(author.profile_type || "").toLowerCase() !== "organisation") return res.status(403).json({ error: "Interactive MobUI is a Textmob Plus member feature." });
        const { data: activePlus, error: plusError } = await supabase.from("verification_requests").select("id").eq("user_id", author.id).eq("status", "ACCEPTED").gt("verified_until", new Date().toISOString()).order("verified_until", { ascending:false }).limit(1).maybeSingle();
        if (plusError) throw plusError;
        if (!author.verified || !activePlus) return res.status(403).json({ error: "Join Textmob Plus to publish interactive MobUI blocks." });
        const allowed = ["quiz","chart","flowchart","table","calculator","timeline","checklist","decision","accordion","poll","flashcards","cards","callout","slides","code","palette"];
        for (const block of mobUiBlocks) {
          if (!block.closed || allowed.indexOf(block.type) === -1 || block.raw.length > 16000) return res.status(400).json({ error: "A MobUI component is invalid or unsupported." });
          try { const value = JSON.parse(block.raw); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid"); }
          catch (_) { return res.status(400).json({ error: "MobUI component data is invalid." }); }
        }
      }

      // Detect post type (poll vs post)
      var type = "post";
      if (options) {
        try {
          if (typeof options === "string") options = JSON.parse(options);
          if (Array.isArray(options) && options.length >= 2) {
            var validFormat = options.every(function (opt) {
              return typeof opt.id === "number" &&
                typeof opt.text === "string" &&
                Array.isArray(opt.votes);
            });
            if (validFormat) type = "poll";
            else options = null;
          } else options = null;
        } catch (parseErr) {
          options = null;
        }
      }

      // Ignore code and MobUI data when indexing hashtags.
      var hashtags = extractPostHashtags(text);

      // Mentions (@username), sanitized
      var rawMentions = text.match(/@\w+/g) || [];
      var mentions = rawMentions.map(function (m) {
        return m.slice(1).replace(/[^a-zA-Z0-9_]/g, "");
      });

      // Upload media (Cloudinary)
      var mediaUrls = [];
      try {
        var filesArray = req.files ? req.files : [];
        mediaUrls = await Promise.all(
          filesArray.map(function (file) {
            return uploadMedia(file.buffer, { folder: "post-media" }).then(function (result) {
              if (result && result.secure_url) return result.secure_url;
              return Promise.reject(new Error("Cloudinary returned unexpected result"));
            });
          })
        );
      } catch (uploadErr) {
        console.error("[group-post] media upload failed:", uploadErr);
        return res.status(500).json({ error: "Media upload failed" });
      }

      // Set final type for DB: polls stay 'poll', everything else becomes group-post-<groupId>
      var finalType = "";
      finalType = 'group-post-' + groupId;

      // Insert post into DB (NO group_id column)
      var { error: insertError, data } = await supabase2
        .from("Posts")
        .insert([{
          username: username,
          text: text,
          content_format: resolvePostContentFormat(text, req.body.content_format),
          media: mediaUrls,
          likes: [],
          comments: [],
          hashtags: hashtags,
          visib: visib,
          type: finalType,
          options: options,
          activities: activities
        }])
        .select("*")
        .single();

      if (insertError) {
        console.error("[group-post] Error creating post:", insertError);
        return res.status(500).json({ error: "Failed to create post" });
      }

      // Update memoryDB immediately
      if (memoryDb && memoryDb.isReady && data) {
        memoryDb.upsertPost(data);
      }

      // Mobcoin rewards are milestone-based only (see /like-post worker).

      // Immediately respond to client
      res.json({ message: (type === "poll" ? "Poll" : "Group post") + " created successfully!" });

      // Background notifications & AI (non-blocking)
      (async function backgroundWork() {
        try {
          console.log("[group-post] starting backgroundWork for postId:", data.id);

          // notify group members
          var groupMembers = [];
          if (grp.payload && Array.isArray(grp.payload.users)) {
            for (var ii = 0; ii < grp.payload.users.length; ii++) {
              var u = grp.payload.users[ii];
              if (u.user_id !== username) groupMembers.push(u.user_id);
            }
          }

          for (var m = 0; m < groupMembers.length; m++) {
            var member = groupMembers[m];
            var notif = {
              id: Date.now(),
              title: 'New group post',
              message: username + " posted in " + grp.name,
              read: false,
              link: "/post/" + data.id,
              timestamp: new Date().toISOString(),
              type: 'group',
              sender: username,
              data: postNotifData(data, {
                kind: 'group',
                groupId,
                groupName: grp.name,
                actor: { username },
              }),
            };
            try {
              await addNotification(member, notif);
            } catch (addNotifErr) {
              console.error("[group-post] addNotification failed for", member, addNotifErr);
            }

            try {
              var { data: user } = await supabase.from('users').select('email, payload').eq('username', member).single();
              if (user && user.payload && user.payload.opt_email && user.email) {
                await sendNotificationEmail(
                  user.email,
                  `New post in ${grp.name}`,
                  `
                  <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${user.fullname || user.username},</p>
                  <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#0f172a;">${notif.message}</p>
                  <table role="presentation" cellpadding="0" cellspacing="0">
                    <tr>
                      <td align="center" style="background-color:#2563eb;border-radius:8px;">
                        <a href="https://textmob.web.app/group/${encodeURIComponent(grp.name)}" style="display:inline-block;padding:10px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">View Group</a>
                      </td>
                    </tr>
                  </table>
                  `
                );

              }
            } catch (emailErr) {
              console.error("[group-post] checking user/email failed for", member, emailErr);
            }

            try {
              io.to("user_" + member).emit('notification', notif);
            } catch (emitErr) {
              console.error("[group-post] io.emit failed for", member, emitErr);
            }
          }

          // Mentions notifications + TextmobAI trigger (AI first, don't block on emails)
          var safeMediaTypes = [];
          var filesForTypes = req.files ? req.files : [];
          if (filesForTypes.length > 0) {
            safeMediaTypes = filesForTypes.map(function (f) {
              try { return f.mimetype.split("/")[0]; } catch (e) { return "image"; }
            });
          }

          // Fire AI reply immediately if needed
          for (var j = 0; j < mentions.length; j++) {
            var mentionedUser = mentions[j];
            if (mentionedUser && typeof mentionedUser === "string" && mentionedUser.toLowerCase() === "textmobai") {
              triggerAIReply(text, mediaUrls, safeMediaTypes, data.id, "post").catch(function (aiErr) {
                console.error("[group-post] triggerAIReply failed:", aiErr);
              });
            }
          }

          // Then mention notifications (best-effort, don't await)
          for (var j = 0; j < mentions.length; j++) {
            try {
              triggerNotification(mentions[j], 'mentions', {
                msg: username + " mentioned you in a post",
                title: 'New mention',
                link: "/post/" + data.id,
                sender: username,
                data: postNotifData(data, {
                  kind: 'mention',
                  mentions,
                  groupId,
                  groupName: grp.name,
                  actor: { username },
                }),
              }).catch(function () { });
            } catch (addNotifErr2) {
              console.error("[group-post] addNotification failed for", mentions[j], addNotifErr2);
            }
          }

          // emit group new_group_post
          try {
            io.to("group_" + groupId).emit('new_group_post', data);
          } catch (emitGroupErr) {
            console.error("[group-post] io.emit group failed:", emitGroupErr);
          }

          // update badges for sender within group payload (best-effort)
          var senderIndex = -1;
          if (grp.payload && Array.isArray(grp.payload.users)) {
            for (var k = 0; k < grp.payload.users.length; k++) {
              if (grp.payload.users[k].user_id === username) { senderIndex = k; break; }
            }
          }
          if (senderIndex !== -1) {
            var currentBadges = grp.payload.users[senderIndex].badges || {};
            var updatedBadges = { ...currentBadges, helpful: (currentBadges.helpful || 0) + 1 };
            grp.payload.users[senderIndex].badges = updatedBadges;
            try {
              await supabase2.from('groups').update({ payload: grp.payload }).eq('id', groupId);
            } catch (updErr) {
              console.error("[group-post] failed updating group badges:", updErr);
            }
          }

          console.log("[group-post] backgroundWork completed for postId:", data.id);
        } catch (bgErr) {
          console.error("[group-post] unexpected backgroundWork error:", bgErr);
        }
      })();

    } catch (error) {
      console.error("[group-post] Post Creation Error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);


// Socket.IO
io.on('connection', function (socket) {
  socket.on('join_group', function ({ groupId }) { socket.join(`group_${groupId}`); });
  socket.on('leave_group', function ({ groupId }) { socket.leave(`group_${groupId}`); });
  socket.on('join_user', function ({ username }) { socket.join(`user_${username}`); });
  socket.on('mark_message_seen', function ({ groupId, msgId, username }) {
    const body = { username };
    console.log('Mark seen:', { groupId, msgId, username });
  });

  // ─── Live Discussion Rooms ───
  const discussionViewers = globalThis.__discussionViewers || (globalThis.__discussionViewers = new Map());
  const discussionProfiles = globalThis.__discussionProfiles || (globalThis.__discussionProfiles = new Map());

  socket.on('join_discussion', async function ({ roomId, username }) {
    socket.join(`discussion_${roomId}`);
    socket.discussionRoom = roomId;
    socket.discussionUser = username;
    if (!discussionViewers.has(roomId)) discussionViewers.set(roomId, new Set());
    const viewers = discussionViewers.get(roomId);
    const wasNew = !viewers.has(username);
    viewers.add(username);
    const memberList = Array.from(viewers);
    // Entering a room marks it read (clears their badge)
    setDiscussionReadCursor(username, roomId, new Date().toISOString());
    const ownSocket = onlineUsers[username];
    if (ownSocket) ownSocket.emit('discussion_read', { roomId });
    // Always tell the joiner who is in the room (Discord-style member list)
    io.to(socket.id).emit('discussion_room_update', { participant_count: viewers.size, members: memberList });
    if (wasNew) {
      io.to(`discussion_${roomId}`).emit('discussion_room_update', { participant_count: viewers.size, members: memberList });
      // Persist to DB so listing pages show live count
      supabase2.from('live_rooms').update({ participant_count: viewers.size }).eq('id', roomId)
        .then(({ error }) => { if (error) console.error('live_rooms participant_count update err:', error.message); });
    }
  });

  socket.on('leave_discussion', async function ({ roomId }) {
    if (roomId && socket.discussionUser) {
      const viewers = discussionViewers.get(roomId);
      if (viewers) {
        viewers.delete(socket.discussionUser);
        const memberList = Array.from(viewers);
        io.to(`discussion_${roomId}`).emit('discussion_room_update', { participant_count: viewers.size, members: memberList });
        supabase2.from('live_rooms').update({ participant_count: viewers.size }).eq('id', roomId)
          .then(({ error }) => { if (error) console.error('live_rooms participant_count update err:', error.message); });
        // Leaving means "I saw up to here" - messages after this count again
        setDiscussionReadCursor(socket.discussionUser, roomId, new Date().toISOString());
        const ownSocket = onlineUsers[socket.discussionUser];
        if (ownSocket) ownSocket.emit('discussion_read', { roomId });
      }
    }
    socket.leave(`discussion_${roomId}`);
    socket.discussionRoom = null;
    socket.discussionUser = null;
  });

  socket.on('discussion_message', function (data) {
    const { roomId } = data;
    if (roomId) {
      io.to(`discussion_${roomId}`).emit('discussion_message', data);
    }
  });

  socket.on('discussion_typing', function ({ roomId, username }) {
    if (roomId && username) {
      socket.to(`discussion_${roomId}`).emit('discussion_typing', { roomId, username });
    }
  });

  socket.on('discussion_stop_typing', function ({ roomId, username }) {
    if (roomId && username) {
      socket.to(`discussion_${roomId}`).emit('discussion_stop_typing', { roomId, username });
    }
  });

  socket.on('discussion_reaction', function (data) {
    const { roomId } = data;
    if (roomId) {
      io.to(`discussion_${roomId}`).emit('discussion_reaction', data);
    }
  });

  socket.on('discussion_pin', function (data) {
    const { roomId } = data;
    if (roomId) {
      io.to(`discussion_${roomId}`).emit('discussion_pin', data);
    }
  });

  socket.on('discussion_mode_change', function (data) {
    const { roomId } = data;
    if (roomId) {
      io.to(`discussion_${roomId}`).emit('discussion_mode_change', data);
    }
  });

  socket.on('discussion_user_removed', function (data) {
    const { roomId, username } = data;
    if (roomId && username) {
      io.to(`discussion_${roomId}`).emit('discussion_user_removed', data);
    }
  });

  socket.on('discussion_room_ended', function (data) {
    const { roomId } = data;
    if (roomId) {
      io.to(`discussion_${roomId}`).emit('discussion_room_ended', data);
    }
  });

  socket.on('discussion_delete_message', function (data) {
    const { roomId, message_id } = data;
    if (roomId && message_id) {
      io.to(`discussion_${roomId}`).emit('discussion_delete_message', { message_id });
    }
  });

  socket.on('disconnect', function () {
    if (socket.discussionRoom && socket.discussionUser) {
      io.to(`discussion_${socket.discussionRoom}`).emit('discussion_typing', {
        roomId: socket.discussionRoom,
        username: socket.discussionUser,
        stopped: true,
      });
      const viewers = discussionViewers.get(socket.discussionRoom);
      if (viewers) {
        viewers.delete(socket.discussionUser);
        io.to(`discussion_${socket.discussionRoom}`).emit('discussion_room_update', { participant_count: viewers.size, members: Array.from(viewers) });
        supabase2.from('live_rooms').update({ participant_count: viewers.size }).eq('id', socket.discussionRoom)
          .then(({ error }) => { if (error) console.error('live_rooms participant_count update err:', error.message); });
      }
    }
  });
});

// Route: POST /t/send-mobcoins
app.post("/t/send-mobcoins", async (req, res) => {
  const { fromId, toIds, amount, postId } = req.body;

  if (!fromId || !toIds || !Array.isArray(toIds) || toIds.length === 0 || !amount || amount <= 0)
    return res.status(400).send("Invalid transfer data");

  try {
    // Fetch sender's balance and info
    const { data: sender, error: senderErr } = await supabase
      .from("users")
      .select("mobcoins, fullname")
      .eq("username", fromId)
      .single();

    if (senderErr || !sender) return res.status(404).send("Sender not found");

    const totalAmount = amount * toIds.length;
    if ((sender.mobcoins || 0) < totalAmount)
      return res.status(400).send("Insufficient balance for bulk transaction");

    // Verify all recipients exist
    const { data: recipients, error: recipErr } = await supabase
      .from("users")
      .select("username")
      .in("username", toIds);

    if (recipErr) return res.status(500).send("Error verifying recipients");
    const validRecipients = recipients.map(r => r.username);
    const invalidRecipients = toIds.filter(id => !validRecipients.includes(id));
    if (invalidRecipients.length > 0)
      return res.status(404).send(`Recipients not found: ${invalidRecipients.join(", ")}`);

    // Fetch sender's profile pic for notification
    const { data: senderProfile } = await supabase
      .from("users")
      .select("profile_pic")
      .eq("username", fromId)
      .single();
    const senderPic = senderProfile?.profile_pic || null;

    // Proceed with bulk transfer
    const senderName = sender.fullname || fromId;
    const postLink = postId ? `/post/${postId}` : "/wallet";
    const postUrl = postId ? `https://textmob.web.app/post/${postId}` : null;

    await updateMobcoins(fromId, -totalAmount, true, `You sent ${amount} Mobcoins to ${toIds.length} users`, "/wallet");

    for (const toId of toIds) {
      if (postId) {
        const extraMsg = `🎁 <strong>${senderName}</strong> gifted you <strong>${amount} Mobcoins</strong> on your post · <a href="${postUrl}" style="color:#2563eb;text-decoration:underline;">View post</a>`;
        await updateMobcoins(toId, amount, false, `Gift from ${fromId} on post #${postId}`, postLink, extraMsg);
        // Also send a rich notification with sender avatar
        try {
          const { data: recipientUser } = await supabase
            .from("users")
            .select("notifications")
            .eq("username", toId)
            .single();
          if (recipientUser) {
            const existingNotifs = Array.isArray(recipientUser.notifications) ? recipientUser.notifications : [];
            const newNotif = {
              id: Date.now() + Math.random(),
              message: extraMsg,
              read: false,
              link: postLink,
              timestamp: new Date().toISOString(),
              type: 'mobcoins',
              sender: fromId,
              senderPic: senderPic
            };
            const updatedNotifications = existingNotifs.concat([newNotif]);
            await supabase
              .from("users")
              .update({ notifications: updatedNotifications })
              .eq("username", toId);
          }
        } catch (notifErr) {
          console.error("[send-mobcoins] failed to add rich notification:", notifErr);
        }
      } else {
        await updateMobcoins(toId, amount, true, `You received ${amount} from ${fromId}`);
      }
    }

    return res.json({ success: true, message: `Mobcoins sent to ${toIds.length} recipients` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Route: GET /t/wallet?userId=abc
app.get("/t/wallet", async (req, res) => {
  const { userId } = req.query;
  if (!userId) return res.status(400).send("Missing userId");

  try {
    const { data: user, error } = await supabase
      .from("users")
      .select("mobcoins, fullname, username, profile_type")
      .eq("username", userId)
      .single();

    if (error || !user) return res.status(404).send("User not found");

    return res.json({
      username: user.username,
      fullname: user.fullname,
      mobcoins: user.mobcoins,
      profile_type: user.profile_type,
    });
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch wallet" });
  }
});

// Utility function to map organization to provider key
function getProviderKeyFromOrg(org) {
  if (!org) return 'unknown';
  const orgLower = org.toLowerCase();
  if (orgLower.includes('mtn')) return 'mtn';
  if (orgLower.includes('airtel')) return 'airtel';
  if (orgLower.includes('globacom') || orgLower.includes('glo')) return 'glo';
  if (orgLower.includes('9mobile') || orgLower.includes('etisalat')) return 'nine';
  return 'unknown';
}

app.get('/api/detect-operator', async (req, res) => {
  try {
    // Extract client IP
    let clientIp = 'unknown';
    if (req.headers['x-forwarded-for']) {
      clientIp = req.headers['x-forwarded-for'].split(',')[0].trim();
    } else if (req.headers['x-real-ip']) {
      clientIp = req.headers['x-real-ip'];
    } else if (req.connection && req.connection.remoteAddress) {
      clientIp = req.connection.remoteAddress;
    } else if (req.socket && req.socket.remoteAddress) {
      clientIp = req.socket.remoteAddress;
    }

    // Handle IPv6 localhost case
    if (clientIp === '::1' || clientIp === '127.0.0.1') {
      clientIp = '197.210.0.1'; // Use a test Nigerian IP for local development
    }

    // Remove IPv6 prefix if present
    if (clientIp.startsWith('::ffff:')) {
      clientIp = clientIp.replace('::ffff:', '');
    }

    // Query ipapi.co
    const ipapiResponse = await axios.get(`https://ipapi.co/${encodeURIComponent(clientIp)}/json/`, {
      timeout: 5000, // Add timeout to prevent hanging
    });
    const infoJson = ipapiResponse.data;

    // Handle ipapi.co error response
    if (infoJson.error) {
      throw new Error(infoJson.reason || 'ipapi.co API error');
    }

    // Extract organization (fallback to multiple fields)
    const org = infoJson.org || infoJson.isp || infoJson.asn || 'unknown';
    const key = getProviderKeyFromOrg(org);

    // Log for debugging
    console.log('IP:', clientIp, 'Org:', org, 'Provider Key:', key);

    // Return structured response
    res.json({
      key: key,
      org: org,
      ip: clientIp,
      raw: infoJson,
    });
  } catch (error) {
    console.error('Error detecting operator:', error.message);
    res.status(500).json({
      key: 'unknown',
      org: null,
      ip: null,
      raw: { error: error.message },
    });
  }
});


// ─── WEEKLY RECAP SYSTEM ────────────────────────────────────────────────
// Uses only raw DB queries. Skips users with zero activity (no posts + no engagement).
// If user engaged with others' posts, sends an engagement-focused recap.

const recapWeekSent = new Map();

function getWeekKey(date = new Date()) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
}

async function gatherWeeklyActivity(username) {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: newPosts }, { data: allUserPosts }, { data: recentPosts }, { data: user }] = await Promise.all([
    supabase2.from("Posts").select("id, text, likes, comments, created_at, type, media").eq("username", username).gte("created_at", weekAgo).order("created_at", { ascending: false }),
    supabase2.from("Posts").select("id, text, likes, comments, created_at").eq("username", username),
    supabase2.from("Posts").select("id, username, text, likes, comments, created_at").gte("created_at", weekAgo).order("created_at", { ascending: false }),
    supabase.from("users").select("fullname, email").eq("username", username).single()
  ]);

  if (!user || !user.email) return null;

  // Comments received on user's own posts this week
  const commentsReceived = [];
  for (const post of allUserPosts || []) {
    if (post.comments && Array.isArray(post.comments)) {
      for (const c of post.comments) {
        if (c.timestamp && c.timestamp >= weekAgo && c.username !== username) {
          commentsReceived.push({ postId: post.id, postText: post.text, ...c });
        }
      }
    }
  }

  // Engagement: comments user made on OTHER people's posts this week
  const commentsGiven = [];
  for (const post of recentPosts || []) {
    if (post.username === username) continue;
    if (post.comments && Array.isArray(post.comments)) {
      for (const c of post.comments) {
        if (c.timestamp && c.timestamp >= weekAgo && c.username === username) {
          commentsGiven.push({ postId: post.id, postText: post.text, onPostBy: post.username, ...c });
        }
      }
    }
  }

  // Engagement: likes user gave on posts created this week
  let likesGiven = 0;
  for (const post of recentPosts || []) {
    if (post.username === username) continue;
    if (post.likes && Array.isArray(post.likes) && post.likes.includes(username)) {
      likesGiven++;
    }
  }

  let likesOnNewPosts = 0;
  let mostLikedPost = null;
  for (const p of newPosts || []) {
    const likeCount = (p.likes || []).length;
    likesOnNewPosts += likeCount;
    if (!mostLikedPost || likeCount > ((mostLikedPost.likes || []).length)) mostLikedPost = p;
  }

  return {
    postsCreated: newPosts || [],
    commentsReceived,
    commentsGiven,
    likesGiven,
    user,
    totals: {
      postCount: (newPosts || []).length,
      likesOnNewPosts,
      commentsCount: commentsReceived.length,
      commentsGiven: commentsGiven.length,
      likesGiven,
    },
    mostLikedPost
  };
}

async function generateRecapAI(activity) {
  const { postsCreated, commentsReceived, commentsGiven, likesGiven, totals, mostLikedPost, user } = activity;
  const name = user?.fullname || 'there';

  // Truly inactive — skip by returning null
  if (totals.postCount === 0 && totals.commentsCount === 0 && totals.likesOnNewPosts === 0 && totals.commentsGiven === 0 && totals.likesGiven === 0) {
    return null;
  }

  // Only outgoing engagement, no posts
  const onlyEngagement = totals.postCount === 0 && totals.commentsCount === 0 && totals.likesOnNewPosts === 0 && (totals.commentsGiven > 0 || totals.likesGiven > 0);

  const parts = [`Fullname: ${name}`];
  if (totals.postCount > 0) {
    parts.push(`Posts created this week: ${totals.postCount}`);
    for (const p of postsCreated.slice(0, 3)) {
      parts.push(`- "${(p.text || '').slice(0, 100)}" (${(p.likes || []).length} likes, ${(p.comments || []).length} comments)`);
    }
  }
  if (totals.likesOnNewPosts > 0) parts.push(`Total likes received on new posts: ${totals.likesOnNewPosts}`);
  if (totals.commentsCount > 0) {
    parts.push(`Comments received: ${totals.commentsCount}`);
    for (const c of commentsReceived.slice(0, 3)) {
      parts.push(`- @${c.username}: "${(c.text || '').slice(0, 80)}"`);
    }
  }
  if (totals.likesGiven > 0) parts.push(`Likes given to others this week: ${totals.likesGiven}`);
  if (totals.commentsGiven > 0) {
    parts.push(`Comments you left on others' posts: ${totals.commentsGiven}`);
    for (const c of commentsGiven.slice(0, 3)) {
      parts.push(`- on @${c.onPostBy}'s post: "${(c.text || '').slice(0, 80)}"`);
    }
  }
  if (mostLikedPost?.text) {
    parts.push(`Most liked post: "${mostLikedPost.text.slice(0, 120)}" with ${(mostLikedPost.likes || []).length} likes`);
  }

  let systemPrompt;
  if (onlyEngagement) {
    systemPrompt = `You are Textmob's weekly recap assistant. This user didn't post this week but was active engaging with others' content. Write a warm, friendly 2-3 sentence summary acknowledging their engagement and encouraging them to share their own thoughts too. Keep it encouraging. No emojis except one at the end. Sign off with "— Textmob"`;
  } else {
    systemPrompt = `You are Textmob's weekly recap assistant. Write a warm, friendly 2-4 sentence summary of the user's week on Textmob based on their stats. Keep it natural and encouraging. No emojis except one at the end. Sign off with "— Textmob"`;
  }

  const apiKeys = [process.env.GROQ_API_KEY, process.env.GROQ_API_KEY_2, process.env.GROQ_API_KEY_3].filter(Boolean);
  if (apiKeys.length === 0) apiKeys.push(process.env.GROQ_API_KEY_FALLBACK);

  for (let attempt = 0; attempt < apiKeys.length; attempt++) {
    // Jitter to desync parallel workers
    await new Promise(r => setTimeout(r, 100 + Math.random() * 400));
    try {
      const groqModel = "openai/gpt-oss-20b";
      const aiRes = await axios.post("https://api.groq.com/openai/v1/chat/completions", {
        model: groqModel,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Here's the user's weekly stats:\n${parts.join('\n')}\n\nWrite a short, friendly recap.` }
        ],
        temperature: 0.8,
        max_tokens: 500
      }, {
        headers: { Authorization: `Bearer ${apiKeys[attempt]}`, "Content-Type": "application/json" },
        timeout: 30000
      });

      if (aiRes?.data?.choices?.[0]?.message?.content) {
        return aiRes.data.choices[0].message.content.trim();
      }
    } catch (err) {
      if (err?.response?.status === 429 && attempt < apiKeys.length - 1) {
        console.log(`[WeeklyRecap] Key ${attempt + 1} rate-limited, waiting 1s then trying next...`);
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      console.error(`[WeeklyRecap] AI failed for ${name} (key ${attempt + 1}):`, err?.message);
    }
  }

  if (onlyEngagement) {
    return `Hey ${name}, you were active on Textmob this week — you gave ${totals.likesGiven} like(s) and left ${totals.commentsGiven} comment(s). We'd love to see what you have to share too. — Textmob`;
  }
  return `Hey ${name}, here's your weekly Textmob recap! You created ${totals.postCount} post(s) and got ${totals.likesOnNewPosts} like(s) and ${totals.commentsCount} comment(s). Keep being awesome. — Textmob`;
}

async function sendWeeklyRecapEmail(username) {
  try {
    const activity = await gatherWeeklyActivity(username);
    if (!activity || !activity.user || !activity.user.email) return;

    const weekKey = getWeekKey();
    if (recapWeekSent.get(username) === weekKey) return;

    const recapText = await generateRecapAI(activity);
    if (!recapText) {
      console.log(`[WeeklyRecap] Skipping ${username} — no activity this week`);
      return;
    }

    const stats = activity.totals;

    const subject = `Your week on Textmob — ${weekKey}`;

    const plainText = `Hi ${activity.user.fullname || 'there'},

${recapText}

Your activity this week:
${stats.postCount > 0 ? `- ${stats.postCount} post(s) created` : ''}
${stats.likesOnNewPosts > 0 ? `- ${stats.likesOnNewPosts} like(s) received` : ''}
${stats.commentsCount > 0 ? `- ${stats.commentsCount} comment(s) received` : ''}
${stats.likesGiven > 0 ? `- ${stats.likesGiven} post(s) liked` : ''}
${stats.commentsGiven > 0 ? `- ${stats.commentsGiven} reply/comment(s) left` : ''}

Open Textmob: https://textmob.web.app

Notification Settings: https://textmob.web.app/settings/notifications

Textmob, 42 Marina Street, Lagos Island, Lagos, Nigeria`;

    let badgeCells = '';
    if (stats.postCount > 0) badgeCells += `<td style="padding:4px 8px 4px 0;"><span style="display:inline-block;background:#eff6ff;color:#2563eb;padding:4px 12px;border-radius:16px;font-size:13px;font-weight:600;">${stats.postCount} post(s)</span></td>`;
    if (stats.likesOnNewPosts > 0) badgeCells += `<td style="padding:4px 8px;"><span style="display:inline-block;background:#fdf2f8;color:#db2777;padding:4px 12px;border-radius:16px;font-size:13px;font-weight:600;">${stats.likesOnNewPosts} like(s)</span></td>`;
    if (stats.commentsCount > 0) badgeCells += `<td style="padding:4px 8px;"><span style="display:inline-block;background:#ecfdf5;color:#059669;padding:4px 12px;border-radius:16px;font-size:13px;font-weight:600;">${stats.commentsCount} comment(s)</span></td>`;
    if (stats.likesGiven > 0) badgeCells += `<td style="padding:4px 8px;"><span style="display:inline-block;background:#fef3c7;color:#d97706;padding:4px 12px;border-radius:16px;font-size:13px;font-weight:600;">${stats.likesGiven} liked</span></td>`;
    if (stats.commentsGiven > 0) badgeCells += `<td style="padding:4px 0 4px 8px;"><span style="display:inline-block;background:#ede9fe;color:#7c3aed;padding:4px 12px;border-radius:16px;font-size:13px;font-weight:600;">${stats.commentsGiven} replied</span></td>`;
    const statsBlock = badgeCells ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:20px;background:#f8fafc;border-radius:8px;"><tr><td style="padding:16px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${badgeCells}</tr></table></td></tr></table>` : '';

    const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:Inter,Arial,Helvetica,sans-serif;color:#0f172a;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f8fafc;padding:24px 0;">
<tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;">
<tr><td align="center" style="padding:28px 24px 0;">
<img src="https://res.cloudinary.com/dtln8gnxh/image/upload/v1789326672/profile-pictures/hjpbzboieesk1jfb6jrh.png" alt="Textmob" width="40" height="40" style="display:block;margin:0 auto 12px;border-radius:8px;">
<h1 style="margin:0;font-size:22px;font-weight:700;color:#0f172a;letter-spacing:-0.3px;">Your week on Textmob</h1>
<p style="margin:4px 0 0;font-size:14px;color:#64748b;">${weekKey}</p>
</td></tr>
<tr><td style="padding:24px;">
<p style="font-size:16px;line-height:1.7;color:#0f172a;margin:0;white-space:pre-wrap;">${recapText}</p>
${statsBlock}
</td></tr>
<tr><td align="center" style="padding:0 24px 28px;">
<a href="https://textmob.web.app" style="background:#2563eb;color:#ffffff;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px;display:inline-block;">Open Textmob</a>
</td></tr>
<tr><td style="background:#f8fafc;border-top:1px solid #e5e7eb;padding:16px 24px;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%">
<tr><td align="center" style="font-size:12px;color:#94a3b8;line-height:1.5;">
<a href="https://textmob.web.app/settings/notifications" style="color:#2563eb;text-decoration:none;">Notification Settings</a>
<p style="margin:8px 0 0;font-size:11px;color:#94a3b8;">Textmob, 42 Marina Street, Lagos Island, Lagos, Nigeria</p>
<p style="margin:4px 0 0;font-size:11px;color:#94a3b8;">&copy; 2026 Textmob. All rights reserved.</p>
</td></tr>
</table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

    await transporter.sendMail({
      from: `"Textmob" <${process.env.SMTP_USER}>`,
      to: activity.user.email,
      subject,
      text: plainText,
      html,
      headers: { 'List-Unsubscribe': '<https://textmob.web.app/settings/notifications>' }
    });

    recapWeekSent.set(username, weekKey);
    console.log(`[WeeklyRecap] Recap sent to ${username} (${activity.user.email})`);
  } catch (err) {
    console.error(`[WeeklyRecap] Error for ${username}:`, err?.message);
  }
}

async function processAllWeeklyRecaps() {
  console.log('[WeeklyRecap] Starting weekly recap cycle...');
  const weekKey = getWeekKey();
  let sent = 0, skipped = 0, noEmail = 0;

  try {
    const { data: users, error } = await supabase
      .from("users")
      .select("username, email, fullname");

    if (error || !users) {
      console.error('[WeeklyRecap] Failed to fetch users:', error);
      return;
    }

    for (const user of users) {
      if (!user.email) { noEmail++; continue; }
      if (recapWeekSent.get(user.username) === weekKey) { skipped++; continue; }
      await sendWeeklyRecapEmail(user.username);
      sent++;
      // Rate limit: 10 users per second to avoid overwhelming the email server
      if (sent % 10 === 0) await new Promise(r => setTimeout(r, 1000));
    }

    console.log(`[WeeklyRecap] Cycle complete: ${sent} sent, ${skipped} skipped (already sent), ${noEmail} no email`);
  } catch (err) {
    console.error('[WeeklyRecap] Cycle error:', err?.message);
  }
}

// Schedule: check every hour if it's Monday (or time to send)
const WEEKLY_RECAP_CHECK_INTERVAL = 60 * 60 * 1000; // 1 hour
setInterval(() => {
  const now = new Date();
  // Send on Monday between 9-10 AM (server time)
  if (now.getDay() === 1 && now.getHours() === 9) {
    processAllWeeklyRecaps();
  }
}, WEEKLY_RECAP_CHECK_INTERVAL);
// Also run once on startup (in case of restart on a Monday)
if (new Date().getDay() === 1 && new Date().getHours() >= 8 && new Date().getHours() <= 12) {
  setTimeout(processAllWeeklyRecaps, 30000); // 30s delay to let server warm up
}

function getLocalIP() {
  const os = require('os');
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}
// ============================================================
// ADMIN ROUTES (asilfcismail)
// ============================================================

app.post("/api/asilfcismail/check-password",
  require("./server/checkPassword")(supabase, require("./server/loudaCalls").readLoginSession));

app.get("/asilfcismail", (req, res) => {
  res.sendFile(path.join(__dirname, "asilfcismail.html"));
});

app.get("/api/asilfcismail/data", async (req, res) => {
  try {
    const now = new Date();

    let users, posts;

    if (memoryDb && memoryDb.isReady && memoryDb.users.length > 0 && memoryDb.posts.length > 0) {
      users = memoryDb.users;
      posts = memoryDb.posts;
    } else {
      [users, posts] = await Promise.all([
        fetchAll(
          supabase,
          "users",
          "id, profile_pic, username, fullname, mobcoins, followers, created_at, biography, phone, notifications, email, profile_type, disabled, password"
        ),
        fetchAll(
          supabase2,
          "Posts",
          "id, username, type, likes, comments, created_at, text, media, reactions"
        )
      ]);
    }

    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const recentPosts = posts.filter(p => p.created_at && new Date(p.created_at) >= sevenDaysAgo);

    // ANALYTICS LOGIC
    const hourLabels = Array.from({ length: 24 }, (_, i) => `${23 - i} hours ago`);
    const hourCounts = Array(24).fill(0);
    const dayLabels = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now);
      d.setDate(d.getDate() - (6 - i));
      return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    });
    const dayCounts = Array(7).fill(0);
    const weekLabels = Array.from({ length: 4 }, (_, i) => i < 3 ? `${3 - i} weeks ago` : 'This Week');
    const weekCounts = Array(4).fill(0);
    const monthLabels = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now);
      d.setMonth(d.getMonth() - (11 - i));
      return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    });
    const monthCounts = Array(12).fill(0);

    users.forEach(u => {
      if (!u.created_at) return;
      const d = new Date(u.created_at);
      const diffMs = now - d;
      const diffH = Math.floor(diffMs / (1000 * 60 * 60));
      if (diffH >= 0 && diffH < 24) hourCounts[23 - diffH]++;
      const diffD = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      if (diffD >= 0 && diffD < 7) dayCounts[6 - diffD]++;
      const diffW = Math.floor(diffD / 7);
      if (diffW >= 0 && diffW < 4) weekCounts[3 - diffW]++;
      const diffM = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
      if (diffM >= 0 && diffM < 12) monthCounts[11 - diffM]++;
    });

    const postHourLabels = Array.from({ length: 24 }, (_, i) => `${23 - i} hours ago`);
    const postHourCounts = Array(24).fill(0);
    const postDayLabels = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now);
      d.setDate(d.getDate() - (6 - i));
      return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    });
    const postDayCounts = Array(7).fill(0);
    const postWeekLabels = Array.from({ length: 4 }, (_, i) => i < 3 ? `${3 - i} weeks ago` : 'This Week');
    const postWeekCounts = Array(4).fill(0);
    const postMonthLabels = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now);
      d.setMonth(d.getMonth() - (11 - i));
      return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    });
    const postMonthCounts = Array(12).fill(0);

    posts.forEach(p => {
      if (!p.created_at) return;
      const d = new Date(p.created_at);
      const diffMs = now - d;
      const diffH = Math.floor(diffMs / (1000 * 60 * 60));
      if (diffH >= 0 && diffH < 24) postHourCounts[23 - diffH]++;
      const diffD = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      if (diffD >= 0 && diffD < 7) postDayCounts[6 - diffD]++;
      const diffW = Math.floor(diffD / 7);
      if (diffW >= 0 && diffW < 4) postWeekCounts[3 - diffW]++;
      const diffM = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
      if (diffM >= 0 && diffM < 12) postMonthCounts[11 - diffM]++;
    });

    const postMap = {};
    posts.forEach(p => {
      if (p.username) postMap[p.username] = (postMap[p.username] || 0) + 1;
    });

    const posts7dMap = {};
    const likes7dMap = {};
    const comments7dMap = {};
    const emojiRegex = /([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g;

    recentPosts.forEach(p => {
      if (p.username) {
        let postScore = 0;
        const hasMedia = p.media && p.media.length > 0;
        const rawText = p.content || p.text || '';
        const textWithoutEmojis = rawText.replace(emojiRegex, '').trim();
        const wordCount = textWithoutEmojis.split(/\s+/).filter(w => w.length > 0).length;

        if (hasMedia) postScore += 2;
        if (wordCount > 3) postScore += 1;
        else if (!hasMedia) postScore += 0.1;

        posts7dMap[p.username] = (posts7dMap[p.username] || 0) + postScore;
        likes7dMap[p.username] = (likes7dMap[p.username] || 0) + (Array.isArray(p.likes) ? p.likes.length : 0);
        comments7dMap[p.username] = (comments7dMap[p.username] || 0) + (Array.isArray(p.comments) ? p.comments.length : 0);
      }
    });

    const totalLikesPerUser = {};
    const totalCommentsPerUser = {};
    const totalReactionsPerUser = {};

    posts.forEach(p => {
      if (p.username) {
        const likeCount = Array.isArray(p.likes) ? p.likes.length : 0;
        const commentCount = Array.isArray(p.comments) ? p.comments.length : 0;
        const reactionCount = Array.isArray(p.reactions) ? p.reactions.length : 0;

        totalLikesPerUser[p.username] = (totalLikesPerUser[p.username] || 0) + likeCount;
        totalCommentsPerUser[p.username] = (totalCommentsPerUser[p.username] || 0) + commentCount;
        totalReactionsPerUser[p.username] = (totalReactionsPerUser[p.username] || 0) + reactionCount;
      }
    });

    const excluded = ["textmobofficial", "ismailg", "IBG", "IbrahimG", "textmobai", "believersspot"];
    const rankedUsers = users
      .filter(u => !excluded.includes(u.username))
      .map(u => {
        const followers = Array.isArray(u.followers) ? u.followers.length : 0;
        const coins = u.mobcoins || 0;
        const userLikes = totalLikesPerUser[u.username] || 0;
        const userComments = totalCommentsPerUser[u.username] || 0;
        const userReactions = totalReactionsPerUser[u.username] || 0;

        // Hall of Fame Score: Content Appreciation (Likes & Reactions) + Comments + Followers + Mobcoins
        const totalContentAppreciation = userLikes + userReactions;
        const score = (totalContentAppreciation * 3) + (userComments * 2) + followers + Math.floor(coins / 50);

        return {
          id: u.id,
          username: u.username,
          fullname: u.fullname || '',
          avatar: u.profile_pic,
          created_at: u.created_at,
          score
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 20);

    const reactions7dMap = {};
    recentPosts.forEach(p => {
      if (p.username) {
        const reactionCount = Array.isArray(p.reactions) ? p.reactions.length : 0;
        reactions7dMap[p.username] = (reactions7dMap[p.username] || 0) + reactionCount;
      }
    });

    const users7dMetrics = users
      .filter(u => !excluded.includes(u.username))
      .map(u => {
        const posts7d = posts7dMap[u.username] || 0;
        const likes7d = likes7dMap[u.username] || 0;
        const comments7d = comments7dMap[u.username] || 0;
        const reactions7d = reactions7dMap[u.username] || 0;
        const totalEngagement7d = posts7d + likes7d + comments7d;
        const totalReactions = reactions7d > 0 ? reactions7d : likes7d;
        return {
          username: u.username,
          fullname: u.fullname || '',
          avatar: u.profile_pic,
          posts7d,
          likes7d,
          comments7d,
          reactions7d,
          totalEngagement7d,
          mobcoins: u.mobcoins || 0,
          totalReactions
        };
      });

    const weighted7d = users7dMetrics.map(u => {
      const s = 0.6 * u.totalEngagement7d + 0.2 * u.posts7d + 0.2 * u.totalReactions;
      u.score7d = Math.round(s * 10) / 10;
      return u;
    });

    weighted7d.sort((a, b) => b.score7d - a.score7d);
    const topUsers7d = weighted7d.filter(u => u.score7d > 0).slice(0, 10);

    const topCoinHolders = users
      .map(u => ({
        username: u.username,
        fullname: u.fullname || '',
        avatar: u.profile_pic,
        mobcoins: u.mobcoins || 0
      }))
      .sort((a, b) => b.mobcoins - a.mobcoins)
      .slice(0, 5);

    const totalPosts = posts.length;
    const pollPosts = posts.filter(p => p.type === "poll").length;
    const normalPosts = posts.filter(p => p.type === "post" || !p.type || p.type === "text" || p.type === "media").length;
    const anonPosts = posts.filter(p => p.type === "").length;
    const eventPosts = posts.filter(p => p.type === "event").length;
    const totalLikes = posts.reduce((s, p) => s + (Array.isArray(p.likes) ? p.likes.length : 0), 0);
    const totalComments = posts.reduce((s, p) => s + (Array.isArray(p.comments) ? p.comments.length : 0), 0);
    const avgLikes = totalPosts > 0 ? Math.round(totalLikes / totalPosts) : 0;
    const avgComments = totalPosts > 0 ? Math.round(totalComments / totalPosts) : 0;
    const engagementRate = totalPosts > 0 ? ((totalLikes + totalComments) / totalPosts).toFixed(2) : 0;
    const totalMobcoins = users.reduce((s, u) => s + (u.mobcoins || 0), 0);

    const prevWeekUsers = weekCounts[2] || 0;
    const currWeekUsers = weekCounts[3] || 0;
    const userWeeklyGrowth = prevWeekUsers > 0 ? ((currWeekUsers - prevWeekUsers) / prevWeekUsers * 100).toFixed(1) : '0';

    const prevWeekPosts = postWeekCounts[2] || 0;
    const currWeekPosts = postWeekCounts[3] || 0;
    const postWeeklyGrowth = prevWeekPosts > 0 ? ((currWeekPosts - prevWeekPosts) / prevWeekPosts * 100).toFixed(1) : '0';

    const sortedUsers = (users || []).sort((a, b) => {
      const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
      const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
      return dateB - dateA;
    });

    sendAdminJson(res, {
      users: sortedUsers,
      analytics: {
        signups: { hourLabels, hourCounts, dayLabels, dayCounts, weekLabels, weekCounts, monthLabels, monthCounts },
        postCreations: { hourLabels: postHourLabels, hourCounts: postHourCounts, dayLabels: postDayLabels, dayCounts: postDayCounts, weekLabels: postWeekLabels, weekCounts: postWeekCounts, monthLabels: postMonthLabels, monthCounts: postMonthCounts },
        posts: { totalPosts, pollPosts, normalPosts, anonPosts, eventPosts, avgLikes, avgComments, totalLikes, totalComments, engagementRate },
        topUsers: rankedUsers,
        topUsers7d,
        topCoinHolders,
        postCountsPerUser: postMap,
        totalMobcoins,
        userWeeklyGrowth,
        postWeeklyGrowth
      }
    });
  } catch (err) {
    console.error('Analytics error:', err);
    res.status(500).json({ error: "Server error generating analytics" });
  }
});

app.get("/api/admin/payouts", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('redemption_queue')
      .select('*, users(username, fullname, profile_pic)')
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/payout/update", async (req, res) => {
  try {
    const { id, status } = req.body;
    if (!id || !status) return res.status(400).json({ error: "ID and status required" });
    const { data: payout, error: fetchError } = await supabase
      .from('redemption_queue')
      .select('*, users(username, email, fullname)')
      .eq('id', id)
      .single();
    if (fetchError) throw fetchError;
    const { error: updateError } = await supabase
      .from('redemption_queue')
      .update({ status, processed_at: new Date().toISOString() })
      .eq('id', id);
    if (updateError) throw updateError;
    const user = payout.users;
    if (user && user.username) {
      const msg = status === 'COMPLETED'
        ? `Your redemption of ${payout.coin_amount} Mobcoins was processed!`
        : `Your redemption request has been rejected.`;
      const subject = status === 'COMPLETED' ? "Redemption Successful" : "Redemption Update";
      const title = status === 'COMPLETED' ? "Redemption complete" : "Redemption update";
      await triggerNotification(user.username, 'mobcoins', { msg, title, subject, html: msg, link: "/wallet" });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/admin/verification-requests", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('verification_requests')
      .select('id, created_at, users(username)')
      .eq('status', 'PENDING');
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/verification-update", ageCheck.admin, async (req, res) => {
  try {
    const { id, status } = req.body;
    if (!id || !['ACCEPTED', 'REJECTED'].includes(status)) return res.status(400).json({ error: "Invalid request" });
    const updates = { status, updated_at: new Date().toISOString() };
    if (status === 'ACCEPTED') {
      const {data:pending} = await supabase.from('verification_requests').select('user_id,users(profile_type)').eq('id',id).single();
      if (pending?.users?.profile_type?.toLowerCase() !== 'organisation' || !(await ageCheck.approved(pending.user_id)))
        return res.status(403).json({error:'A recent successful age check is required.'});
      const oneMonthFromNow = new Date();
      oneMonthFromNow.setMonth(oneMonthFromNow.getMonth() + 1);
      updates.verified_until = oneMonthFromNow.toISOString();
    }
    const { data: request, error: updateError } = await supabase
      .from('verification_requests')
      .update(updates)
      .eq('id', id)
      .select('user_id, users(username)')
      .single();
    if (updateError) throw updateError;
    if (status === 'ACCEPTED') {
        await triggerNotification(request.users.username, 'verification', { msg: "You have been verified!", title: "Verification accepted", data: { kind: 'system' }, subject: "Verification Accepted!", html: `Hi @${request.users.username},<br><br>You are now verified!`, link: "/accountscenter" });
    } else {
        await triggerNotification(request.users.username, 'verification', { msg: "Your verification was rejected.", title: "Verification update", data: { kind: 'system' }, subject: "Verification Update", html: `Hi @${request.users.username},<br><br>Please ensure you meet all criteria.`, link: "/accountscenter" });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/user/toggle-status", async (req, res) => {
  try {
    const { userId, disabled } = req.body;
    if (!userId) return res.status(400).json({ error: "User ID required" });

    const { data: user, error: fetchErr } = await supabase
      .from('users')
      .select('username')
      .eq('id', userId)
      .single();
    if (fetchErr) throw fetchErr;

    const disabledStr = String(!!disabled);
    const { error } = await supabase.from('users').update(disabled || !textDb ? { disabled: disabledStr } : { disabled: disabledStr, deletion_request: null, deletion_due: null }).eq('id', userId);
    if (error) throw error;
    if (disabled) await sessions.revoke(userId);
    invalidateDisabledCache(user && user.username);

    // Update MemoryDB in real-time
    if (memoryDb && memoryDb.isReady && user) {
      memoryDb.updateUser(user.username, { disabled: disabledStr });
      if (disabled) {
        memoryDb.removeUserPosts(user.username);
      }
    }

    res.json({ success: true, disabled: disabledStr });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/user/update-coins", async (req, res) => {
  try {
    const { userId, mobcoins } = req.body;
    if (!userId) return res.status(400).json({ error: "User ID required" });

    const { data: user, error: fetchErr } = await supabase
      .from('users')
      .select('username')
      .eq('id', userId)
      .single();
    if (fetchErr) throw fetchErr;

    const { error } = await supabase.from('users').update({ mobcoins: parseInt(mobcoins) || 0 }).eq('id', userId);
    if (error) throw error;

    // Update MemoryDB in real-time
    if (memoryDb && memoryDb.isReady && user) {
      memoryDb.updateUser(user.username, { mobcoins: parseInt(mobcoins) || 0 });
    }

    res.json({ success: true, mobcoins });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── NEW ADMIN ENDPOINTS ──────────────────────────────────────────────────────

app.post("/api/admin/user/set-verified", ageCheck.admin, async (req, res) => {
  try {
    const { userId, verified } = req.body;
    if (!userId) return res.status(400).json({ error: "User ID required" });

    const { data: user, error: fetchErr } = await supabase
      .from("users")
      .select("id, username, fullname, profile_type")
      .eq("id", userId)
      .single();
    if (fetchErr) throw fetchErr;
    if (verified && !(await ageCheck.approved(user.id))) return res.status(403).json({error:'A recent successful age check is required.'});
    if (verified && String(user.profile_type || "").toLowerCase() !== "organisation") {
      return res.status(403).json({ error: "Only Organisation accounts can become Textmob Plus members." });
    }

    const { error: updateErr } = await supabase
      .from("users")
      .update({ verified: !!verified })
      .eq("id", userId);
    if (updateErr) throw updateErr;

    // Keep manual verifies on the same 30-day lifecycle as paid ones:
    // the status tab + hourly cleanup worker both read verification_requests,
    // so a manual verify must write a row or the badge never counts down / never revokes.
    let verifiedUntil = null;
    if (verified && user) {
      verifiedUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const { data: existingReq } = await supabase
        .from("verification_requests")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "ACCEPTED")
        .gt("verified_until", new Date().toISOString())
        .single();
      if (existingReq) {
        await supabase
          .from("verification_requests")
          .update({ verified_until: verifiedUntil.toISOString(), updated_at: new Date().toISOString() })
          .eq("id", existingReq.id);
      } else {
        await supabase.from("verification_requests").insert([{
          user_id: user.id,
          status: "ACCEPTED",
          verified_until: verifiedUntil.toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }]);
      }
    } else if (!verified && user) {
      await supabase
        .from("verification_requests")
        .update({ status: "EXPIRED", updated_at: new Date().toISOString() })
        .eq("user_id", user.id)
        .eq("status", "ACCEPTED");
    }

    // Update MemoryDB in real-time
    if (memoryDb && memoryDb.isReady && user) {
      memoryDb.updateUser(user.username, { verified: !!verified });
    }

    if (verified && user) {
      await triggerNotification(user.username, 'verification', {
        msg: `You are now a verified Textmob user, @${user.username}.${verifiedUntil ? ` Your verification is active until ${verifiedUntil.toLocaleDateString()}.` : ""}`,
        title: "You are now verified",
        subject: "You are now a verified Textmob user",
        html: `Hi ${user.fullname || user.username},<br><br>Congratulations! You are now a verified Textmob user. Enjoy your verified badge, creator earnings, and verified tools.${verifiedUntil ? `<br><br>Your verification is active until <strong>${verifiedUntil.toLocaleDateString()}</strong>. Renew from the Accounts Center.` : ""}`,
        link: "/accountscenter"
      });
    }

    res.json({ success: true, verified: !!verified, verified_until: verifiedUntil ? verifiedUntil.toISOString() : null });
  } catch (err) {
    console.error("[ADMIN SET VERIFIED ERROR]", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/admin/user/details", async (req, res) => {
  try {
    const { userId } = req.query;
    if (!userId) return res.status(400).json({ error: "User ID required" });

    const { data: user, error } = await supabase
      .from("users")
      .select("*")
      .eq("id", userId)
      .single();
    if (error) throw error;

    const { data: posts, error: postsErr } = await supabase2
      .from("Posts")
      .select("id, type, text, created_at, likes, comments, media")
      .eq("username", user.username)
      .order("created_at", { ascending: false })
      .limit(20);
    if (postsErr) throw postsErr;

    sendAdminJson(res, { user, posts: posts || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: Send notification (in-app + email) ─────────────────────────────
app.post("/api/admin/notify-user", express.json(), async (req, res) => {
  try {
    const { userId, username, message, link, type, sendInApp, sendEmail, subject, html } = req.body;
    if (!message || !message.trim()) return res.status(400).json({ error: "Message is required" });
    let targetUsername = username;
    let targetEmail = null;
    let targetFullname = null;
    if (userId) {
      const { data: u, error } = await supabase.from("users").select("username, email, fullname").eq("id", userId).single();
      if (error || !u) return res.status(404).json({ error: "User not found" });
      targetUsername = u.username;
      targetEmail = u.email;
      targetFullname = u.fullname;
    } else if (username) {
      const { data: u, error } = await supabase.from("users").select("username, email, fullname").eq("username", username).single();
      if (error || !u) return res.status(404).json({ error: "User not found" });
      targetUsername = u.username;
      targetEmail = u.email;
      targetFullname = u.fullname;
    } else {
      return res.status(400).json({ error: "username or userId required" });
    }

    const doInApp = sendInApp !== false;
    const doEmail = !!sendEmail;
    const notifType = type || "admin";
    const notifLink = link || "/";
    const emailSubject = subject || "New notification from Textmob";
    const emailHtml = html || `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#0f172a;">Hi ${targetFullname || targetUsername},</p><p style="margin:0;font-size:15px;line-height:1.6;color:#0f172a;">${message}</p>`;

    let inAppOk = false;
    let emailOk = false;

    if (doInApp) {
      await addNotification(targetUsername, {
        id: Date.now() + Math.random(),
        title: subject || "Textmob",
        message: message,
        read: false,
        link: notifLink,
        timestamp: new Date().toISOString(),
        type: notifType,
        sender: "admin",
        data: { kind: notifType },
      });
      inAppOk = true;
    }

    if (doEmail && targetEmail) {
      sendNotificationEmail(targetEmail, emailSubject, emailHtml);
      emailOk = true;
    } else if (doEmail && !targetEmail) {
      return res.status(400).json({ error: "User has no email; cannot send email" });
    }

    res.json({ success: true, inApp: inAppOk, email: emailOk, username: targetUsername });
  } catch (err) {
    console.error("[ADMIN NOTIFY ERROR]", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/admin/posts", async (req, res) => {
  try {
    const { search, username, limit: queryLimit, id } = req.query;
    let query = supabase2
      .from("Posts")
      .select("id, username, type, text, created_at, likes, comments, media, boost_score")
      .order("created_at", { ascending: false });

    if (username) query = query.eq("username", username);
    if (search) query = query.ilike("text", `%${search}%`);
    if (id) query = query.eq("id", id);

    const qLimit = parseInt(queryLimit) || 50;
    query = query.limit(qLimit);

    const { data: posts, error } = await query;
    if (error) throw error;

    res.json(posts || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/delete-post", async (req, res) => {
  try {
    const { postId } = req.body;
    if (!postId) return res.status(400).json({ error: "postId required" });

    const { data: post, error: fetchErr } = await supabase2
      .from("Posts")
      .select("media_public_ids")
      .eq("id", postId)
      .single();
    if (fetchErr) throw fetchErr;

    (post.media_public_ids || []).forEach(async publicId => {
      await destroyMedia(publicId);
    });

    const { error: deleteErr } = await supabase2
      .from("Posts")
      .delete()
      .eq("id", postId);
    if (deleteErr) throw deleteErr;

    if (memoryDb && memoryDb.isReady) {
      memoryDb.posts = memoryDb.posts.filter(p => String(p.id) !== String(postId));
    }

    res.json({ success: true, message: "Post deleted by admin" });
  } catch (err) {
    console.error("[ADMIN DELETE POST ERROR]", err);
    res.status(500).json({ error: err.message });
  }
});

// ─── Boost Post ──────────────────────────────────────────────────────
app.post("/api/boost-post", express.json(), async (req, res) => {
  try {
    const { postId, username, boostAmount } = req.body;
    if (!postId || !username || !boostAmount) return res.status(400).json({ error: "Missing fields" });
    if (boostAmount < 1 || boostAmount > 100) return res.status(400).json({ error: "Boost amount 1-100" });

    const cost = boostAmount * MOBCOIN_BOOST_COST_PER_POINT;

    const { data: user } = await supabase.from("users").select("mobcoins").eq("username", username).single();
    if (!user || (user.mobcoins || 0) < cost) return res.status(400).json({ error: "Insufficient mobcoins" });

    await supabase.from("users").update({ mobcoins: (user.mobcoins || 0) - cost }).eq("username", username);
    if (memoryDb?.isReady) {
      const u = memoryDb.findUser(username);
      if (u) u.mobcoins = (u.mobcoins || 0) - cost;
    }

    const { data: post, error: fetchErr } = await supabase2.from("Posts").select("boost_score").eq("id", postId).single();
    if (fetchErr) return res.status(500).json({ error: "Failed to fetch post: " + fetchErr.message });
    const currentBoost = post?.boost_score || 0;
    const { error: updateErr } = await supabase2.from("Posts").update({ boost_score: currentBoost + boostAmount, boosted: (currentBoost + boostAmount) > 0 }).eq("id", postId);
    if (updateErr) return res.status(500).json({ error: "Failed to update boost: " + updateErr.message });

    if (memoryDb?.isReady) {
      const p = memoryDb.findPost(postId);
      if (p) { p.boost_score = currentBoost + boostAmount; p.boosted = (currentBoost + boostAmount) > 0; }
    }

    res.json({ success: true, newBoostScore: currentBoost + boostAmount, cost });
  } catch (err) {
    console.error("Boost error:", err);
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin Set Boost ─────────────────────────────────────────────────
app.post("/api/admin/set-boost", express.json(), async (req, res) => {
  try {
    const { postId, boostScore } = req.body;
    await supabase2.from("Posts").update({ boost_score: boostScore, boosted: boostScore > 0 }).eq("id", postId);
    if (memoryDb?.isReady) {
      const p = memoryDb.findPost(postId);
      if (p) { p.boost_score = boostScore; p.boosted = boostScore > 0; }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Track Profile View ──────────────────────────────────────────────
app.post("/api/track-profile-view", express.json(), async (req, res) => {
  try {
    const { targetUsername, viewerUsername } = req.body;
    if (!targetUsername || !viewerUsername) return res.status(400).json({ error: "Missing fields" });
    if (targetUsername === viewerUsername) return res.json({ success: true });

    const { data: user } = await supabase.from("users").select("profile_views").eq("username", targetUsername).single();
    const views = (user?.profile_views || 0) + 1;
    await supabase.from("users").update({ profile_views: views }).eq("username", targetUsername);
    if (memoryDb?.isReady) {
      const u = memoryDb.findUser(targetUsername);
      if (u) u.profile_views = views;
    }
    res.json({ success: true, views });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── User Stats ──────────────────────────────────────────────────────
app.get("/api/user/stats", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Username required" });

    const { data: user } = await supabase.from("users").select("mobcoins, profile_views, followers, following, created_at").eq("username", username).single();
    const { count: postCount } = await supabase2.from("Posts").select("*", { count: "exact", head: true }).eq("username", username);

    res.json({
      mobcoins: user?.mobcoins || 0,
      profileViews: user?.profile_views || 0,
      followerCount: user?.followers?.length || 0,
      followingCount: user?.following?.length || 0,
      postCount,
      joinedAt: user?.created_at
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Get User Following List ─────────────────────────────────────────
app.get("/get-user-following", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.json([]);
    const { data: user } = await supabase.from("users").select("following").eq("username", username).single();
    res.json(Array.isArray(user?.following) ? user.following : []);
  } catch (err) {
    res.json([]);
  }
});

// ─── User Boosted Posts ──────────────────────────────────────────────
app.get("/api/user/boosted-posts", async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Username required" });
    const { data } = await supabase2.from("Posts").select("*").eq("username", username).gt("boost_score", 0).order("created_at", { ascending: false }).limit(50);
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── App version / update channel ─────────────────────────────
let appVersionCache = null;
let appVersionExpiry = 0;
app.get("/api/app-version", async (req, res) => {
  try {
    if (appVersionCache && Date.now() < appVersionExpiry) {
      return res.json(appVersionCache);
    }
    const { data, error } = await supabase
      .from("app_versions")
      .select("*")
      .eq("id", "current")
      .single();
    if (error) {
      console.error("[app-version] fetch error:", error.message);
      return res.json({ version: null });
    }
    appVersionCache = {
      version: (data && data.version) || null,
      apk_url: (data && data.apk_url) || "",
      notes: (data && data.notes) || "",
      published_at: (data && data.published_at) || null,
      grace_days: (data && data.grace_days) || 7
    };
    appVersionExpiry = Date.now() + 30 * 1000;
    res.json(appVersionCache);
  } catch (err) {
    console.error("[app-version] error:", err.message);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/api/admin/app-version", async (req, res) => {
  try {
    const { version, apk_url, notes, grace_days } = req.body || {};
    if (!version) return res.status(400).json({ error: "version required" });
    const grace = Math.max(1, parseInt(grace_days, 10) || 7);
    const { error } = await supabase.from("app_versions").upsert({
      id: "current",
      version: String(version),
      apk_url: apk_url || "",
      notes: notes || "",
      grace_days: grace,
      published_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }, { onConflict: "id" });
    if (error) throw error;
    appVersionCache = null;
    res.json({ ok: true });
  } catch (err) {
    console.error("[admin app-version] error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── DevPay Verification Payment Endpoints ────────────────────────────────────

// POST /api/devpay/checkout — Generate a secure DevPay checkout URL for verification
app.post("/api/devpay/checkout", express.json(), async (req, res) => {
  try {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "Username required" });

    // Check if user already has active verification
    const { data: user, error: userErr } = await supabase
      .from("users")
      .select("id, verified, username, profile_type")
      .eq("username", username)
      .single();
    if (userErr || !user) return res.status(404).json({ error: "User not found" });
    if (String(user.profile_type || "").toLowerCase() !== "organisation") return res.status(403).json({ error: "Create or switch to an Organisation account before joining Textmob Plus." });

    if (!(await ageCheck.approved(user.id))) return res.status(403).json({error:'Complete age verification first.'});
    // Check for existing active verification request
    const now = new Date().toISOString();
    const { data: activeReq } = await supabase
      .from("verification_requests")
      .select("id, verified_until, status")
      .eq("user_id", user.id)
      .eq("status", "ACCEPTED")
      .gt("verified_until", now)
      .single();

    if (activeReq) {
      return res.status(400).json({
        error: "Already a Textmob Plus member",
        verified_until: activeReq.verified_until,
      });
    }

    // Generate secure checkout URL
    // Slug must match the "Configuration Anchor" created in DevPay Dashboard
    const checkoutUrl = devpay.generateSecureCheckoutUrl("textmob-verified", {
      amount: 1000.00,
      description: "Textmob Plus membership (1 Month)",
      metadata: {
        username: user.username,
        textmob_user_id: user.id,
        type: "textmob_plus",
      },
    });

    res.json({ url: checkoutUrl });
  } catch (err) {
    console.error("[DEVPAy CHECKOUT ERROR]", err);
    res.status(500).json({ error: "Failed to create checkout session" });
  }
});

// POST /webhooks/devpay — Handle DevPay payment confirmation webhook
app.post("/webhooks/devpay", express.json(), async (req, res) => {
  // Manually verify HMAC signature (mirrors devpay.webhookMiddleware logic)
  const signature = req.headers['x-devpay-signature'];
  if (!signature) return res.status(401).json({ error: 'No signature' });

  const payload = JSON.stringify(req.body);
  const expected = crypto.createHmac('sha256', process.env.DEVPAY_SECRET).update(payload).digest('hex');
  if (signature !== expected) return res.status(403).json({ error: 'Invalid signature' });

  const { event, data } = req.body;

  if (event !== "payment.success") {
    console.log(`[DEVPAy WEBHOOK] Ignoring event: ${event}`);
    return res.status(200).send('OK');
  }

  try {
    const { metadata, amount, reference } = data;
    const { textmob_user_id, username, type } = metadata || {};

    if (!textmob_user_id || !username) {
      console.error("[DEVPAy WEBHOOK] Missing textmob_user_id or username in metadata");
      return res.status(200).send('OK');
    }

    const { data: paidUser, error: paidUserError } = await supabase
      .from("users")
      .select("username, profile_type")
      .eq("id", textmob_user_id)
      .single();
    if (paidUserError || !paidUser || paidUser.username !== username) {
      console.warn("[DEVPAy WEBHOOK] Account metadata did not match a Textmob user.");
      return res.status(200).send("OK");
    }
    if (String(paidUser.profile_type || "").toLowerCase() !== "organisation") {
      console.warn("[DEVPAy WEBHOOK] Textmob Plus requires an Organisation account.");
      return res.status(200).send("OK");
    }

    if (!(await ageCheck.approved(textmob_user_id))) return res.status(403).send('Age check required');
    if (type !== "textmob_plus") {
      console.warn(`[DEVPAy WEBHOOK] Unexpected metadata type: ${type}`);
      return res.status(200).send('OK');
    }

    // Verify the selected membership payment amount.
    if (Number(amount) !== 1000) {
      console.warn(`[DEVPAy WEBHOOK] Insufficient amount: ${amount}`);
      return res.status(200).send('OK');
    }

    console.log(`[DEVPAy WEBHOOK] Payment verified for @${username}: ₦${amount} (ref: ${reference})`);

    // Set verification expiry to 1 month from now
    const verifiedUntil = new Date();
    verifiedUntil.setMonth(verifiedUntil.getMonth() + 1);

    // Upsert verification request
    const { data: existingReq } = await supabase
      .from("verification_requests")
      .select("id")
      .eq("user_id", textmob_user_id)
      .eq("status", "ACCEPTED")
      .gt("verified_until", new Date().toISOString())
      .single();

    if (existingReq) {
      // Extend existing verification
      await supabase
        .from("verification_requests")
        .update({
          verified_until: verifiedUntil.toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingReq.id);
    } else {
      // Create new verification request
      await supabase.from("verification_requests").insert([{
        user_id: textmob_user_id,
        status: "ACCEPTED",
        verified_until: verifiedUntil.toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }]);
    }

    // Update user's verified status
    await supabase
      .from("users")
      .update({ verified: true })
      .eq("id", textmob_user_id);

    // Send notification
    await triggerNotification(username, "verification", {
      msg: `You are now a verified Textmob user. Your verification is active until ${verifiedUntil.toLocaleDateString()}.`,
      title: 'You are now verified',
      data: { kind: 'system' },
      subject: "You are now a verified Textmob user",
      html: `<p>Hi <strong>@${username}</strong>,</p>
             <p>Congratulations! You are now a verified Textmob user.</p>
             <p>Your verified blue tick, creator earnings, and verified tools are active until <strong>${verifiedUntil.toLocaleDateString()}</strong>.</p>
             <p>You can manage your verification anytime from the Accounts Center.</p>`,
      link: "/accountscenter",
    });

    console.log(`[DEVPAy WEBHOOK] ✅ Textmob Plus active for @${username} until ${verifiedUntil.toISOString()}`);
  } catch (err) {
    console.error("[DEVPAy WEBHOOK] Error processing payment:", err);
  }

  return res.status(200).send('OK');
});

// GET /api/devpay/verification-status — Check a user's verification status
app.get(["/api/devpay/verification-status", "/api/textmob-plus/status"], async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: "Username required" });

    const { data: user, error: userErr } = await supabase
      .from("users")
      .select("id, verified, profile_type")
      .eq("username", username)
      .single();
    if (userErr || !user) return res.status(404).json({ error: "User not found" });

    const now = new Date().toISOString();
    const { data: activeReq } = await supabase
      .from("verification_requests")
      .select("verified_until, status, created_at")
      .eq("user_id", user.id)
      .eq("status", "ACCEPTED")
      .gt("verified_until", now)
      .order("verified_until", { ascending: false })
      .limit(1)
      .single();

    const userIsVerified = user.verified === true || String(user.verified).toLowerCase() === "true";
    const isPlus = !!activeReq && userIsVerified;
    res.json({
      plus: isPlus,
      verified: isPlus,
      profile_type: user.profile_type || "individual",
      verified_until: activeReq && activeReq.verified_until ? activeReq.verified_until : null,
      started_at: activeReq && activeReq.created_at ? activeReq.created_at : null
    });
  } catch (err) {
    console.error("[TEXTMOB PLUS STATUS ERROR]", err);
    res.status(500).json({ error: "Failed to check Textmob Plus status" });
  }
});

// ─── Music Search & Recognition (Jamendo + iTunes fallback) ───
async function queryJamendoTracks({ q = '', speed = '', tags = '', limit = 15 } = {}) {
  const clientId = process.env.JAMENDO_CLIENT_ID || '';
  if (!clientId) return [];
  try {
    const params = new URLSearchParams({
      client_id: clientId,
      format: 'json',
      limit: String(limit),
      include: 'musicinfo',
      audioformat: 'mp32',
    });
    if (q) params.set('fuzzysearch', q);
    if (speed) params.set('speed', speed);
    if (tags) params.set('fuzzytags', tags);
    const resp = await fetch(`https://api.jamendo.com/v3.0/tracks/?${params.toString()}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    return (Array.isArray(data.results) ? data.results : []).map(t => ({
      id: `jamendo_${t.id}`,
      source: 'jamendo',
      name: t.name || 'Untitled',
      artist_name: t.artist_name || 'Jamendo Artist',
      album: t.album_name || '',
      artwork: t.album_image || t.image || '',
      audio: t.audio || t.audiodownload || '',
      shareurl: t.shareurl || '',
      duration: t.duration || 0,
      musicinfo: t.musicinfo || null,
    }));
  } catch {
    return [];
  }
}

async function queryItunesTracks(q, limit = 15) {
  if (!q) return [];
  try {
    const resp = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=${limit}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    return (Array.isArray(data.results) ? data.results : []).map(r => ({
      id: r.trackId,
      source: 'itunes',
      name: r.trackName,
      artist_name: r.artistName,
      album: r.collectionName || '',
      artwork: (r.artworkUrl100 || '').replace('100x100', '300x300'),
      audio: r.previewUrl || '',
      shareurl: r.trackViewUrl || '',
      duration: Math.round((r.trackTimeMillis || 0) / 1000),
      genre: r.primaryGenreName || '',
    }));
  } catch {
    return [];
  }
}

app.get("/api/music/search", async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ results: [] });
    const [jamendo, itunes] = await Promise.all([
      queryJamendoTracks({ q, limit: 10 }),
      queryItunesTracks(q, 12),
    ]);
    return res.json({ results: [...jamendo, ...itunes] });
  } catch (err) {
    console.error("[MUSIC SEARCH ERROR]", err);
    return res.status(500).json({ error: "Music search failed" });
  }
});

app.post("/api/music/recognize", async (req, res) => {
  try {
    const { bpm = 0, energy = 0, brightness = 0, caption = '', hashtags = [] } = req.body || {};
    const speed = bpm >= 130 ? 'veryhigh' : bpm >= 110 ? 'high' : bpm >= 85 ? 'medium' : bpm > 0 ? 'low' : '';
    const moodTag = energy > 0.35 ? 'electronic+dance+energetic' : brightness > 0.5 ? 'pop+indie' : 'chill+ambient+hiphop';
    const cleanHint = String(caption || '').replace(/<[^>]*>/g, '').replace(/[#@]\S+/g, '').trim();
    const tagHint = Array.isArray(hashtags) && hashtags.length ? hashtags[0] : '';
    const searchHint = tagHint || cleanHint.split(/\s+/).slice(0, 4).join(' ') || (energy > 0.35 ? 'afrobeats dance' : 'afrobeats chill');

    const [jamendo, itunes] = await Promise.all([
      queryJamendoTracks({ q: cleanHint ? searchHint : '', speed, tags: moodTag, limit: 8 }),
      queryItunesTracks(searchHint, 8),
    ]);

    const combined = [...jamendo, ...itunes].map((track, idx) => {
      // Measure acoustic + metadata similarity score (0–99)
      let score = track.source === 'jamendo' ? 78 : 72;
      if (track.musicinfo?.speed && speed && track.musicinfo.speed === speed) score += 12;
      if (track.audio) score += 5;
      score = Math.min(98, Math.max(55, score - idx * 3));
      return { ...track, confidence: score };
    });

    combined.sort((a, b) => b.confidence - a.confidence);
    return res.json({
      match: combined[0] || null,
      candidates: combined.slice(0, 5),
      measured: { bpm, energy, brightness, speed: speed || 'medium', moodTag },
    });
  } catch (err) {
    console.error("[MUSIC RECOGNIZE ERROR]", err);
    return res.status(500).json({ error: "Music recognition failed" });
  }
});

// Serve the distributable APK (drop thetextmobapp.apk into public/apk/)
app.use("/apk", express.static(path.join(__dirname, "public", "apk")));

// Fallback catch-all route for SPA routing.
// API-shaped requests must NOT get the 54KB admin HTML back with a 200 — the
// mobile client treats 200 + non-JSON as success and caches it, which was
// downloading tens of KB of garbage per phantom endpoint per feed load.
const API_PATH_RE = /^\/(api|get-|create-|send-|update-|delete-|add-|remove-|like-|unlike-|follow|unfollow|search|profile|users|user|posts|post|tatu|balance|hashtag|notifications|chats|chat|messages|message|comments|comment|stories|sparks|snaps|leaderboard|trending-|ms-|suggestions|suggestion|hall-of-fame|transactions|wallet|events|discussions|check-|reset-|verify-|resend-|signup|login|logout|auth|me|status)/i;
app.use((req, res) => {
  const p = req.path || '';
  const accept = String(req.headers.accept || '');
  const wantsJson = accept.includes('application/json') || API_PATH_RE.test(p);
  if (wantsJson) {
    res.status(404);
    return res.json({ ok: false, error: `Not found: ${req.method} ${p}`, status: 404 });
  }
  return res.sendStatus(404);
});

// Periodically persist seen maps to disk (every 5 minutes) and trim caches.
function runLightTrim() {
  trimSeenMaps();
  if (memoryDb && memoryDb.isReady) {
    memoryDb.userPostSeenMap = userPostSeenMap;
    memoryDb.userSnapSeenMap = userSnapSeenMap;
    memoryDb.saveSeenMaps();
  }
  // Drop expired disabled-user / preview / reset-code entries.
  const now = Date.now();
  for (const [k, v] of disabledUserCache) if (!v || v.expires <= now) disabledUserCache.delete(k);
  while (disabledUserCache.size > 5000) disabledUserCache.delete(disabledUserCache.keys().next().value);
  for (const [k, v] of urlPreviewCache) if (!v || v.expires <= now) urlPreviewCache.delete(k);
  while (urlPreviewCache.size > 500) urlPreviewCache.delete(urlPreviewCache.keys().next().value);
  while (postLinkPreviewStore.size > 1000) postLinkPreviewStore.delete(postLinkPreviewStore.keys().next().value);
  for (const [k, v] of cach) if (!v || now - v.ts > CACHE_TTL_MS) cach.delete(k);
  while (cach.size > 1000) cach.delete(cach.keys().next().value);
  while (resetCodes.length > 1000) resetCodes.shift();
  if (Object.keys(tatuPageViewCounts).length > 500) {
    const top = Object.entries(tatuPageViewCounts).sort((a, b) => b[1] - a[1]).slice(0, 200);
    for (const k of Object.keys(tatuPageViewCounts)) delete tatuPageViewCounts[k];
    for (const [k, v] of top) tatuPageViewCounts[k] = v;
  }
  if (tatuEvents.length > TATU_MAX_EVENTS) tatuEvents.splice(0, tatuEvents.length - Math.floor(TATU_MAX_EVENTS * 0.7));
  trimTatuSessions();
}
const lightTrimTimer = setInterval(runLightTrim, 5 * 60 * 1000);
if (lightTrimTimer.unref) lightTrimTimer.unref();

// Maintenance hooks used by the memory guard and /blackbaze-admin/api/ops/*.
runtime.registerCleanup('seen-maps', () => {
  trimSeenMaps();
  return { posts: userPostSeenMap.size, snaps: userSnapSeenMap.size };
});
runtime.registerCleanup('tatu', () => {
  let removed = 0;
  if (tatuEvents.length > TATU_MAX_EVENTS) {
    removed = tatuEvents.length - Math.floor(TATU_MAX_EVENTS * 0.7);
    tatuEvents.splice(0, removed);
  }
  return { events: tatuEvents.length, sessions: tatuSessions.size, removed };
});
runtime.registerCleanup('caches', () => {
  const now = Date.now();
  let cleared = 0;
  for (const [k, v] of disabledUserCache) if (!v || v.expires <= now) { disabledUserCache.delete(k); cleared++; }
  while (disabledUserCache.size > 5000) { disabledUserCache.delete(disabledUserCache.keys().next().value); cleared++; }
  for (const [k, v] of urlPreviewCache) if (!v || v.expires <= now) { urlPreviewCache.delete(k); cleared++; }
  while (urlPreviewCache.size > 500) { urlPreviewCache.delete(urlPreviewCache.keys().next().value); cleared++; }
  while (postLinkPreviewStore.size > 1000) { postLinkPreviewStore.delete(postLinkPreviewStore.keys().next().value); cleared++; }
  for (const [k, v] of cach) if (!v || now - v.ts > CACHE_TTL_MS) { cach.delete(k); cleared++; }
  while (cach.size > 1000) { cach.delete(cach.keys().next().value); cleared++; }
  while (resetCodes.length > 1000) { resetCodes.shift(); cleared++; }
  return { cleared };
});
runtime.registerCleanup('search-index', (mode) => {
  if (mode === 'hard') {
    userSearchEngine.clear();
    postSearchEngine.clear();
  }
  return { users: userSearchEngine.size, posts: postSearchEngine.size };
});
if (textDb) {
  runtime.registerCleanup('textdb-lru', () => {
    try { textDb.clearCache(); } catch (_) {}
    return 'cleared';
  });
}
runtime.startMemoryGuard();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

module.exports = { gatherWeeklyActivity, generateRecapAI, sendWeeklyRecapEmail, getWeekKey, recapWeekSent, processAllWeeklyRecaps, transporter };

