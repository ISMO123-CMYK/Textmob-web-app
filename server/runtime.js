// Lightweight runtime memory guard + maintenance hooks.
// Keeps a Render free-tier (512 MB) Node process from slowly growing until the
// platform OOM-kills/restarts it, and powers the manual admin/CLI maintenance
// actions. No dependencies.
'use strict';

const v8 = require('v8');

const MB = 1024 * 1024;
const numEnv = (key, fallback) => {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const SOFT_LIMIT_MB = numEnv('MEMORY_SOFT_LIMIT_MB', 340);
const HARD_LIMIT_MB = numEnv('MEMORY_HARD_LIMIT_MB', 430);
const GUARD_INTERVAL_MS = numEnv('MEMORY_GUARD_INTERVAL_MS', 30000);

const cleanups = new Map();
let guardTimer = null;
let lastPressureAt = 0;
let lastPressureLevel = null;
let pressureEvents = 0;

const toMb = (bytes) => Math.round((bytes / MB) * 10) / 10;

function registerCleanup(name, fn) {
  if (typeof name === 'string' && typeof fn === 'function') cleanups.set(name, fn);
}

function runCleanup(level) {
  const mode = level === 'hard' ? 'hard' : 'soft';
  const results = {};
  for (const [name, fn] of cleanups) {
    try {
      const r = fn(mode);
      results[name] = r === undefined ? 'ok' : r;
    } catch (err) {
      results[name] = 'error: ' + (err && err.message ? err.message : String(err));
    }
  }
  return results;
}

function memorySnapshot(extra) {
  const m = process.memoryUsage();
  return Object.assign({
    pid: process.pid,
    node: process.version,
    platform: process.platform,
    uptimeSec: Math.round(process.uptime()),
    rssMB: toMb(m.rss),
    heapTotalMB: toMb(m.heapTotal),
    heapUsedMB: toMb(m.heapUsed),
    externalMB: toMb(m.external),
    arrayBuffersMB: toMb(m.arrayBuffers),
    heapLimitMB: toMb(v8.getHeapStatistics().heap_size_limit),
    limits: { softMB: SOFT_LIMIT_MB, hardMB: HARD_LIMIT_MB },
    gcAvailable: typeof global.gc === 'function',
    cleanups: Array.from(cleanups.keys()),
    pressureEvents,
  }, extra || {});
}

function tryGc() {
  if (typeof global.gc !== 'function') return false;
  try { global.gc(); return true; } catch (_) { return false; }
}

function checkMemory() {
  const before = memorySnapshot();
  let level = null;
  if (before.rssMB >= HARD_LIMIT_MB) level = 'hard';
  else if (before.rssMB >= SOFT_LIMIT_MB) level = 'soft';
  if (!level) return { level: null, before };

  // Throttle: don't run the full cleanup + GC every 30s while already under
  // pressure unless RSS moved up noticeably or 2 minutes passed.
  const now = Date.now();
  if (lastPressureLevel === level && now - lastPressureAt < 120000) {
    return { level, throttled: true, before };
  }
  lastPressureAt = now;
  lastPressureLevel = level;
  pressureEvents++;

  const gcRan = tryGc();
  const cleaned = runCleanup(level);
  if (level === 'hard') tryGc();
  const after = memorySnapshot();
  console.warn(
    `[memory] ${level} pressure: rss ${before.rssMB}MB -> ${after.rssMB}MB ` +
    `(heap ${before.heapUsedMB}MB -> ${after.heapUsedMB}MB, gc=${gcRan})`
  );
  return { level, gcRan, cleaned, before, after };
}

function startMemoryGuard() {
  if (guardTimer) return;
  guardTimer = setInterval(() => {
    try { checkMemory(); } catch (err) { console.error('[memory] guard error:', err.message); }
  }, GUARD_INTERVAL_MS);
  if (guardTimer.unref) guardTimer.unref();
}

function stopMemoryGuard() {
  if (guardTimer) clearInterval(guardTimer);
  guardTimer = null;
}

module.exports = {
  SOFT_LIMIT_MB,
  HARD_LIMIT_MB,
  registerCleanup,
  runCleanup,
  memorySnapshot,
  tryGc,
  checkMemory,
  startMemoryGuard,
  stopMemoryGuard,
};
