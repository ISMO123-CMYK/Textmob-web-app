# TextDB — Supabase-compatible database layer (SQLite + Backblaze B2)

TextDB replaces both Supabase projects with a local SQLite query engine + Backblaze B2
for durability. `server.js` code didn't change — the shim implements the supabase-js
query builder surface the app already uses.

```
server.js ──> supabase / supabase2 (shim clients)
                 │
                 ▼
          textdb/shim.js        chainable query builder (from/select/eq/in/contains/order/…)
                 │                  • builds SQL, binds params (no injection)
                 │                  • embeds: users(...) with FK heuristics
                 │                  • thenable { data, error, count } — same as supabase-js
                 ▼
          textdb/engine.js      SQLite (node:sqlite, WAL) — prepared statements,
                 │                  schema inference, auto-ALTER columns, transactions
                 ▼
   ┌────────────┼────────────────────────┐
   ▼            ▼                        ▼
 textdb/     textdb/outbox.js       textdb/replicator.js
 lru.js      write-behind           periodic full snapshots
 16MB cap    row events → B2        VACUUM INTO → gzip → B2
 24h TTL     data/<ns>/<tbl>/<id>.json
```

## Files

| File | Job |
|---|---|
| `textdb/engine.js` | SQLite engine: WAL, prepared-stmt cache, schema inference (text/num/bool/json), auto-create columns, insert/upsert, transactions, fast snapshot (WAL checkpoint + copy) / VACUUM INTO, admin schema ops (listTables/tableInfo/addColumn/dropColumn/dropTable/enqueueOutbox) |
| `textdb/shim.js` | `TextDbClient` + `QueryBuilder` — drop-in for supabase-js. Filters: eq/neq/gt/gte/lt/lte/in/is/like/ilike/not/or/contains (PostgREST `@>` via json_each). Embeds via FK-name heuristics (`user_id`→users, `username`→users, `group_id`→groups…). Read cache in LRU (default 30s per query, 24h row TTL, byte-capped). Refuses unfiltered update/delete. |
| `textdb/lru.js` | Byte-capped LRU (default 96MB) with TTL + prefix invalidation |
| `textdb/outbox.js` | `OutboxWorker` — drains `__outbox` tables every 500ms → B2 `PutObject` as one JSON per row. 3 retries (4s/16s/64s backoff) → `__outbox_failed` dead-letter table. |
| `textdb/replicator.js` | `Replicator` — every 30 min (skipped when no writes): WAL checkpoint + fast file copy → gzip → `snapshots/<ns>/snap-<ts>.db.gz` + `manifest-<ns>.json` (sha256). Keeps last 10. |
| `textdb/b2.js` | B2 client (native API, zero deps): authorize, upload (sha1 header), paginated list, delete. Falls back to local-dir emulation when `TEXTDB_B2_*` unset. |
| `textdb/index.js` | `openTextDbSync()` — opens engines, restore-on-boot from B2 if local DB missing, starts outbox+replicator, SIGTERM flush+snapshot. Exposes `supabase` and `supabase2` (same single-DB client), `stats()`. |
| `textdb/admin.js` + `admin.html` | Dashboard at `/blackbaze-admin` (see below). |
| `textdb/scripts/migrate-all.js` | **Full migration** from both legacy Supabase projects into the single engine (3,585 rows). |
| `textdb/scripts/seed-ismailg.js` | Superseded by migrate-all.js (early single-user seed). |
| `textdb/scripts/cleanup-b2.js` | One-off B2 cleanup helper (paginated delete). |
| `textdb/scripts/test-textdb.js` | 39-check suite: CRUD, filters, embeds, outbox drain, snapshot, wipe+restore. |
| `textdb/scripts/test-contains.js` | 7-check suite for the `contains` operator. |
| `textdb/scripts/check-backups.js` | **Disaster check (read-only)**: lists every B2 snapshot with its user/post count + newest signup, the overwritten `manifest-main.json` versions, and how many user ids exist as row events. Reports the best snapshot to restore plus what an event replay would add on top of it. `node textdb/scripts/check-backups.js [--no-count]` |
| `textdb/scripts/restore-to-cloud.js` | **Cloud restore**: rebuilds a snapshot from a local baseline (default: newest file in `server/data/textdb/recovery/`) plus every row that exists *only* as a B2 row event (never applies delete events, never overwrites existing ids), then with `--apply` uploads it as `snapshots/main/snap-<ts>.db.gz` and flips `manifest-main.json`. Dry run by default. |
| `textdb/scripts/activity-report.js` | **Activity report**: signups + active users for a trailing window (default 7d), most active users ranked by post views vs snap views. `node textdb/scripts/activity-report.js [--days N] [--top N] [--json] [--from-b2]` — `--from-b2` pulls the newest snapshot from Backblaze and replays row events newer than it (use it when the local `main.db` is stale). |

## One database (merged from the two Supabase projects)

Both legacy clients point at the SAME engine — the old project split is gone:

| Client var | Now points to | Historically was |
|---|---|---|
| `supabase` | TextDB `main` engine | Supabase project 1 (users, Messages, verification_requests, redemption_queue, app_versions, negative_signals) |
| `supabase2` | TextDB `main` engine (same) | Supabase project 2 (Posts, groups, live_rooms, live_room_messages) |
| `loudaSupabase` | **Real Supabase** (`LOUDA_SUPABASE_URL/KEY`) — never TextDB | own project (groups, users for the Louda app) |

Table name sets never overlapped between the two projects, so the merge was conflict-free.
Migrated 2026-10-11: 338 users, 3,195 Posts, 5 verification_requests, 6 redemption_queue,
1 app_versions, 12 negative_signals, 4 live_rooms, 24 live_room_messages, empty Messages/groups.

Engine file: `server/data/textdb/main.db` (single SQLite). Namespace in B2 paths: `main`.

## How a read flows

1. `supabase.from('users').select('*').eq('username','x')` → shim builds
   `SELECT * FROM "users" WHERE "username" = ?` with bound params.
2. LRU checked (30s per-query TTL) → hit = return instantly.
3. Table missing or column missing → Postgres-like NULL semantics (`0=1` for comparisons), never throws.
4. Result `{ data, error, count }` — same shape as supabase-js. `.single()` throws PGRST116 when 0 rows, like Supabase.

## How a write syncs to B2

1. `insert/update/delete` runs inside a SQLite transaction on the engine.
2. Same transaction enqueues one `__outbox` row: `{op, ns, tbl, key, payload}`.
3. `OutboxWorker` (every 500ms) uploads each event as
   `data/<ns>/<table>/<row-id>.json` to B2, then deletes the `__outbox` row.
4. Failed 3× → moved to `__outbox_failed` (inspect via admin dashboard / raw SQL), never lost silently.
5. Every 30 min `Replicator` also uploads a full compressed snapshot per namespace + manifest (skipped if there were no writes since the last snapshot; uses WAL checkpoint + file copy rather than VACUUM so it does not block the event loop for tens of seconds).

So B2 holds two layers: **row-level events** (near-real-time) and **periodic full snapshots** (cheap restores).

## Restore on boot

- Local DB file missing (fresh Render deploy, wiped disk)? → download latest snapshot
  from B2 (manifest → gzip stream → sha256 verify → rename), then **replay** any
  `data/<ns>/…` objects newer than the snapshot timestamp.
- Local DB present? → open directly (fast path; B2 is just cold storage).

## Manual maintenance (dashboard + CLI + HTTP)

The memory guard runs automatically (soft/hard RSS thresholds), and every action is
also available on demand:

| Action | Dashboard button | CLI (`npm run ops -- …`) | HTTP (Bearer admin token) |
|---|---|---|---|
| Health / RSS / boot state | Overview | `status` / `health` | `GET /_healthz`, `GET /blackbaze-admin/api/ops/status` |
| Run GC + trim caches | Run GC + trim caches | `gc` | `POST /blackbaze-admin/api/ops/gc` |
| Clear TextDB LRU cache | Clear LRU cache | `clear-cache` | `POST /blackbaze-admin/api/ops/clear-cache` |
| SQLite `PRAGMA optimize` + checkpoint | Optimize DB | `optimize` | `POST /blackbaze-admin/api/ops/optimize` |
| `VACUUM` (blocking — use while idle) | Compact DB | `compact` | `POST /blackbaze-admin/api/ops/compact` |
| Flush pending row events to B2 | Flush outbox | `flush` | `POST /blackbaze-admin/api/flush` |
| Upload a full snapshot now | Snapshot now | `snapshot` | `POST /blackbaze-admin/api/snapshot` |
| List B2 objects | Objects page | `objects [prefix]` | `GET /blackbaze-admin/api/objects?prefix=` |
| Lightweight runtime counters | — | `db-stats` | `GET /_db-stats`, `GET /_memory` |

Remote CLI (no dependencies, logs in with the admin password, auto-refreshes the
12h token per command):

```sh
node textdb/scripts/ops.js --url https://asilfcismail.onrender.com --password "$TEXTDB_ADMIN_PASSWORD" status
node textdb/scripts/ops.js --url https://asilfcismail.onrender.com gc
node textdb/scripts/ops.js --url https://asilfcismail.onrender.com optimize
node textdb/scripts/ops.js --url https://asilfcismail.onrender.com flush
node textdb/scripts/ops.js --url https://asilfcismail.onrender.com snapshot
# env shortcuts: OPS_URL=... TEXTDB_ADMIN_PASSWORD=...
```

`/_healthz` stays cheap and answers even while a cold restore is still running
(`dbReady:false`); Render uses it for health checks. `/_db-stats` also returns early
while restoring unless you pass `?wait=1`.

## Admin dashboard — `/blackbaze-admin`

Password: `TEXTDB_ADMIN_PASSWORD` (default `1375`). Login issues an HMAC-SHA256
stateless token (12h expiry, timing-safe compare, 5 attempts/min rate limit).
All data routes require `Authorization: Bearer <token>`.

| Action | How |
|---|---|
| See tables + row counts | Overview page (main namespace — single database) |
| Create table | `+ New table` — name + columns as `name:type` (text/num/bool/json). `id` (uuid) and `created_at` added automatically. |
| Add/drop column | Table page — chips with ✕ to drop |
| Browse rows | Paginated grid, newest first |
| Insert / edit / delete row | Buttons per row — writes go through engine + outbox → synced to B2 like app writes |
| Snapshot now | Uploads full DB snapshots to B2 immediately |
| Flush outbox | Forces pending row events to B2 |
| Browse B2 objects | Lists everything in the bucket |

**Tables you create here are live immediately** — `server.js` reads through the same
engines, no restart needed. New tables live in the namespace you picked; the shim's
`from('your_table')` will find them (schema inference auto-extends on first write,
and admin-created tables have explicit schemas from day one).

### Creating tables from code

```js
// via shim (auto-creates table + columns from the first inserted row):
await supabase.from('my_table').insert({ title: 'hi', count: 3 });
// → table my_table(id TEXT PK, title TEXT, count NUMERIC, created_at, timestamp)
// future rows may add more columns automatically (auto-ALTER)

// via admin dashboard: Overview → + New table → explicit column types
```

One namespace only: everything goes into the `main` engine. New tables appear in the
admin dashboard automatically on first write or when created there.

## Environment

```
TEXTDB_ENABLED=true              # false → original Supabase clients (rollback)
TEXTDB_DIR=server/data/textdb    # local engine files
TEXTDB_B2_KEY_ID=…               # B2 application key (bucket-scoped)
TEXTDB_B2_APP_KEY=…              # B2 secret
TEXTDB_B2_BUCKET=TextDB          # bucket name (case-sensitive)
TEXTDB_QUERY_TTL_MS=30000        # per-query LRU TTL
TEXTDB_LRU_MAX_MB=16             # hot-cache byte cap (was 96; Render free tier)
TEXTDB_SQLITE_CACHE_KB=4096      # SQLite page cache per engine
TEXTDB_TTL_MS=86400000           # row TTL in LRU (24h)
TEXTDB_OUTBOX_INTERVAL_MS=500    # row-event drain interval
TEXTDB_SNAPSHOT_INTERVAL_MS=1800000 # full snapshot every 30 min (skipped if no writes)
TEXTDB_SNAPSHOT_KEEP=10          # snapshots kept per namespace
TEXTDB_GZIP_LEVEL=4              # snapshot gzip level (1-9; lower = less CPU)
TEXTDB_REPLAY_CONCURRENCY=6      # parallel B2 row-event fetches during restore
TEXTDB_REPLAY_BATCH=50           # row events applied per SQLite transaction
TEXTDB_FORCE_RESTORE=1           # one-shot: discard local DB and restore from B2
TEXTDB_SHUTDOWN_TIMEOUT_MS=20000 # bounded SIGTERM flush/snapshot before exit
TEXTDB_SHUTDOWN_SNAPSHOT_TIMEOUT_MS=8000 # best-effort final snapshot budget
TEXTDB_SNAPSHOT_ON_SHUTDOWN=0    # optional: skip final snapshot, row events are flushed
TEXTDB_ADMIN_PASSWORD=1375       # dashboard password
TEXTDB_CLOUD_WRITER=true         # only on the ONE instance that owns the bucket
```

### Render free-tier runtime limits (server.js)

```
# Start command: node --expose-gc --max-old-space-size=384 server.js
MEMORY_SOFT_LIMIT_MB=340         # memory guard trims caches when RSS crosses this
MEMORY_HARD_LIMIT_MB=430         # aggressive cleanup + GC
MEMORY_GUARD_INTERVAL_MS=30000
COMPRESSION_LEVEL=4              # gzip level for API responses
TEXTDB_LRU_MAX_MB=16
TEXTDB_SQLITE_CACHE_KB=4096
TEXTDB_SNAPSHOT_INTERVAL_MS=1800000
TEXTDB_ADMIN_PASSWORD=...        # change from default 1375 in production
```

## One writer per bucket

`manifest-main.json` is a single global pointer, so two instances sharing a bucket
fight over it: whichever snapshots last wins, and the next cold boot restores
the loser's data. That is exactly how a 413-user production DB was rolled back to
341 users on 2026-11-06 by a dev machine holding stale `TEXTDB_B2_*` credentials.

Two guards now prevent it:

1. **Write guard** (`textdb/b2.js`) — reads stay open everywhere, but `put`/`delete`
   throw unless the instance is the primary writer: `RENDER=true` (set by Render
   automatically) or `TEXTDB_CLOUD_WRITER=true`. A dev box with production
   credentials boots as `READ-ONLY — not the primary writer` and cannot upload.
2. **Rollback guard** (`textdb/replicator.js`) — the manifest now records `users`,
   and a snapshot that would drop the user count by >10% is refused instead of
   published (logged as `REFUSED snapshot ... would roll the cloud back`).

## B2 bucket layout (`TextDB`)

```
manifest-main.json                       latest snapshot pointer + sha256
snapshots/main/snap-<ts>.db.gz          full engine (all tables), gzipped
data/main/users/<uuid>.json             row events (outbox, incremental)
data/main/Posts/<uuid>.json
data/main/<table>/<row-id>.json
```

## Rollback

Set `TEXTDB_ENABLED=false` in `.env` → server.js uses the original Supabase clients
again. Both Supabase projects were never written to by TextDB (seed script is
read-only against Supabase), so they remain exactly as they were.

## MemoryDB

Archived at `archive/memorydb/MemoryDB.js` (disabled in server.js). It pre-loaded
all rows into RAM to hide Supabase latency — unnecessary with local SQLite and
dangerous at scale (unbounded RAM). All ~40 call sites were guarded; feed falls
back to indexed SQL. Restore = move file back + re-enable the two lines in server.js.
