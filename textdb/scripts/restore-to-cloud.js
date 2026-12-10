// restore-to-cloud.js — rebuild the production snapshot from the last good B2
// snapshot plus every row that exists ONLY as a row-level event, then (with
// --apply) upload it and point manifest-main.json at it.
//
// Why not just replay events on boot? ensureRestored() replays every object
// newer than the snapshot, so stale local writes would overwrite good cloud
// rows. This only ADDS ids the snapshot is missing and never applies delete
// events, so nothing good is clobbered.
//
// Usage:
//   node textdb/scripts/restore-to-cloud.js                    # dry run
//   node textdb/scripts/restore-to-cloud.js --apply            # upload + flip manifest
//   node textdb/scripts/restore-to-cloud.js --from <snap.gz>   # pick another local baseline
require('dotenv').config();
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const { createStorage } = require('../b2');
const { Engine } = require('../engine');

const APPLY = process.argv.includes('--apply');
const fromIdx = process.argv.indexOf('--from');
const RECOVERY_DIR = path.join(process.env.TEXTDB_DIR || 'server/data/textdb', 'recovery');
const slug = () => new Date().toISOString().replace(/[:.]/g, '-');

function pickBaseline() {
  if (fromIdx > -1 && process.argv[fromIdx + 1]) return process.argv[fromIdx + 1];
  const files = fs.readdirSync(RECOVERY_DIR).filter(f => f.endsWith('.db.gz')).sort();
  if (!files.length) throw new Error('no baseline snapshot in ' + RECOVERY_DIR + ' (use --from <file>)');
  return path.join(RECOVERY_DIR, files[files.length - 1]);
}

const counts = (engine) => {
  const out = {};
  for (const t of engine.rawAll("SELECT name FROM __tables ORDER BY name", []).map(r => r.name)) {
    try { out[t] = Number(engine.rawGet('SELECT COUNT(*) c FROM "' + t.replace(/"/g, '""') + '"', []).c); } catch {}
  }
  return out;
};

async function main() {
  const baseline = pickBaseline();
  console.log('baseline       : ' + baseline);
  const storage = createStorage(process.env);
  console.log('storage        : ' + storage.kind + (storage.bucket ? ' bucket=' + storage.bucket : ''));
  if (storage.kind !== 'b2') throw new Error('refusing to build a cloud restore without B2 credentials');
  if (APPLY && storage.writeGuarded) {
    throw new Error(
      'this machine is not allowed to write to bucket ' + storage.bucket + '.\n' +
      'Re-run the write step as the primary writer:\n' +
      '  TEXTDB_CLOUD_WRITER=true node textdb/scripts/restore-to-cloud.js --apply'
    );
  }

  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'textdb-restore-'));
  const dbFile = path.join(work, 'merged.db');
  await fsp.writeFile(dbFile, zlib.gunzipSync(await fsp.readFile(baseline)));

  const engine = new Engine(dbFile);
  const before = counts(engine);
  console.log('\nbaseline contents:');
  for (const [t, c] of Object.entries(before)) console.log('  ' + t.padEnd(22) + c);

  // group row events by table
  const all = await storage.list('data/main/');
  const byTable = {};
  for (const f of all) {
    const t = f.name.split('/')[2];
    if (!t) continue;
    (byTable[t] = byTable[t] || []).push(f);
  }

  console.log('\nmerging rows that exist only as events:');
  let addedTotal = 0;
  const added = {};
  const skippedDeletes = {};
  for (const [table, files] of Object.entries(byTable)) {
    if (!engine.rawGet("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [table])) {
      console.log('  ' + table + ': no such table in baseline — skipped (' + files.length + ' events)');
      continue;
    }
    engine.ensureTable(table);
    const have = new Set(engine.rawAll('SELECT id FROM "' + table.replace(/"/g, '""') + '"', []).map(r => String(r.id)));
    const toAdd = [];
    let dels = 0;
    for (const f of files) {
      const id = path.basename(f.name).replace(/\.json$/, '');
      if (have.has(id)) continue;
      const buf = await storage.get(f.name);
      if (!buf) continue;
      let obj;
      try { obj = JSON.parse(buf.toString('utf8')); } catch { continue; }
      if (!obj || !obj.table) continue;
      if (obj.op === 'delete') { dels++; continue; } // never resurrect a deleted row
      if (obj.op === 'upsert' && obj.row) toAdd.push(obj.row);
    }
    if (toAdd.length) {
      engine.upsertStoredRows(table, toAdd, 'id');
      addedTotal += toAdd.length;
      added[table] = toAdd.length;
    }
    if (dels) skippedDeletes[table] = dels;
    console.log('  ' + table.padEnd(22) + 'events=' + String(files.length).padStart(5) +
      '  added=' + String(toAdd.length).padStart(4) + (dels ? '  (skipped ' + dels + ' delete events)' : ''));
  }

  const after = counts(engine);
  console.log('\nmerged contents:');
  for (const [t, c] of Object.entries(after)) {
    const d = c - (before[t] || 0);
    console.log('  ' + t.padEnd(22) + String(c).padStart(6) + (d > 0 ? '  (+' + d + ')' : ''));
  }

  const usersBefore = before.users || 0, usersAfter = after.users || 0;
  if (usersBefore && usersAfter < usersBefore) throw new Error('user count went DOWN — aborting');

  // Never publish something smaller than what the bucket already points at.
  const curBuf = await storage.get('manifest-main.json');
  if (curBuf) {
    try {
      const cur = JSON.parse(curBuf.toString('utf8'));
      console.log('\ncurrent manifest: ' + cur.latest + '  ts=' + cur.ts + '  users=' + (cur.users || 'unknown'));
      if (cur.users && usersAfter < cur.users) {
        throw new Error('merged users (' + usersAfter + ') is less than the live manifest (' + cur.users + ') — aborting');
      }
    } catch (e) {
      if (/aborting/.test(e.message)) throw e;
    }
  }

  // compact single file, then gzip it like the replicator does
  const merged = path.join(work, 'merged-vacuum.db');
  engine.vacuumInto(merged);
  engine.close();
  const gz = merged + '.gz';
  await new Promise((res, rej) => {
    const a = fs.createReadStream(merged), b = zlib.createGzip({ level: 6 }), c = fs.createWriteStream(gz);
    a.on('error', rej); b.on('error', rej); c.on('error', rej); c.on('finish', res);
    a.pipe(b).pipe(c);
  });
  const buf = await fsp.readFile(gz);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const ts = new Date().toISOString();
  const key = 'snapshots/main/snap-' + slug() + '.db.gz';

  console.log('\nresult: users ' + usersBefore + ' -> ' + usersAfter + '  (added ' + addedTotal + ' rows total)');
  console.log('upload : ' + key);
  console.log('size   : ' + (buf.length / 1024 / 1024).toFixed(1) + 'MB gz');
  console.log('sha256 : ' + sha256);

  if (!APPLY) {
    console.log('\nDRY RUN — nothing uploaded. Re-run with --apply to publish it to B2.');
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    return;
  }

  await storage.put(key, buf);
  // `users` seeds the replicator's rollback guard on the next boot (index.js
  // copies this manifest into lastSnapshot), so a smaller DB can't take over.
  const manifest = { ns: 'main', latest: key, sha256, ts, size: buf.length, users: usersAfter };
  await storage.put('manifest-main.json', JSON.stringify(manifest));
  const back = await storage.get('manifest-main.json');
  console.log('\nmanifest now: ' + back.toString('utf8'));
  console.log('\nDONE. Restart the Render service — on boot it restores manifest.latest');
  console.log('(no event replay needed; everything newer is already merged in).');
  await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
