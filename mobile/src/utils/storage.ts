import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const KEYS = {
  AUTH_TOKEN: 'auth_token',
  CURRENT_USER: 'currentUser',
  DARK_MODE: 'darkMode',
  ONBOARDING_SEEN: 'onboarding_seen',
  CACHED_PROFILE_PIC: 'cached_profile_pic',
  SAVED_ACCOUNTS: 'textmobSavedAccounts',
  BLOCKED_USERS: 'textmobBlockedUsers',
  CREDENTIALS_BANNER_DISMISSED: 'credentialsBannerDismissed',
  PENDING_CREDENTIALS: 'pendingCredentials',
  PENDING_REDIRECT: 'pendingRedirect',
  SEEN_FEATURES: 'seenFeatures',
  FEED_STATE: '__feedState',
  VIEWED_IDS: '__tmob_viewed_ids',
};

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let t: any;
  const timeout = new Promise<T>((resolve) => { t = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([p.finally(() => clearTimeout(t)), timeout]);
}

export async function setSecure(key: string, value: string) {
  if (key === 'textmobCallSession' && Platform.OS !== 'web') return SecureStore.setItemAsync(key, value);
  try {
    await withTimeout(SecureStore.setItemAsync(key, value), 1500, undefined as any);
  } catch {
    try { await AsyncStorage.setItem(key, value); } catch (e) { /* ignore */ }
  }
}

export async function getSecure(key: string): Promise<string | null> {
  if (key === 'textmobCallSession' && Platform.OS !== 'web') return SecureStore.getItemAsync(key);
  try {
    const v = await withTimeout(SecureStore.getItemAsync(key), 1200, null as any);
    if (v !== null) return v;
    // timeout or null -> try AsyncStorage fallback quickly
    try { return await withTimeout(AsyncStorage.getItem(key), 500, null); } catch { return null; }
  } catch {
    try { return await withTimeout(AsyncStorage.getItem(key), 500, null); } catch { return null; }
  }
}

export async function removeSecure(key: string) {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch { /* web and devices without a secure store */ }
  await AsyncStorage.removeItem(key).catch(() => {});
}

// Never persist an unconfirmed password. Migrate remembered accounts on
// Android/iOS into the platform keystore without weakening it on failures.
let pendingCredentials: string | null = null;

export async function setStore(key: string, value: string) {
  if (key === KEYS.PENDING_CREDENTIALS) {
    pendingCredentials = value;
    await AsyncStorage.removeItem(key).catch(() => {});
    return;
  }
  if (key === KEYS.SAVED_ACCOUNTS && Platform.OS !== 'web') {
    await SecureStore.setItemAsync(key, value);
    await AsyncStorage.removeItem(key).catch(() => {});
    return;
  }
  try { await AsyncStorage.setItem(key, value); } catch (e) { /* ignore */ }
}

export async function getStore(key: string): Promise<string | null> {
  if (key === KEYS.PENDING_CREDENTIALS) {
    await AsyncStorage.removeItem(key).catch(() => {});
    return pendingCredentials;
  }
  if (key === KEYS.SAVED_ACCOUNTS && Platform.OS !== 'web') {
    try {
      const saved = await SecureStore.getItemAsync(key);
      if (saved !== null) return saved;
      const legacy = await AsyncStorage.getItem(key);
      if (legacy) await setStore(key, legacy);
      return legacy;
    } catch { return null; }
  }
  try { return await withTimeout(AsyncStorage.getItem(key), 1000, null); } catch { return null; }
}

export async function removeStore(key: string) {
  if (key === KEYS.PENDING_CREDENTIALS) pendingCredentials = null;
  if (key === KEYS.SAVED_ACCOUNTS && Platform.OS !== 'web') return removeSecure(key);
  try { await AsyncStorage.removeItem(key); } catch (e) { /* ignore */ }
}

export async function clearStore() {
  try { await AsyncStorage.clear(); } catch (e) { /* ignore */ }
}

export async function getAllKeys(): Promise<string[]> {
  try { return [...await AsyncStorage.getAllKeys()]; } catch { return []; }
}

export const storage = {
  KEYS,
  setSecure, getSecure, removeSecure,
  setStore, getStore, removeStore,
  clearStore,
  getAllKeys,
};
