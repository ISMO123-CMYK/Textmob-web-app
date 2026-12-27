const zlib = require('zlib');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const { pipeline } = require('stream/promises');

function tsSlug() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function countRows(engine, table) {
  try {
    return Number(engine.rawGet('SELECT COUNT(*) AS c FROM "' + table + '"', []).c);
  } catch {
    return 0;
  }
}

class Replicator {
  constructor(engines, storage, opts) {
    this.engines = engines;
    this.storage = storage;
    this.intervalMs = (opts && opts.intervalMs) || 30 * 60 * 1000;
    this.keep = (opts && opts.keep) || 10;
    this.tmpDir = (opts && opts.tmpDir) || path.join(require('os').tmpdir(), 'textdb-snapshots');
    try { fs.mkdirSync(this.tmpDir, { recursive: true }); } catch {}
    this.timer = null;
    this.taking = false;
    this.lastSnapshot = {};
  }

  start() {
    if (this.timer) return;
    fs.mkdirSync(this.tmpDir, { recursive: true });
    this.timer = setInterval(() => this.snapshotAll().catch(e => console.error('[textdb:replicator] snapshot error:', e.message)), this.intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async snapshotAll() {
    if (this.taking) return;
    this.taking = true;
    try {
      for (const { engine, ns } of this.engines) {
        await this.snapshotOne(engine, ns);
      }
    } finally {
      this.taking = false;
    }
  }

  async snapshotOne(engine, ns) {
    // Skip if nothing changed since the last snapshot — saves a full gz upload
    // (Render counts outbound traffic: an 11MB snapshot every 5 min = ~3GB/day).
    const prev = this.lastSnapshot[ns];
    const prevTs = prev ? Date.parse(prev.ts) || 0 : 0;
    if (prevTs && (!engine.lastWriteAt || engine.lastWriteAt <= prevTs)) {
      return;
    }
    // Regression guard: never let a smaller/older database become the manifest.
    // A stale instance sharing this bucket used to overwrite manifest-main.json
    // with fewer users, and the next cloud cold boot restored the stale data.
    const usersNow = countRows(engine, 'users');
    if (prev && prev.users && usersNow && usersNow < prev.users * 0.9) {
      console.error(
        '[textdb:replicator] REFUSED snapshot for ' + ns + ': local users=' + usersNow +
        ' < manifest users=' + prev.users + ' (would roll the cloud back). ' +
        'This instance is probably NOT the primary writer — see TEXTDB_CLOUD_WRITER.'
      );
      return;
    }
    const ts = new Date().toISOString();
    const tmpFile = path.join(this.tmpDir, ns + '-' + tsSlug() + '.db');
    try {
      const method = typeof engine.snapshotTo === 'function'
        ? engine.snapshotTo(tmpFile)
        : (engine.vacuumInto(tmpFile), 'vacuum');
      const gz = tmpFile + '.gz';
      const gzipLevel = Math.max(1, Math.min(9, Number(process.env.TEXTDB_GZIP_LEVEL || 4)));
      await pipeline(fs.createReadStream(tmpFile), zlib.createGzip({ level: gzipLevel }), fs.createWriteStream(gz));
      const buf = await fsp.readFile(gz);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const name = 'snapshots/' + ns + '/snap-' + tsSlug() + '.db.gz';
      await this.storage.put(name, buf);
      const manifest = { ns, latest: name, sha256, ts, size: buf.length, users: usersNow || undefined };
      await this.storage.put('manifest-' + ns + '.json', JSON.stringify(manifest));
      this.lastSnapshot[ns] = manifest;
      try { engine.checkpoint(); } catch (_) {}
      await this._prune(ns);
      console.log('[textdb:replicator] snapshot ' + ns + ' (' + method + ', ' + (buf.length / 1024 / 1024).toFixed(1) + 'MB gz) -> ' + name);
    } catch (e) {
      console.error('[textdb:replicator] snapshot failed for ' + ns + ':', e.message);
    } finally {
      await fsp.rm(tmpFile, { force: true }).catch(() => {});
      await fsp.rm(tmpFile + '.gz', { force: true }).catch(() => {});
    }
  }

  async _prune(ns) {
    try {
      const files = await this.storage.list('snapshots/' + ns + '/');
      files.sort((a, b) => b.name.localeCompare(a.name));
      for (const f of files.slice(this.keep)) {
        await this.storage.delete(f.name);
      }
    } catch (e) {
      console.error('[textdb:replicator] prune error:', e.message);
    }
  }
}

async function downloadGunzip(storage, key, destPath, expectedSha) {
  const { Transform } = require('stream');
  const tmpFile = destPath + '.downloading-' + process.pid + '-' + Date.now();
  try {
    if (typeof storage.getStream === 'function') {
      const src = await storage.getStream(key);
      if (!src) throw new Error('snapshot not found in storage: ' + key);
      const hash = crypto.createHash('sha256');
      const hasher = new Transform({
        transform(chunk, enc, cb) { hash.update(chunk); cb(null, chunk); },
      });
      await pipeline(src, hasher, zlib.createGunzip(), fs.createWriteStream(tmpFile));
      const sha256 = hash.digest('hex');
      if (expectedSha && sha256 !== expectedSha) throw new Error('snapshot sha256 mismatch for ' + key);
      await fsp.rename(tmpFile, destPath);
      const st = await fsp.stat(destPath);
      return { sha256, size: st.size };
    }
    const buf = await storage.get(key);
    if (!buf) throw new Error('snapshot not found in storage: ' + key);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    if (expectedSha && sha256 !== expectedSha) throw new Error('snapshot sha256 mismatch for ' + key);
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tmpFile);
      out.once('error', reject);
      out.once('finish', resolve);
      zlib.gunzip(buf, (err, unzipped) => {
        if (err) return reject(err);
        out.end(unzipped);
      });
    });
    await fsp.rename(tmpFile, destPath);
    const st = await fsp.stat(destPath);
    return { sha256, size: st.size };
  } catch (e) {
    await fsp.rm(tmpFile, { force: true }).catch(() => {});
    throw e;
  }
}

async function replayObjectsAfter(storage, engine, ns, sinceTs) {
  const files = await storage.list('data/' + ns + '/');
  const since = typeof sinceTs === 'number' ? sinceTs : Date.parse(sinceTs || '') || 0;
  const newer = files
    .filter((f) => {
      const tsNum = Number(f.uploadTimestamp) || 0;
      return !(tsNum && tsNum <= since);
    })
    .sort((a, b) => (Number(a.uploadTimestamp) || 0) - (Number(b.uploadTimestamp) || 0) || String(a.name).localeCompare(String(b.name)));
  let replayed = 0;
  if (!newer.length) return 0;

  const concurrency = Math.max(1, Math.min(16, Number(process.env.TEXTDB_REPLAY_CONCURRENCY || 6)));
  const batchSize = Math.max(concurrency, Number(process.env.TEXTDB_REPLAY_BATCH || 50));
  for (let start = 0; start < newer.length; start += batchSize) {
    const batch = newer.slice(start, start + batchSize);
    const fetched = new Array(batch.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, batch.length) }, async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= batch.length) return;
        const f = batch[idx];
        try {
          const buf = await storage.get(f.name);
          if (!buf) continue;
          fetched[idx] = JSON.parse(buf.toString('utf8'));
        } catch (e) {
          console.error('[textdb:restore] fetch error on', f.name, e.message);
        }
      }
    });
    await Promise.all(workers);
    engine.transaction(() => {
      for (const obj of fetched) {
        if (!obj || !obj.table) continue;
        try {
          if (obj.op === 'delete') {
            engine.ensureTable(obj.table);
            engine.rawRun('DELETE FROM "' + String(obj.table).replace(/"/g, '""') + '" WHERE id = ?', [String(obj.key)]);
          } else if (obj.op === 'upsert' && obj.row) {
            // obj.row values are already in storage format (encodeRow output stored in
            // the outbox payload) — write them raw, never re-encode (double-encode bug).
            engine.upsertStoredRows(obj.table, [obj.row], 'id');
          }
          replayed++;
        } catch (e) {
          console.error('[textdb:restore] replay error on', obj.table, obj.key, e.message);
        }
      }
    });
    if (newer.length > 500 && (start + batchSize) % 500 < batchSize) {
      console.log('[textdb:restore] replayed ' + Math.min(start + batchSize, newer.length) + '/' + newer.length + ' row events');
    }
  }
  return replayed;
}

module.exports = { Replicator, downloadGunzip, replayObjectsAfter };
