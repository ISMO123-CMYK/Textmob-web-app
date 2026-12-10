// check-backups.js — read-only disaster check.
// Lists every snapshot in B2 with its user count + newest signup, lists every
// version of manifest-main.json (B2 keeps version history), and reports how
// many user row events exist. Nothing is written to storage or the local DB.
//
// Usage: node textdb/scripts/check-backups.js [--no-count]
require('dotenv').config();
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { createStorage } = require('../b2');
const { Engine } = require('../engine');

const fmt = (b) => (b / 1024 / 1024).toFixed(1) + 'MB';
const dt = (ms) => (ms ? new Date(Number(ms)).toISOString() : '?');
const tableExists = (engine, name) => !!engine.rawGet(
  "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [name]);

function statsFor(engine, label) {
  const out = { label };
  try {
    if (tableExists(engine, 'users')) {
      out.users = Number(engine.rawGet('SELECT COUNT(*) c FROM users', []).c);
      try {
        out.newestSignup = engine.rawGet('SELECT MAX(created_at) m FROM users', []).m;
      } catch {}
    }
    if (tableExists(engine, 'Posts')) {
      out.posts = Number(engine.rawGet('SELECT COUNT(*) c FROM Posts', []).c);
    }
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

async function main() {
  const storage = createStorage(process.env);
  console.log('storage: ' + storage.kind + (storage.bucket ? ' bucket=' + storage.bucket : ''));
  if (storage.kind !== 'b2') {
    console.log('!! not using B2 — TEXTDB_B2_KEY_ID/APP_KEY missing, results describe local emulation only');
  }

  // --- manifest (current pointer) ---------------------------------------
  const mBuf = await storage.get('manifest-main.json');
  if (mBuf) {
    const m = JSON.parse(mBuf.toString('utf8'));
    console.log('\nCURRENT manifest-main.json');
    console.log('  ts      : ' + m.ts);
    console.log('  latest  : ' + m.latest);
    console.log('  size    : ' + fmt(m.size || 0));
    console.log('  sha256  : ' + String(m.sha256).slice(0, 16) + '…');
  } else {
    console.log('\n!! no manifest-main.json found');
  }

  // --- manifest version history (every overwrite is preserved by B2) -----
  try {
    await storage._authorize();
    const u = new URL(storage.apiBase + '/b2api/v2/b2_list_file_versions');
    u.searchParams.set('bucketId', storage.bucketId);
    u.searchParams.set('startFileName', 'manifest-main.json');
    u.searchParams.set('maxFileCount', '100');
    const r = await storage._req(u.toString(), {});
    const j = await r.json();
    const versions = (j.files || [])
      .filter(f => f.fileName === 'manifest-main.json' && f.contentLength > 100)
      .slice(0, 20);
    console.log('\nMANIFEST VERSIONS with real content (' + versions.length + ' shown)');
    for (const v of versions) {
      console.log('  written ' + dt(v.uploadTimestamp) + '  ' + fmt(v.contentLength));
    }
  } catch (e) {
    console.log('\n(could not list manifest versions: ' + e.message + ')');
  }

  // --- snapshots --------------------------------------------------------
  const snaps = (await storage.list('snapshots/main/')).sort((a, b) => a.name.localeCompare(b.name));
  console.log('\nSNAPSHOTS (' + snaps.length + ')');
  for (const s of snaps) {
    console.log('  ' + dt(s.uploadTimestamp) + '  ' + fmt(s.size) + '  ' + s.name);
  }

  // --- row-level events -------------------------------------------------
  const userEvents = await storage.list('data/main/users/');
  userEvents.sort((a, b) => (b.uploadTimestamp || 0) - (a.uploadTimestamp || 0));
  console.log('\nROW EVENTS data/main/users/: ' + userEvents.length);
  if (userEvents.length) {
    console.log('  newest upload: ' + dt(userEvents[0].uploadTimestamp) + ' (' + userEvents[0].name + ')');
    console.log('  oldest upload: ' + dt(userEvents[userEvents.length - 1].uploadTimestamp));
  }
  const postEvents = await storage.list('data/main/Posts/');
  console.log('ROW EVENTS data/main/Posts/: ' + postEvents.length);

  if (process.argv.includes('--no-count')) return;

  // --- per-snapshot user counts ----------------------------------------
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'textdb-check-'));
  console.log('\nSNAPSHOT CONTENTS');
  const summary = [];
  for (const s of snaps) {
    const buf = await storage.get(s.name);
    if (!buf) { console.log('  ' + s.name + ': download failed'); continue; }
    const dbFile = path.join(tmp, path.basename(s.name).replace('.gz', ''));
    await fsp.writeFile(dbFile, zlib.gunzipSync(buf));
    let engine;
    try {
      engine = new Engine(dbFile);
      const st = statsFor(engine, s.name);
      st.upload = dt(s.uploadTimestamp);
      summary.push(st);
      console.log('  ' + st.upload + '  ' + s.name +
        '  users=' + (st.users ?? '?') + '  posts=' + (st.posts ?? '?') +
        '  newest_signup=' + (st.newestSignup || '?'));
    } catch (e) {
      console.log('  ' + s.name + ': ' + e.message);
    } finally {
      try { engine && engine.close(); } catch {}
      await fsp.rm(dbFile, { force: true }).catch(() => {});
    }
  }

  // --- union of every user id ever written as a row event ---------------
  const ids = new Set();
  for (const f of userEvents) {
    if (f.name.includes('__deleted')) continue;
    ids.add(path.basename(f.name).replace(/\.json$/, ''));
  }
  console.log('\nDISTINCT USER IDs IN ROW EVENTS: ' + ids.size);

  const best = summary.slice().sort((a, b) => (b.users || 0) - (a.users || 0))[0];
  if (best) console.log('BEST SNAPSHOT BY USER COUNT: ' + best.label + ' users=' + best.users +
    ' newest_signup=' + (best.newestSignup || '?'));

  // --- what the row events would ADD on top of the best snapshot --------
  if (best && best.users) {
    const buf = await storage.get(best.label);
    const dbFile = path.join(tmp, 'best.db');
    if (buf) {
      await fsp.writeFile(dbFile, zlib.gunzipSync(buf));
      const engine = new Engine(dbFile);
      try {
        const have = new Set(engine.rawAll('SELECT id FROM users', []).map(r => String(r.id)));
        const extra = [];
        for (const f of userEvents) {
          const id = path.basename(f.name).replace(/\.json$/, '');
          if (have.has(id) || f.name.includes('__deleted')) continue;
          const ev = await storage.get(f.name);
          let created = null;
          try {
            const j = JSON.parse(ev.toString('utf8'));
            created = j && j.row ? (j.row.created_at || null) : null;
          } catch {}
          extra.push({ id, created, upload: dt(f.uploadTimestamp) });
        }
        console.log('\nRECOVERY POTENTIAL from ' + best.label);
        console.log('  users in snapshot        : ' + have.size);
        console.log('  extra users only in events: ' + extra.length);
        console.log('  recoverable total        : ' + (have.size + extra.length));
        for (const e of extra.slice(0, 10)) {
          console.log('    + ' + e.id + '  created=' + (e.created || '?') + '  event_uploaded=' + e.upload);
        }
      } finally {
        try { engine.close(); } catch {}
      }
    }
  }

  await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });
