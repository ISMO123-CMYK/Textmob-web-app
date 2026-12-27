#!/usr/bin/env node
// Manual maintenance CLI for Textmob.
//
// Works against the deployed Render service (or any local server) over HTTP
// using the same admin password as /blackbaze-admin. No dependencies.
//
//   node textdb/scripts/ops.js status
//   node textdb/scripts/ops.js health
//   node textdb/scripts/ops.js gc
//   node textdb/scripts/ops.js clear-cache
//   node textdb/scripts/ops.js optimize
//   node textdb/scripts/ops.js compact
//   node textdb/scripts/ops.js flush
//   node textdb/scripts/ops.js snapshot
//   node textdb/scripts/ops.js objects data/main/
//
// Config: OPS_URL / --url (default http://localhost:5000 or RENDER_EXTERNAL_URL)
//         TEXTDB_ADMIN_PASSWORD / --password / -p (default 1375)
'use strict';

const DEFAULT_URL = process.env.OPS_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5000';

function usage() {
  console.log(`Usage: node textdb/scripts/ops.js [--url URL] [--password PW] <command> [arg]

Commands:
  health                 GET  /_healthz (memory, uptime, ready)
  db-stats               GET  /_db-stats  (tables, outbox, lru, last snapshot)
  status                 GET  /blackbaze-admin/api/ops/status
  gc                     POST /blackbaze-admin/api/ops/gc          (GC + trim caches)
  clear-cache            POST /blackbaze-admin/api/ops/clear-cache (clear LRU + transient caches)
  optimize               POST /blackbaze-admin/api/ops/optimize    (PRAGMA optimize + WAL checkpoint)
  compact                POST /blackbaze-admin/api/ops/compact     (VACUUM — blocking, use while idle)
  flush                  POST /blackbaze-admin/api/flush           (drain outbox to B2 now)
  snapshot               POST /blackbaze-admin/api/snapshot        (upload B2 snapshot now)
  objects [prefix]       GET  /blackbaze-admin/api/objects?prefix=
`);
}

function parseArgs(argv) {
  const out = { url: DEFAULT_URL, password: process.env.TEXTDB_ADMIN_PASSWORD || '1375', cmd: null, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') out.url = argv[++i];
    else if (a === '--password' || a === '-p') out.password = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
    else if (!out.cmd) out.cmd = a;
    else out.rest.push(a);
  }
  out.url = String(out.url || DEFAULT_URL).replace(/\/+$/, '');
  return out;
}

async function request(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = data && data.error ? data.error : text;
    throw new Error(`HTTP ${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  return data;
}

async function login(baseUrl, password) {
  const data = await request(baseUrl + '/blackbaze-admin/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!data || !data.token) throw new Error('login response missing token');
  return data.token;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.cmd) { usage(); process.exit(args.cmd ? 0 : 1); }
  const base = args.url;
  const cmd = args.cmd;

  if (cmd === 'health' || cmd === 'db-stats') {
    const path = cmd === 'health' ? '/_healthz' : '/_db-stats';
    console.log(JSON.stringify(await request(base + path, { method: 'GET' }), null, 2));
    return;
  }

  const routes = {
    status: ['GET', '/blackbaze-admin/api/ops/status'],
    gc: ['POST', '/blackbaze-admin/api/ops/gc'],
    'clear-cache': ['POST', '/blackbaze-admin/api/ops/clear-cache'],
    optimize: ['POST', '/blackbaze-admin/api/ops/optimize'],
    compact: ['POST', '/blackbaze-admin/api/ops/compact'],
    flush: ['POST', '/blackbaze-admin/api/flush'],
    snapshot: ['POST', '/blackbaze-admin/api/snapshot'],
    objects: ['GET', '/blackbaze-admin/api/objects'],
  };
  if (!routes[cmd]) { console.error('Unknown command: ' + cmd + '\n'); usage(); process.exit(2); }

  const token = await login(base, args.password);
  const [method, route] = routes[cmd];
  let url = base + route;
  if (cmd === 'objects' && args.rest[0]) url += '?prefix=' + encodeURIComponent(args.rest[0]);
  const data = await request(url, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: method === 'POST' ? '{}' : undefined,
  });
  console.log(JSON.stringify(data, null, 2));
}

main().catch((err) => {
  console.error('ops error:', err && err.message ? err.message : err);
  process.exit(1);
});
