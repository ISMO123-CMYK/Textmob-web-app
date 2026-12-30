const fs = require('fs');
const path = require('path');
const { Engine, ident } = require('./engine');
const LruCache = require('./lru');
const { TextDbClient } = require('./shim');
const { OutboxWorker } = require('./outbox');
const { Replicator, downloadGunzip, replayObjectsAfter } = require('./replicator');
const { createStorage } = require('./b2');

async function ensureRestored(storage, ns, dbPath, opts) {
  opts = opts || {};
  if (!opts.force && fs.existsSync(dbPath)) return false;
  const startedAt = Date.now();
  const mbuf = await storage.get('manifest-' + ns + '.json');
  if (!mbuf) return false;
  let manifest;
  try { manifest = JSON.parse(mbuf.toString('utf8')); } catch { return false; }
  if (!manifest || !manifest.latest) return false;
  const tmp = dbPath + '.restoring';
  try {
    await downloadGunzip(storage, manifest.latest, tmp, manifest.sha256);
    if (opts.force) {
      // Force-restore (manual recovery): discard local -wal/-shm sidecars so
      // SQLite cannot mix the old WAL with the freshly restored snapshot.
      for (const suffix of ['', '-wal', '-shm']) {
        try { fs.rmSync(dbPath + suffix, { force: true }); } catch {}
      }
    }
    fs.renameSync(tmp, dbPath);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
  const engine = new Engine(dbPath);
  let replayed = 0;
  try {
    replayed = await replayObjectsAfter(storage, engine, ns, manifest.ts);
  } finally {
    engine.close();
  }
  console.log(
    '[textdb] restored ' + ns + ' from ' + manifest.latest + ' (' + manifest.ts + '), replayed ' +
    replayed + ' newer objects in ' + ((Date.now() - startedAt) / 1000).toFixed(1) + 's'
  );
  return manifest;
}

// One-shot repair of double-encoded json columns (values stored as '"[\"a\"]"'
// instead of '["a"]'). Reads self-heal via decodeValue; this persists the fix.
// Guarded by a __meta marker so it does not rescan every table on every boot.
function repairDoubleEncoded(engine) {
  const marker = 'repair_double_encoded_v1';
  if (engine.getMeta(marker)) return 0;
  const startedAt = Date.now();
  let fixed = 0;
  const tables = engine.rawAll("SELECT name, schema_json FROM __tables WHERE name NOT LIKE '\\_\\_%' ESCAPE '\\'", []);
  for (const t of tables) {
    let cols;
    try { cols = JSON.parse(t.schema_json).cols; } catch { continue; }
    for (const [col, kind] of Object.entries(cols || {})) {
      if (kind !== 'json') continue;
      let rows;
      try {
        rows = engine.rawAll(
          'SELECT id, ' + ident(col) + ' AS v FROM ' + ident(t.name) +
          " WHERE typeof(" + ident(col) + ")='text' AND " + ident(col) + " LIKE '\"%'",
          []
        );
      } catch { continue; }
      if (!rows.length) continue;
      const updates = [];
      for (const r of rows) {
        if (typeof r.v !== 'string') continue;
        let parsed;
        try { parsed = JSON.parse(r.v); } catch { continue; }
        if (typeof parsed !== 'string') continue;
        let reparsed;
        try { reparsed = JSON.parse(parsed); } catch { continue; }
        if (typeof reparsed !== 'object' || reparsed === null) continue;
        updates.push([JSON.stringify(reparsed), r.id]);
      }
      if (updates.length) {
        engine.transaction(() => {
          for (const params of updates) {
            engine.rawRun('UPDATE ' + ident(t.name) + ' SET ' + ident(col) + ' = ? WHERE id = ?', params);
          }
        });
        fixed += updates.length;
      }
    }
  }
  engine.setMeta(marker, new Date().toISOString());
  console.log('[textdb] repair pass complete: fixed ' + fixed + ' values in ' + ((Date.now() - startedAt) / 1000).toFixed(1) + 's');
  return fixed;
}

function openTextDbSync(opts) {
  opts = opts || {};
  const env = opts.env || process.env;
  const dir = opts.dir || env.TEXTDB_DIR || path.join(process.cwd(), 'server', 'data', 'textdb');
  fs.mkdirSync(dir, { recursive: true });
  const storage = opts.storage || createStorage(env);
  const queryTtl = Number(env.TEXTDB_QUERY_TTL_MS || 30000);
  const lru = new LruCache({
    maxBytes: Number(env.TEXTDB_LRU_MAX_MB || 16) * 1024 * 1024,
    defaultTtl: Number(env.TEXTDB_TTL_MS || 24 * 60 * 60 * 1000),
  });

  // Single database: both legacy clients (supabase = old project 1, supabase2 = old
  // project 2) share ONE engine. Old project table sets never overlapped, so no merge
  // conflicts. Louda stays on its own real Supabase project (see server.js).
  const namespaces = ['main'];
  const engines = [];
  const skipRestore = !!opts.fresh; // migration builds from Supabase, not from B2
  const forceRestore = !!opts.forceRestore || env.TEXTDB_FORCE_RESTORE === '1';
  const boot = { startedAt: new Date().toISOString(), readyAt: null, restored: false, replayMs: null, error: null };
  const ready = (async () => {
    const bootStart = Date.now();
    for (const ns of namespaces) {
      const dbPath = path.join(dir, ns + '.db');
      let restored = false;
      let restoredManifest = null;
      if (!skipRestore) {
        const r = await ensureRestored(storage, ns, dbPath, { force: forceRestore });
        if (r) { restored = true; restoredManifest = r; }
      }
      const engine = new Engine(dbPath);
      if (env.TEXTDB_SKIP_REPAIR !== '1') {
        try { repairDoubleEncoded(engine); } catch (e) { console.error('[textdb] repair error:', e.message); }
      }
      if (!engine.tableExists('login_sessions')) engine.createTable('login_sessions',{account:'text',expires:'text'});
      if (!engine.tableExists('app_opens')) engine.createTable('app_opens',{username:'text',opened:'text',source:'text'});
      // Hot-path secondary indexes. Without these every feed read
      // (Posts ORDER BY created_at DESC LIMIT n) and every username lookup
      // (users WHERE username = ?) is a full table scan + sort. Idempotent:
      // CREATE INDEX IF NOT EXISTS is a metadata check once the snapshot has them.
      try {
        engine.ensureIndexes([
          {table:'login_sessions',cols:['account'],name:'idx_session_account'},
          {table:'login_sessions',cols:['expires'],name:'idx_session_expiry'},
          {table:'app_opens',cols:['opened','id'],name:'idx_opens_time'},
          { table: 'Posts', cols: ['created_at'], name: 'idx_posts_created_at' },
          { table: 'Posts', cols: ['username', 'created_at'], name: 'idx_posts_username_created_at' },
          { table: 'Posts', cols: ['type', 'created_at'], name: 'idx_posts_type_created_at' },
          { table: 'Posts', cols: ['type', 'username', 'created_at'], name: 'idx_posts_type_username_created_at' },
          { table: 'Posts', cols: ['scheduled_for'], name: 'idx_posts_scheduled_for' },
          { table: 'users', cols: ['username'], name: 'idx_users_username' },
          { table: 'users', cols: ['email'], name: 'idx_users_email' },
          { table: 'users', cols: ['phone'], name: 'idx_users_phone' },
          { table: 'Messages', cols: ['sender', 'receiver', 'timestamp'], name: 'idx_messages_pair_ts' },
          { table: 'Messages', cols: ['sender'], name: 'idx_messages_sender' },
          { table: 'Messages', cols: ['receiver'], name: 'idx_messages_receiver' },
          { table: 'Messages', cols: ['timestamp'], name: 'idx_messages_timestamp' },
          { table: 'live_room_messages', cols: ['room_id', 'created_at'], name: 'idx_live_room_messages_room_created' },
          { table: 'live_rooms', cols: ['status', 'created_at'], name: 'idx_live_rooms_status_created' },
          { table: 'verification_requests', cols: ['status', 'verified_until'], name: 'idx_verif_status_until' },
          { table: 'redemption_queue', cols: ['status', 'created_at'], name: 'idx_redemption_status_created' },
          { table: 'negative_signals', cols: ['username'], name: 'idx_negative_signals_username' },
          { table: 'mobcoin_reward_events', cols: ['post_id'], name: 'idx_reward_post' },
        ]);
      } catch (e) { console.error('[textdb] ensureIndexes error:', e.message); }
      engines.push({ engine, ns, dbPath, restored });
      // Seed the snapshot clock from the stored manifest so a clean boot
      // (no local writes yet) skips its first snapshot upload.
      if (!skipRestore) {
        try {
          let m = restoredManifest;
          if (!m) {
            const mbuf = await storage.get('manifest-' + ns + '.json');
            if (mbuf) m = JSON.parse(mbuf.toString('utf8'));
          }
          if (m && m.latest && m.ts) replicator.lastSnapshot[ns] = m;
        } catch {}
      }
    }
    boot.readyAt = new Date().toISOString();
    boot.restored = engines.some(e => e.restored);
    boot.bootMs = Date.now() - bootStart;
    console.log('[textdb] ready in ' + boot.bootMs + 'ms' + (boot.restored ? ' (restored from B2 snapshot)' : ' (local database)'));
  })();

  const dbxFor = (ns) => ({
    get engine() {
      const e = engines.find(x => x.ns === ns);
      if (!e) throw new Error('textdb engine not ready for ' + ns);
      return e.engine;
    },
    ns,
    lru,
    queryTtl,
    ready,
  });

  const outbox = new OutboxWorker(engines, storage, {
    intervalMs: Number(env.TEXTDB_OUTBOX_INTERVAL_MS || 500),
    batchSize: Number(env.TEXTDB_OUTBOX_BATCH || 50),
  });
  const replicator = new Replicator(engines, storage, {
    intervalMs: Number(env.TEXTDB_SNAPSHOT_INTERVAL_MS || 30 * 60 * 1000),
    keep: Number(env.TEXTDB_SNAPSHOT_KEEP || 10),
    tmpDir: path.join(dir, 'tmp'),
  });

  let shutdownAttached = false;
  let started = false;
  const api = {
    supabase: new TextDbClient(dbxFor('main')),
    supabase2: null, // set below — same engine as supabase (single database)
    ready,
    engines,
    lru,
    outbox,
    replicator,
    storage,
    dir,
    boot,
    isReady: false,
    start() {
      if (started) return;
      started = true;
      ready.then(() => {
        api.isReady = true;
        outbox.start();
        replicator.start();
      }).catch(e => {
        boot.error = String(e && e.message || e);
        console.error('[textdb] start error:', boot.error);
      });
      // Mark rejected boot promises handled for callers that never await ready.
      ready.catch(() => {});
      if (!shutdownAttached) {
        shutdownAttached = true;
        const handler = async () => {
          console.log('[textdb] shutdown: flushing outbox + final snapshot...');
          // Render sends SIGTERM with a 30s grace period. Never hang forever.
          const shutdownBudget = Number(env.TEXTDB_SHUTDOWN_TIMEOUT_MS || 20000);
          const snapshotBudget = Number(env.TEXTDB_SHUTDOWN_SNAPSHOT_TIMEOUT_MS || 8000);
          const killer = setTimeout(() => {
            console.error('[textdb] shutdown timed out — exiting');
            process.exit(0);
          }, shutdownBudget);
          if (killer.unref) killer.unref();
          try {
            outbox.stop();
            await ready;
            replicator.stop();
            // Always drain row events first (fast, durable). The final full
            // snapshot is best-effort with its own short budget so a slow
            // deploy shutdown can never hang the Render grace period.
            await Promise.race([
              outbox.flush(),
              new Promise(r => setTimeout(r, Math.max(2000, shutdownBudget - 6000))),
            ]);
            if (env.TEXTDB_SNAPSHOT_ON_SHUTDOWN !== '0') {
              await Promise.race([
                replicator.snapshotAll(),
                new Promise(r => setTimeout(r, snapshotBudget)),
              ]);
            }
            for (const e of engines) e.engine.close();
          } catch (e) {
            console.error('[textdb] shutdown error:', e.message);
          }
          clearTimeout(killer);
          process.exit(0);
        };
        process.once('SIGTERM', handler);
        process.once('SIGINT', handler);
      }
    },
    async stop() {
      outbox.stop();
      await ready;
      await outbox.flush();
      replicator.stop();
      await replicator.snapshotAll();
      for (const e of engines) e.engine.close();
    },
    clearCache() {
      lru.clear();
    },
    optimize() {
      const out = {};
      for (const { engine, ns, dbPath } of engines) {
        if (engine) {
          engine.optimize();
          out[ns] = engine.dbPath === dbPath ? 'optimized' : 'optimized';
        }
      }
      return out;
    },
    compact() {
      const out = {};
      for (const { engine, ns } of engines) {
        engine.compact();
        out[ns] = 'vacuumed';
      }
      return out;
    },
    stats() {
      const perNs = {};
      for (const { engine, ns } of engines) {
        const tables = engine.rawAll('SELECT name FROM __tables ORDER BY name', []);
        const counts = {};
        for (const t of tables) {
          try { counts[t.name] = Number(engine.rawGet('SELECT COUNT(*) AS c FROM "' + t.name.replace(/"/g, '""') + '"', []).c); } catch {}
        }
        perNs[ns] = counts;
      }
      return {
        storage: storage.kind,
        lru: lru.stats(),
        outbox: outbox.stats(),
        lastSnapshot: replicator.lastSnapshot,
        boot,
        tables: perNs,
      };
    },
  };
  api.isReady = false;
  ready.then(() => { api.isReady = true; }, () => {});
  api.supabase2 = api.supabase;
  return api;
}

async function initTextDb(opts) {
  const api = openTextDbSync(opts);
  await api.ready;
  return api;
}

module.exports = { initTextDb, openTextDbSync, Engine, TextDbClient, LruCache, createStorage, OutboxWorker, Replicator };
