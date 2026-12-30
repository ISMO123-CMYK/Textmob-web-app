// Push notifications (expo-notifications) — registration, foreground banner,
// tap/cold-start routing. Phase 2 of the push pipeline; server side lives in
// server.js (/register-token, /api/louda/message-notify, /api/push-opened).
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { API_BASE_URL, sessionToken } from '../api/client';
import { storage } from '../utils/storage';
import { contentLink } from '../navigation/contentLinks';
import { navigationRef } from '../navigation/navigationRef';
import {
  openChatWith,
  openGroupChatWith,
} from './session';

export type IncomingCallAction = { callId: string; token: string; expiresAt: number; action: 'open' | 'answer' | 'decline' };
let pendingCallAction: IncomingCallAction | null = null;
const callListeners = new Set<(action: IncomingCallAction) => void>();

export function subscribeToIncomingCallActions(listener: (action: IncomingCallAction) => void) {
  callListeners.add(listener);
  if (pendingCallAction) {
    listener(pendingCallAction);
    pendingCallAction = null;
  }
  return () => { callListeners.delete(listener); };
}

const PROJECT_ID = 'cd3ed21d-7bd6-4b73-b893-1fbc3a9b67de';

let permissionGranted = false;
let initialized = false;

let account = '';
let generation = 0;
let optedIn = false;
let preferenceReady = Promise.resolve();
const OWNER = 'textmobPushOwner';
const PENDING = 'textmobPushRemoval';

// Both foreground alerts and deferred navigation must belong to this session.
function accepts(data: any) {
  return !!account && optedIn && data?.recipientUsername === account;
}

Notifications.setNotificationHandler({
  handleNotification: async notification => {
    await preferenceReady;
    const show = accepts(notification.request.content.data);
    return { shouldShowAlert: show, shouldShowBanner: show, shouldShowList: show,
      shouldPlaySound: show, shouldSetBadge: false };
  },
});

export function setPushAccount(name: string) {
  if (account === name) return;
  generation++;
  account = name;
  pendingCallAction = null;
  optedIn = false;
  const version = generation;
  preferenceReady = name && Platform.OS !== 'web' ? pushPreference(name).then(enabled => {
    if (version === generation) optedIn = enabled;
  }).catch(() => {}) : Promise.resolve();
  permissionGranted = false;
}

// Socket beep mutes itself while push banners are active.
export function pushSoundEnabled(): boolean {
  return permissionGranted;
}

async function getDeviceToken(): Promise<string> {
  try {
    const resp = await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID });
    return (resp && resp.data) || '';
  } catch (e) {
    console.warn('[Push] could not read Expo push token', e);
    return '';
  }
}

// Stable per-install id. The server dedupes devices by it, so two devices can
// coexist on one account while a single device can only hold one entry.
const DEVICE_ID_KEY = 'pushDeviceId';
let deviceIdCache = '';

async function getDeviceId(): Promise<string> {
  if (deviceIdCache) return deviceIdCache;
  try {
    let id = await storage.getStore(DEVICE_ID_KEY);
    if (!id) {
      id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      await storage.setStore(DEVICE_ID_KEY, id);
    }
    deviceIdCache = id;
    return id;
  } catch {
    return '';
  }
}

// Bounded request: registration/logout must never hang the UI on a stalled
// network (login/logout both await this).
async function postToken(body: Record<string, unknown>, timeoutMs = 6000): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_BASE_URL}/register-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await sessionToken() },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Token registration failed: ' + response.status);
  } finally {
    clearTimeout(timer);
  }
}

// Serialize server writes so a delayed registration cannot undo a logout.
let mutations = Promise.resolve();
function serialize<T>(work: () => Promise<T>) {
  const result = mutations.then(work);
  mutations = result.then(() => {}, () => {});
  return result;
}

// Local queue writes are independent of slow or offline server requests.
let pendingWrites = Promise.resolve();
function updatePending(username: string, add: boolean) {
  const write = pendingWrites.then(async () => {
    const names = new Set<string>(JSON.parse(await storage.getStore(PENDING) || '[]'));
    if (add) names.add(username);
    else names.delete(username);
    if (names.size) await storage.setStore(PENDING, JSON.stringify([...names]));
    else await storage.removeStore(PENDING);
  });
  pendingWrites = write.catch(() => {});
  return write;
}

async function removePending() {
  const names: string[] = JSON.parse(await storage.getStore(PENDING) || '[]');
  if (!names.length) return;
  const raw = await storage.getSecure(OWNER);
  const saved = raw && JSON.parse(raw);
  const token = saved?.token || await getDeviceToken();
  if (!token) return;
  const deviceId = await getDeviceId();
  for (const username of names) {
    try {
      await postToken({ username, token, deviceId, platform: Platform.OS, enabled: false });
    } catch {
      // A deleted account must not prevent removal of the next one.
      continue;
    }
    if (saved?.username === username) await storage.removeSecure(OWNER);
    await updatePending(username, false);
  }
}

function retryRemoval() {
  return serialize(removePending).catch(() => { /* retry on next activation */ });
}

async function registerToken(username: string, version: number): Promise<boolean> {
  const token = await getDeviceToken();
  if (!token || version !== generation || username !== account) return false;
  return serialize(async () => {
    if (version !== generation || username !== account || !optedIn) return false;
    const deviceId = await getDeviceId();
    // Preserve the last token for offline logout even if OS permission changes.
    await storage.setSecure(OWNER, JSON.stringify({ username, token }));
    await postToken({ username, token, deviceId, platform: Platform.OS });
    if (version === generation) await updatePending(username, false);
    return version === generation && username === account;
  });
}

async function removeRevokedToken(username: string) {
  const version = generation;
  await unregisterTokenFor(username);
  // Revoking OS permission doesn't erase the in-app choice. Restore registration
  // on a future resume only if the same session regains permission.
  if (generation === version + 1 && account === username) optedIn = true;
}

export async function unregisterTokenFor(username: string): Promise<void> {
  if (Platform.OS === 'web' || !username) return;
  generation++;
  optedIn = false;
  permissionGranted = false;
  Notifications.clearLastNotificationResponse();
  void Notifications.dismissAllNotificationsAsync().catch(() => {});
  void Notifications.setBadgeCountAsync(0).catch(() => {});
  await updatePending(username, true);
  // Never hold up an account switch on a network round trip.
  void retryRemoval();
}

export async function getPushPermission(): Promise<boolean> {
  try {
    const res: any = await Notifications.getPermissionsAsync();
    return res?.granted === true || res?.status === 'granted';
  } catch {
    return false;
  }
}

export const PUSH_OPT_IN_KEY = 'textmobPushOptIn';
export const PUSH_LEGACY_PREF_KEY = 'louda:notifPrefs';

export async function pushPreference(username: string) {
  const key = PUSH_OPT_IN_KEY + ':' + username;
  const saved = await storage.getStore(key);
  if (saved !== null) return saved === 'true';
  const previous = await storage.getStore(PUSH_OPT_IN_KEY);
  const legacy = await storage.getStore(PUSH_LEGACY_PREF_KEY);
  let enabled = previous !== 'false';
  if (previous === null && legacy) {
    try { enabled = JSON.parse(legacy)?.enabled !== false; } catch {}
  }
  if (previous !== null || legacy) await storage.setStore(key, String(enabled));
  return enabled;
}

export async function clearPushPreferences(): Promise<void> {
  await Promise.all([storage.removeStore(PUSH_OPT_IN_KEY), storage.removeStore(PUSH_LEGACY_PREF_KEY)]);
}

export async function setPushEnabled(enabled: boolean): Promise<boolean> {
  const username = account;
  if (!username || Platform.OS === 'web') return false;
  const version = ++generation;
  optedIn = enabled;
  await storage.setStore(PUSH_OPT_IN_KEY + ':' + username, String(enabled));
  if (version !== generation) return false;
  if (enabled) return registerForPushNotificationsAsync(true);
  await unregisterTokenFor(username);
  await mutations;
  return false;
}

export async function registerForPushNotificationsAsync(explicit = false): Promise<boolean> {
  if (Platform.OS === 'web' || !account) return false;
  const version = generation;
  const username = account;
  try {
    if (!explicit) {
      await preferenceReady;
      if (version !== generation || !optedIn) return false;
    }
    if (Platform.OS === 'android') {
      // Do NOT pass sound:'default' — SDK 57 treats any string as a custom
      // raw resource and logs "Custom sound 'default' not found in native app".
      // Docs example omits `sound` entirely → channel uses the default sound.
      // Channels persist forever on Android, so delete/recreate once to drop
      // the sound we created earlier with the bad option.
      const migrated = await storage.getStore('messagesChannelSoundV2');
      if (!migrated) {
        try {
          await Notifications.deleteNotificationChannelAsync('messages');
        } catch {
          // channel may not exist yet
        }
        await storage.setStore('messagesChannelSoundV2', '1');
      }
      await Notifications.setNotificationChannelAsync('louda-calls', {
        name: 'Louda calls',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 400, 250, 400],
      });
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Messages',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#2563eb',
      });
    }
    const current: any = await Notifications.getPermissionsAsync();
    let granted = current?.granted === true || current?.status === 'granted';
    if (version !== generation) return false;
    if (!granted && (explicit || current.status === 'undetermined')) {
      const req: any = await Notifications.requestPermissionsAsync();
      granted = req?.granted === true || req?.status === 'granted';
    }
    if (version !== generation) return false;
    if (!granted) {
      if (await storage.getSecure(OWNER) && version === generation) await removeRevokedToken(username);
      return false;
    }
    const registered = await registerToken(username, version);
    if (version === generation) permissionGranted = registered;
    return registered;
  } catch (e) {
    console.warn('[Push] permission request failed', e);
    return false;
  }
}

async function markPushOpened(pushId: string) {
  try {
    await fetch(`${API_BASE_URL}/api/push-opened`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: pushId }),
    });
  } catch (e) {
    // opening a chat must never fail because of receipt reporting
  }
}

function whenNavigationReady(cb: () => void) {
  const version = generation;
  let attempts = 0;
  const go = () => {
    if (generation !== version || !account || !optedIn) return;
    if (!navigationRef.isReady() || !navigationRef.getRootState()?.routeNames.includes('MainTabs')) {
      if (++attempts < 25) setTimeout(go, 400); // cold start: container not mounted yet
      return;
    }
    cb();
  };
  go();
}

// Mirrors ActivityScreen.handleNavigate — link paths land on the same screens.
// Structured `data` (see server NOTIF_DATA_KEYS) wins over the link when both
// are present, so a tap can land on the exact comment and pre-seed a reply.
function routeTextmobNotification(data: any, quickReply = false) {
  const route = contentLink(String(data.link || ''));
  const kind = String(data.kind || data.notifType || '');
  if (route?.[0] === 'Snaps' || data.snapId || data.contentType === 'snap') {
    const startSnapId = route?.[1].startSnapId || data.snapId || data.postId;
    navigationRef.navigate('Snaps', {
      startSnapId: startSnapId ? String(startSnapId) : undefined,
      comments: quickReply || ['comment', 'reply'].includes(kind) ? Date.now() : undefined,
    });
    return;
  }
  const postId = String(data.postId || route?.[1].postId || '');

  if (postId) {
    const replyable = data.replyable === true || data.replyable === 'true';
    const nestedReply = replyable && ['comment', 'reply', 'mention'].includes(kind);
    const wantsReply = quickReply || nestedReply;
    navigationRef.navigate('PostDetail', {
      postId,
      ...(wantsReply
        ? {
            focusReply: quickReply ? Date.now() : true,
            replyToCommentId: nestedReply ? data.commentId || data.parentId || undefined : undefined,
            replyToUser: nestedReply ? data.replyToUsername || data.sender || undefined : undefined,
          }
        : {}),
    });
    return;
  }

  if (route) navigationRef.navigate(route[0], route[1]);
  else navigationRef.navigate('Activity');
}

function handlePushOpen(raw: any, actionIdentifier?: string) {
  if (!accepts(raw)) return;
  const data = raw;
  try {
    if (data.pushId) markPushOpened(String(data.pushId));

    if (data.type === 'louda-call') {
      if (typeof data.callId !== 'string' || typeof data.token !== 'string' || !Number.isFinite(Number(data.expiresAt))) return;
      const action: IncomingCallAction = {
        callId: data.callId,
        token: data.token,
        expiresAt: Number(data.expiresAt),
        action: actionIdentifier === 'louda-answer' ? 'answer' : actionIdentifier === 'louda-decline' ? 'decline' : 'open',
      };
      if (callListeners.size) callListeners.forEach(listener => listener(action));
      else pendingCallAction = action;
      return;
    }

    if (data.type === 'louda') {
      whenNavigationReady(() => {
        navigationRef.navigate('Chats');
        if ((data.isGroup === true || data.isGroup === 'true') && data.peerId) openGroupChatWith(String(data.peerId), { focusComposer: actionIdentifier === 'textmob-reply', messageRef: actionIdentifier === 'textmob-reply' ? data.messageRef : undefined });
        else if (data.peerUsername || data.from) openChatWith(String(data.peerUsername || ''), {
          focusComposer: true,
          peerId: data.from ? String(data.from) : undefined,
          messageRef: actionIdentifier === 'textmob-reply' ? data.messageRef : undefined,
        });
      });
      return;
    }

    if (data.type === 'discussion' && data.roomId) {
      whenNavigationReady(() => {
        navigationRef.navigate('Discussions', { roomId: String(data.roomId) });
      });
      return;
    }

    whenNavigationReady(() => routeTextmobNotification(data, actionIdentifier === 'textmob-reply'));
  } catch (e) {
    console.warn('[Push] open routing failed', e);
  }
}

// Call once from App.tsx after the app is ready.
export function initPushNotifications() {
  if (initialized || Platform.OS === 'web') return;
  initialized = true;
  if (typeof Notifications.setNotificationCategoryAsync === 'function') {
    void Notifications.setNotificationCategoryAsync('louda-call', [
      { identifier: 'louda-answer', buttonTitle: 'Answer', options: { opensAppToForeground: true } },
      { identifier: 'louda-decline', buttonTitle: 'Decline', options: { opensAppToForeground: true, isDestructive: true } },
    ]).catch(() => {});
    void Notifications.setNotificationCategoryAsync('textmob-reply', [
      { identifier: 'textmob-reply', buttonTitle: 'Reply', options: { opensAppToForeground: true } },
    ]).catch(() => {});
  }
  void retryRemoval();
  AppState.addEventListener('change', state => {
    if (state !== 'active') return;
    void retryRemoval();
    const version = generation;
    if (!account || !optedIn) return;
    void getPushPermission().then(granted => {
      if (version !== generation) return;
      if (granted && !permissionGranted) void registerForPushNotificationsAsync();
      if (!granted && permissionGranted) void removeRevokedToken(account);
    });
  });
  // A cold launch can surface the same tap from both Expo APIs.
  let lastResponse = '';
  const receive = (response: Notifications.NotificationResponse) => {
    const { request, date } = response.notification;
    const key = request.identifier + ':' + date + ':' + response.actionIdentifier;
    if (lastResponse === key) return;
    lastResponse = key;
    const version = generation;
    void preferenceReady.then(() => {
      if (version === generation) handlePushOpen(request.content.data, response.actionIdentifier);
    });
    Notifications.clearLastNotificationResponse();
  };
  Notifications.addNotificationResponseReceivedListener(receive);
  const initial = Notifications.getLastNotificationResponse();
  if (initial) receive(initial);
}
