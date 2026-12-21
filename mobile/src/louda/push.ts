// Push notifications (expo-notifications) — registration, foreground banner,
// tap/cold-start routing. Phase 2 of the push pipeline; server side lives in
// server.js (/register-token, /api/louda/message-notify, /api/push-opened).
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { API_BASE_URL } from '../api/client';
import { storage } from '../utils/storage';
import { contentLink } from '../navigation/contentLinks';
import { navigationRef } from '../navigation/navigationRef';
import {
  getTextmobUser,
  getTextmobUserSync,
  openChatWith,
  openGroupChatWith,
} from './session';

const PROJECT_ID = 'cd3ed21d-7bd6-4b73-b893-1fbc3a9b67de';

let permissionGranted = false;
let initialized = false;

// Foreground: show banner + sound (replaces the in-chat socket beep).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Token registration failed: ' + response.status);
  } finally {
    clearTimeout(timer);
  }
}

async function registerToken(username: string): Promise<boolean> {
  try {
    const token = await getDeviceToken();
    if (!token || !username || username !== await getTextmobUser()) return false;
    const deviceId = await getDeviceId();
    await postToken({ username, token, deviceId, platform: Platform.OS });
    return true;
  } catch (e) {
    console.warn('[Push] token registration failed', e);
    return false;
  }
}

// Turns off push on the server (drops this device's token). Needed because
// neither OS lets an app revoke notification permission itself.
async function unregisterToken(): Promise<void> {
  const username = getTextmobUserSync() || (await getTextmobUser());
  if (!username) return;
  await unregisterTokenFor(username);
}

// Logout path: the username must be passed in explicitly, because the auth
// state (and the synchronous cache in session.ts) may already be cleared by the
// time this runs — and the token belongs to whoever is signed in right now.
export async function unregisterTokenFor(username: string): Promise<void> {
  if (!username) return;
  try {
    const token = await getDeviceToken();
    if (!token) return;
    const deviceId = await getDeviceId();
    await postToken({
      username,
      token,
      deviceId,
      platform: Platform.OS,
      enabled: false,
    });
  } catch (e) {
    console.warn('[Push] token unregistration failed', e);
  }
}

export async function getPushPermission(): Promise<boolean> {
  try {
    const res: any = await Notifications.getPermissionsAsync();
    return res?.granted === true || res?.status === 'granted';
  } catch {
    return false;
  }
}

// One opt-in flag + one OS permission check drive EVERY toggle in the app
// (Accounts Center, Menu, Louda Settings). They are device state, not account
// state — logout wipes them so the next account doesn't inherit them.
export const PUSH_OPT_IN_KEY = 'textmobPushOptIn';
export const PUSH_LEGACY_PREF_KEY = 'louda:notifPrefs';

export async function clearPushPreferences(): Promise<void> {
  try {
    await storage.removeStore(PUSH_OPT_IN_KEY);
    await storage.removeStore(PUSH_LEGACY_PREF_KEY);
  } catch { /* storage unavailable */ }
}

// Single on/off switch used by Textmob AND Louda.
export async function setPushEnabled(enabled: boolean): Promise<boolean> {
  permissionGranted = enabled;
  if (enabled) {
    return registerForPushNotificationsAsync(true);
  }
  await unregisterToken();
  return false;
}

// Prompts for permission when needed, then registers the Expo push token.
export async function registerForPushNotificationsAsync(explicit = false): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const username = await getTextmobUser();
    if (!username) return false;
    if (!explicit) {
      const optIn = await storage.getStore(PUSH_OPT_IN_KEY);
      if (optIn === 'false') return false;
      if (optIn === null) {
        const legacy = await storage.getStore(PUSH_LEGACY_PREF_KEY);
        if (legacy && JSON.parse(legacy)?.enabled === false) return false;
      }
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
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Messages',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#2563eb',
      });
    }
    const current: any = await Notifications.getPermissionsAsync();
    let granted = current?.granted === true || current?.status === 'granted';
    if (!granted) {
      const req: any = await Notifications.requestPermissionsAsync();
      granted = req?.granted === true || req?.status === 'granted';
    }
    permissionGranted = granted;
    return granted && registerToken(username);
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
  let attempts = 0;
  const go = () => {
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
function routeTextmobNotification(data: any) {
  const route = contentLink(String(data.link || ''));
  const kind = String(data.kind || data.notifType || '');
  if (route?.[0] === 'Snaps' || data.snapId || data.contentType === 'snap') {
    const startSnapId = route?.[1].startSnapId || data.snapId || data.postId;
    navigationRef.navigate('Snaps', {
      startSnapId: startSnapId ? String(startSnapId) : undefined,
      comments: ['comment', 'reply'].includes(kind) ? Date.now() : undefined,
    });
    return;
  }
  const postId = String(data.postId || route?.[1].postId || '');

  if (postId) {
    const replyable = data.replyable === true || data.replyable === 'true';
    const wantsReply = replyable && ['comment', 'reply', 'mention'].includes(kind);
    navigationRef.navigate('PostDetail', {
      postId,
      ...(wantsReply
        ? {
            focusReply: true,
            replyToCommentId: data.commentId || data.parentId || undefined,
            replyToUser: data.replyToUsername || data.sender || undefined,
          }
        : {}),
    });
    return;
  }

  if (route) navigationRef.navigate(route[0], route[1]);
  else navigationRef.navigate('Activity');
}

function handlePushOpen(raw: any) {
  const data = (raw || {}) as any;
  try {
    if (data.pushId) markPushOpened(String(data.pushId));

    if (data.type === 'louda') {
      whenNavigationReady(() => {
        navigationRef.navigate('Chats');
        if ((data.isGroup === true || data.isGroup === 'true') && data.peerId) openGroupChatWith(String(data.peerId));
        else if (data.peerUsername) openChatWith(String(data.peerUsername), { focusComposer: true });
      });
      return;
    }

    if (data.type === 'discussion' && data.roomId) {
      whenNavigationReady(() => {
        navigationRef.navigate('Discussions', { roomId: String(data.roomId) });
      });
      return;
    }

    whenNavigationReady(() => routeTextmobNotification(data));
  } catch (e) {
    console.warn('[Push] open routing failed', e);
  }
}

// Call once from App.tsx after the app is ready.
export function initPushNotifications() {
  if (initialized || Platform.OS === 'web') return;
  initialized = true;
  // A cold launch can surface the same tap from both Expo APIs.
  let lastResponse = '';
  const receive = (response: Notifications.NotificationResponse) => {
    const { request, date } = response.notification;
    const key = request.identifier + ':' + date + ':' + response.actionIdentifier;
    if (lastResponse === key) return;
    lastResponse = key;
    handlePushOpen(request.content.data);
    Notifications.clearLastNotificationResponse();
  };
  Notifications.addNotificationResponseReceivedListener(receive);
  const initial = Notifications.getLastNotificationResponse();
  if (initial) receive(initial);
}
