import { AppState } from 'react-native';
import { fetchTextmobLoudaUnread } from './api';
import { getTextmobUser, ensureLoudaSession } from './session';
import {
  connectLoudaSocket,
  onLoudaSocket,
  getLoudaSocket,
} from './socket';

export type LoudaUnreadSnapshot = {
  messages: number;
  statuses: number;
  total: number;
};

let snapshot: LoudaUnreadSnapshot = { messages: 0, statuses: 0, total: 0 };
const listeners = new Set<(s: LoudaUnreadSnapshot) => void>();
let refetchTimer: any = null;
let throttleTimer: any = null;
let reconcileTimer: any = null;
let unsubscribers: (() => void)[] = [];
let started = false;
let generation = 0;

// Socket events fire on every message — without a floor between full badge
// refreshes an active chat turns into a continuous HTTP loop.
const MIN_REFRESH_GAP_MS = 3000;
let lastRefreshAt = 0;

function runRefresh() {
  lastRefreshAt = Date.now();
  refreshLoudaUnread().catch(() => {});
}

function publish(next: LoudaUnreadSnapshot) {
  snapshot = next;
  listeners.forEach((cb) => {
    try {
      cb(next);
    } catch {}
  });
}

function scheduleRefetch(ms = 500) {
  if (refetchTimer) clearTimeout(refetchTimer);
  refetchTimer = setTimeout(() => {
    refetchTimer = null;
    const wait = Math.max(0, MIN_REFRESH_GAP_MS - (Date.now() - lastRefreshAt));
    if (wait === 0) {
      runRefresh();
      return;
    }
    if (throttleTimer) clearTimeout(throttleTimer);
    throttleTimer = setTimeout(() => {
      throttleTimer = null;
      runRefresh();
    }, wait);
  }, ms);
}

/** Refresh the chat badge without pulling the full status feed. */
export async function refreshLoudaUnread(): Promise<number> {
  if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return snapshot.total;
  const current = generation;
  const username = await getTextmobUser();
  if (current !== generation) return 0;
  if (!username) {
    publish({ messages: 0, statuses: 0, total: 0 });
    return 0;
  }
  try {
    const messages = await fetchTextmobLoudaUnread(username);
    // Only the message count has subscribers. The Status tab loads its own list.
    const statuses = 0;
    if (current !== generation) return 0;
    publish({ messages, statuses, total: messages + statuses });
    return messages + statuses;
  } catch {
    return snapshot.total;
  }
}

export function getLoudaUnread(): LoudaUnreadSnapshot {
  return snapshot;
}

export function subscribeLoudaUnread(cb: (s: LoudaUnreadSnapshot) => void): () => void {
  listeners.add(cb);
  cb(snapshot);
  return () => listeners.delete(cb);
}

const REFETCH_EVENTS: [string, number][] = [
  ['new-message', 500],
  ['new-group-message', 500],
  ['contacts-updated', 500],
  ['groups-updated', 500],
  ['messages-read', 1500],
  ['message-status', 1500],
];

/**
 * Opens/keeps the Louda socket alive and reconciles the badge.
 * Safe to call multiple times; returns a stop function.
 */
export function startLoudaUnreadBridge(): () => void {
  if (started) return stopLoudaUnreadBridge;
  started = true;

  (async () => {
    try {
      const { loudaUserId } = await ensureLoudaSession();
      if (loudaUserId) connectLoudaSocket(loudaUserId);
    } catch (e) {
      console.warn('[LoudaUnread] session failed', e);
    }
  })();

  unsubscribers = REFETCH_EVENTS.map(([event, ms]) =>
    onLoudaSocket(event, () => scheduleRefetch(ms))
  );
  unsubscribers.push(onLoudaSocket('reconnect', () => refreshLoudaUnread().catch(() => {})));

  if (reconcileTimer) clearInterval(reconcileTimer);
  const sub = AppState.addEventListener('change', state => { if (state === 'active') scheduleRefetch(); });
  unsubscribers.push(() => sub.remove());
  reconcileTimer = setInterval(() => refreshLoudaUnread().catch(() => {}), 120000);

  refreshLoudaUnread().catch(() => {});

  return stopLoudaUnreadBridge;
}

export function stopLoudaUnreadBridge() {
  generation++;
  publish({ messages: 0, statuses: 0, total: 0 });
  started = false;
  if (refetchTimer) {
    clearTimeout(refetchTimer);
    refetchTimer = null;
  }
  if (throttleTimer) {
    clearTimeout(throttleTimer);
    throttleTimer = null;
  }
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
  unsubscribers.forEach((u) => {
    try {
      u();
    } catch {}
  });
  unsubscribers = [];
}

export function hasActiveLoudaSocket(): boolean {
  const s = getLoudaSocket();
  return !!s && s.connected;
}
