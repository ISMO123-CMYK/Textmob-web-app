import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AppState } from 'react-native';
import { User, loginAPI, signupAPI, getProfileAPI, checkDisabledAPI, isDisabledUser } from '../api/auth';
import { Alert } from '../components/Alerts';
import { clearApiCache, apiFetch, apiPost, sessionToken } from '../api/client';
import { storage, KEYS } from '../utils/storage';
import { setPushAccount, unregisterTokenFor, clearPushPreferences } from '../louda/push';
import { stopLoudaUnreadBridge } from '../louda/unread';
import { clearLoudaSession } from '../louda/session';

// Only the session restored on upgrade can claim the old device-wide lists.
async function migrateLists(owner: string | null) {
  const marker = 'accountListsMigrated';
  if (await storage.getStore(marker)) return;
  if (owner && owner !== 'undefined') {
    for (const key of ['textmob_saved_posts', 'search_history']) {
      const raw = await storage.getStore(key);
      if (!raw) continue;
      const target = key + ':' + owner;
      if (await storage.getStore(target) === null) await storage.setStore(target, raw);
      if (await storage.getStore(target) === raw) await storage.removeStore(key);
    }
  }
  await storage.setStore(marker, '1');
}

// An old username selects a credential, never an account to trust.
async function restoreAtStartup(stillCurrent: () => boolean) {
  const token = await sessionToken();
  if (token && !token.includes('.')) {
    // Retry only session reads. A rejected token stays rejected.
    for (const delay of [0, 1000, 3000]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (!stillCurrent()) return {ok:false,status:0,data:null};
      const session = await apiFetch<{username:string}>('/api/session', {cache:'no-store'}, 0);
      if (session.ok || session.status === 401 || session.status === 403 || session.status === 429) return session;
    }
    return {ok:false,status:0,data:null};
  }
  const name = (await storage.getSecure(KEYS.CURRENT_USER))?.trim();
  const rejected = {ok:false,status:401,data:null};
  if (!name || /^(null|undefined)$/i.test(name) || !stillCurrent()) return rejected;
  let canonicalName = name;
  let fresh: string | undefined;
  if (token) {
    const result = await apiPost<{callSession:string}>('/api/session/upgrade',{username:name});
    if (!result.ok && result.status!==401) return { ...rejected, status:result.status };
    fresh=result.data?.callSession;
  }
  if (!fresh && stillCurrent()) {
    const saved = JSON.parse(await storage.getStore(KEYS.SAVED_ACCOUNTS) || '[]');
    const entry = Array.isArray(saved) && saved.find(a=>typeof a?.username==='string' && a.username.toLowerCase()===name.toLowerCase() && typeof a.password==='string' && a.password);
    if (!entry || typeof entry.password!=='string' || !entry.password) return rejected;
    if (!stillCurrent()) return rejected;
    const login = await loginAPI(entry.username,entry.password);
    if (!login.ok) return { ...rejected,status:login.status };
    if (login.data?.user?.username?.toLowerCase()!==name.toLowerCase() || isDisabledUser(login.data.user)) return rejected;
    canonicalName = login.data.user.username;
    fresh=login.data.callSession;
  }
  if (!fresh || !stillCurrent()) return rejected;
  await storage.setSecure('textmobCallSession', JSON.stringify({username:canonicalName,token:fresh}));
  return {ok:true,status:200,data:{username:canonicalName}};
}

interface AuthContextType {
  user: User | null;
  username: string | null;
  isLoading: boolean;
  isChecking: boolean;
  isDisabled: boolean;
  login: (identifier: string, password: string, rememberMe?: boolean) => Promise<{ success: boolean; error?: string }>;
  signup: (formData: FormData) => Promise<{ success: boolean; error?: string; username?: string }>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  username: null,
  isLoading: false,
  isChecking: true,
  isDisabled: false,
  login: async () => ({ success: false }),
  signup: async () => ({ success: false }),
  logout: async () => {},
  refreshProfile: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [isDisabled, setIsDisabled] = useState(false);
  const mountedRef = useRef(true);

  const username = user?.username || null;
  const version = useRef(0);
  const cleanup = useRef(Promise.resolve());

  const resetAccount = useCallback(async (name: string) => {
    version.current++;
    setPushAccount('');
    stopLoudaUnreadBridge();
    clearApiCache();
    await unregisterTokenFor(name).catch(() => {});
    const token = await sessionToken();
    if (token) await apiPost('/api/logout', {}).catch(() => {});
    cleanup.current = Promise.all([
      clearLoudaSession(),
      clearPushPreferences(),
      storage.removeSecure(KEYS.CURRENT_USER),
      storage.removeSecure('textmobCallSession'),
      storage.removeStore(KEYS.CACHED_PROFILE_PIC),
      storage.removeStore(KEYS.PENDING_CREDENTIALS),
      storage.removeStore('CACHED_USER_PROFILE_' + name),
    ]).then(() => {});
    return cleanup.current;
  }, []);

  const clearSession = useCallback(async (name: string) => {
    const clean = name && name !== 'undefined' ? name : '';

    setUser(null);
    setIsDisabled(false);
    setIsLoading(false);
    await resetAccount(clean);
  }, [resetAccount]);

  // Mirror of the web AppWrapper poll: does the account still exist, and is it
  // disabled? Network blips never log anyone out — only an explicit answer does.
  const runSessionCheck = useCallback(async (name: string) => {
    try {
      const account = version.current;
      const [existsRes, disabledRes] = await Promise.all([
        apiFetch<{username:string}>('/api/session', {cache:'no-store'}, 0),
        checkDisabledAPI(name),
      ]);
      if (!mountedRef.current || account !== version.current) return;
      if (existsRes.status === 401 || (existsRes.ok && existsRes.data?.username !== name)) {
        await clearSession(name);
        return;
      }
      if (disabledRes.ok && disabledRes.data) {
        setIsDisabled(disabledRes.data.disabled === true);
      }
    } catch { /* ignore */ }
  }, [clearSession]);

  const refreshProfile = useCallback(async () => {
    if (!username) return;
    const account = version.current;
    const res = await getProfileAPI(username);
    if (!mountedRef.current || account !== version.current) return;
    if (res.ok && res.data && res.data.username) {
      setUser(res.data);
    } else if (res.status === 0 || !res.ok) {
      // Network error or timeout — keep stale data, do NOT log out
    } else if (res.ok && res.data && !res.data.username) {
      // Server explicitly says user doesn't exist (e.g. deleted/banned)
      await clearSession(username);
    }
  }, [username, clearSession]);

  useEffect(() => {
    if (!username) return;
    let checking = false;
    const check = () => {
      if (checking || AppState.currentState === 'background') return;
      checking = true;
      void runSessionCheck(username).finally(() => { checking = false; });
    };
    check();
    const interval = setInterval(check, 60000);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { clearInterval(interval); sub.remove(); };
  }, [username, runSessionCheck]);

  useEffect(() => {
    mountedRef.current = true;
    const account = version.current;
    let cancelled = false;
    const current = () => !cancelled && mountedRef.current && account === version.current;
    (async () => {
      try {
        const session = await restoreAtStartup(current);
        if (!current()) return;
        const stored = session.ok ? session.data?.username || null : null;
        if (stored) await storage.setSecure(KEYS.CURRENT_USER, stored);
        else if (session.status === 401) await storage.removeSecure(KEYS.CURRENT_USER);
        if (!current()) return;
        if (stored || session.status === 401) await migrateLists(stored).catch(() => {});
        if (!current()) return;
        if (stored && stored !== 'undefined') {
          // Instantly set minimal cached user so splash hides immediately
          const cachedProfileRaw = await storage.getStore('CACHED_USER_PROFILE_' + stored);
          if (!current()) return;
          let cachedProfile: User | null = null;
          try { cachedProfile = cachedProfileRaw ? JSON.parse(cachedProfileRaw) : null; } catch (e) { /* ignore */ }
          if (cachedProfile && cachedProfile.username === stored && mountedRef.current) {
            setUser(cachedProfile);
          } else if (mountedRef.current) {
            setUser({ username: stored, fullname: stored, profile_pic: '', id: '', created_at: '' } as User);
          }

          // Refresh fresh profile data asynchronously in background
          getProfileAPI(stored).then(profileRes => {
            if (!current()) return;
            if (profileRes.ok && profileRes.data) {
              if (profileRes.data.username) {
                setUser(profileRes.data);
                storage.setStore('CACHED_USER_PROFILE_' + stored, JSON.stringify(profileRes.data));
                return;
              }
            }
            if (profileRes.status === 404) {
              clearSession(stored);
            }
          }).catch(() => {});
        }
      } catch (e) { /* ignore */ }
      if (current()) setIsChecking(false);
    })();
    return () => { cancelled = true; mountedRef.current = false; };
  }, []);

  const login = useCallback(async (identifier: string, password: string, rememberMe?: boolean) => {
    setIsLoading(true);
    try {
      const res = await loginAPI(identifier, password);
      if (res.ok && res.data?.user && res.data.callSession) {
        const { password: _password, ...u } = res.data.user as User & { password?: string };
        // Server returns the raw user row (disabled TEXT "true"/"false").
        if (isDisabledUser(u)) {
          return {
            success: false,
            error: 'This account is disabled.',
          };
        }
        await cleanup.current;
        if (username && username !== u.username) await resetAccount(username);
        version.current++;
        const profile_pic = u.profile_pic || '';
        const savedRaw = await storage.getStore(KEYS.SAVED_ACCOUNTS);
        let saved: { username?: string; password?: string; profile_pic?: string }[] = [];
        try { saved = JSON.parse(savedRaw || '[]'); } catch (e) { /* ignore */ }
        const alreadySaved = saved.some((a) => (a.username || '').toLowerCase() === u.username.toLowerCase());

        if (rememberMe) {
          if (!alreadySaved) {
            saved.push({ username: u.username, password, profile_pic });
          } else {
            saved = saved.map((a) => (a.username || '').toLowerCase() === u.username.toLowerCase()
              ? { ...a, username: u.username, password, profile_pic }
              : a);
          }
          await storage.setStore(KEYS.SAVED_ACCOUNTS, JSON.stringify(saved)).catch(() => {
            // Signing in should still work if the platform keystore is unavailable.
            Alert.alert('Signed in', 'This device couldn’t save your login for next time.');
          });
        } else if (!alreadySaved) {
          // Stash pending credentials BEFORE the user state is set so the
          // SaveCredentialsBanner is guaranteed to find them on mount.
          await storage.setStore(KEYS.PENDING_CREDENTIALS, JSON.stringify({ username: u.username, password, profile_pic }));
        }

        if (res.data.callSession) {
          await storage.setSecure('textmobCallSession', JSON.stringify({
            username: u.username, token: res.data.callSession,
          }));
        } else {
          await storage.removeSecure('textmobCallSession').catch(() => {});
        }
        await storage.setSecure(KEYS.CURRENT_USER, u.username);
        setUser(u);
        await storage.setStore('CACHED_USER_PROFILE_' + u.username, JSON.stringify(u));
        clearApiCache();
        return { success: true };
      }
      return { success: false, error: res.error || 'Invalid credentials' };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Login failed' };
    } finally {
      setIsLoading(false);
    }
  }, [username, resetAccount]);

  const signup = useCallback(async (formData: FormData) => {
    setIsLoading(true);
    try {
      const res = await signupAPI(formData);
      if (res.ok && res.data) {
        const u = res.data;
        // Signup returns a confirmation, then the login screen establishes
        // the account. Native FormData has no get() method.
        return { success: true, username: u.username };
      }
      return { success: false, error: res.error || 'Signup failed' };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Signup failed' };
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    const name = user?.username || (await storage.getSecure(KEYS.CURRENT_USER).catch(() => null)) || '';
    await clearSession(name);
  }, [user, clearSession]);

  const value = useMemo(
    () => ({ user, username, isLoading, isChecking, isDisabled, login, signup, logout, refreshProfile }),
    [user, username, isLoading, isChecking, isDisabled, login, signup, logout, refreshProfile],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
