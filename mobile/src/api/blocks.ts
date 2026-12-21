import { apiGet, apiPost, clearApiCache } from './client';
import { KEYS, storage } from '../utils/storage';

function key(username: string) {
  return KEYS.BLOCKED_USERS + '_' + username;
}

export async function cachedBlocks(username: string): Promise<string[]> {
  const raw = await storage.getStore(key(username));
  // Keep the existing local-only list on upgrade for the first signed-in user.
  const legacy = raw === null ? await storage.getStore(KEYS.BLOCKED_USERS) : null;
  if (legacy) {
    await storage.setStore(key(username), legacy);
    await storage.removeStore(KEYS.BLOCKED_USERS);
  }
  try {
    const list = JSON.parse(raw || legacy || '[]');
    return Array.isArray(list) ? list.filter(name => typeof name === 'string') : [];
  } catch { return []; }
}

export async function loadBlocks(username: string) {
  const local = await cachedBlocks(username);
  const remote = await apiGet<{ username: string }[]>('/blocked-users?username=' + encodeURIComponent(username));
  const names = new Set(local);
  if (Array.isArray(remote.data)) remote.data.forEach(user => names.add(user.username));
  return Array.from(names, username => ({ username }));
}

export async function changeBlock(username: string, targetUsername: string, action: 'block' | 'unblock') {
  const res = await apiPost('/block', { username, targetUsername, action });
  if (!res.ok) return res;
  clearApiCache();
  const list = (await cachedBlocks(username)).filter(name => name.toLowerCase() !== targetUsername.toLowerCase());
  if (action === 'block') list.push(targetUsername);
  await storage.setStore(key(username), JSON.stringify(list));
  await Promise.all(['foryou', 'following', 'trending'].map(tab =>
    storage.removeStore(KEYS.FEED_STATE + '_' + username + '_' + tab)));
  return res;
}
