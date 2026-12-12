/*
 * last-seen-worker.js
 *
 * Keeps the user's "last seen" presence fresh even when the tab is idle or
 * the main thread is busy. LoudaApp.jsx posts { type: 'setUserId', userId }
 * on mount and { type: 'stop' } on unmount.
 *
 * Runs a 45s heartbeat (matching the standalone polling interval in
 * LoudaApp.jsx) against Louda's /api/user/last-seen endpoint.
 */

const API_BASE_URL = 'https://louda-back-end.onrender.com';
const HEARTBEAT_MS = 45000;

let userId = null;
let timer = null;

function beat() {
  if (!userId) return;
  try {
    fetch(`${API_BASE_URL}/api/user/last-seen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
      keepalive: true,
    }).catch(() => {});
  } catch (e) {
    // Network failures are expected when offline; the next beat retries.
  }
}

function start() {
  if (timer) return;
  beat();
  timer = setInterval(beat, HEARTBEAT_MS);
}

function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

self.onmessage = (event) => {
  const data = event && event.data ? event.data : {};
  if (data.type === 'setUserId') {
    userId = data.userId || null;
    if (userId) start();
    else stop();
  } else if (data.type === 'stop') {
    stop();
    userId = null;
  }
};
