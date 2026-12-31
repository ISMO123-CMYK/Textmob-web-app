import { initCache, isOnline, isOfflineMode, isDataSaver, cacheData, getCached, getCachedFiltered } from '../utils/cache';
import { getMediaUrl } from '../utils/cloudinary';

const API_BASE_URL = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
  ? 'http://localhost:5000'
  : 'https://asilfcismail.onrender.com';

const READ_ENDPOINTS = [
  '/get-posts', '/snaps-feed', '/get-post', '/get-user-posts',
  '/get-suggestions-feed', '/get-snaps-feed', '/profile/',
  '/get-sparks', '/get-live-posts', '/get-live-streams',
  '/get-events-feed', '/get-notifications', '/get-followers',
  '/get-following', '/get-post-reactions', '/get-leaderboard',
  '/api/user/stats', '/api/user/payouts', '/api/user/balance',
  '/api/user/transactions', '/search', '/searchGeneral',
  '/searchSuggest', '/hashtag',
];

function isReadOp(endpoint, method) {
  if (method === 'GET' || !method) return true;
  if (method === 'POST') {
    return READ_ENDPOINTS.some(e => endpoint.includes(e));
  }
  return false;
}

function getCacheKey(endpoint, options) {
  // Keep the query string in the key: /get-user-posts?username=a&page=1 must
  // not overwrite /get-user-posts?username=b&page=2 in the offline cache.
  const [path, query = ''] = endpoint.split('?');
  const base = path.replace(/[^a-zA-Z0-9_/-]/g, '_');
  if (!query) return base;
  const sorted = query.split('&').sort().join('&');
  return `${base}_${sorted.replace(/[^a-zA-Z0-9_=&-]/g, '_')}`;
}

initCache();

let worker = null;
let msgId = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('../workers/apiWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, ok, data, status, error } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      p.resolve({ ok, data, status, error });
    };
    worker.onerror = (e) => {
      console.warn('API worker error:', e);
    };
  } catch (err) {
    console.warn('Worker init failed, using main thread fetch:', err);
    worker = null;
  }
  return worker;
}

function workerFetch(endpoint, options) {
  const w = getWorker();
  const id = ++msgId;

  return new Promise((resolve) => {
    if (!w) {
      mainThreadFetch(endpoint, options).then(resolve, () => resolve({ok:false,status:0,data:null}));
      return;
    }
    const body = options?.body;
    if (body instanceof FormData) {
      mainThreadFetch(endpoint, options).then(resolve, () => resolve({ok:false,status:0,data:null}));
      return;
    }
    pending.set(id, { resolve });
    const serializable = typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined;
    w.postMessage({ id, endpoint, options: { ...options, body: serializable } });
  });
}

async function mainThreadFetch(endpoint, options = {}) {
  const url = endpoint.startsWith('http')
    ? endpoint
    : `${API_BASE_URL}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

  const res = await fetch(url, options);
  const text = await res.text();
  let data = null;
  if (text.trim()) {
    try { data = JSON.parse(text); }
    catch {
      if (res.headers.get('content-type')?.includes('application/json')) return {ok:false,data:null,status:res.status};
      data = text;
    }
  }

  return { ok: res.ok, data, status: res.status };
}

class WorkerResponse {
  constructor(result) {
    this._ok = result.ok;
    this._data = result.data;
    this._status = result.status;
    this.ok = result.ok;
    this.status = result.status;
  }
  async json() { return this._data; }
  async text() {
    return typeof this._data === 'string' ? this._data : JSON.stringify(this._data);
  }
  async blob() {
    const text = typeof this._data === 'string' ? this._data : JSON.stringify(this._data);
    return new Blob([text], { type: 'application/json' });
  }
  clone() { return new WorkerResponse(this); }
}

async function apiFetch(endpoint, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const online = isOnline();
  const offlineMode = isOfflineMode();
  const readOp = isReadOp(endpoint, method);
  const cacheKey = (window.textmobUser || 'guest') + ':' + getCacheKey(endpoint, options);

  if (!online) {
    if (!offlineMode) {
      return new WorkerResponse({ ok: false, data: { error: 'You are offline.', offline: true }, status: 503 });
    }
    if (!readOp) {
      return new WorkerResponse({ ok: false, data: { error: 'Action cannot be performed offline', offline: true }, status: 503 });
    }
    const cached = getCachedFiltered(cacheKey);
    if (cached) {
      return new WorkerResponse({ ok: true, data: cached, status: 200 });
    }
    return new WorkerResponse({ ok: false, data: { error: 'No cached content.', offline: true }, status: 503 });
  }

  if ((endpoint.startsWith('/') && !endpoint.startsWith('//')) || endpoint.startsWith(API_BASE_URL+'/')) {
    options = {...options,credentials:'include'};
    if (endpoint==='/login') options.headers={...options.headers,'X-Textmob-Web':'1'};
  }
  const result = await workerFetch(endpoint, options);

  if (endpoint === '/login') {
    if (result.ok && !await checkSessionWithRetry()) return new WorkerResponse({ok:false,status:401,data:{error:'Allow cookies to sign in.'}});
    return new WorkerResponse(result);
  }
  if (result.status === 401 && window.textmobUser && endpoint !== '/api/asilfcismail/check-password' && !endpoint.endsWith('change-password')) {
    await restoreSession();
    if (!window.textmobUser) window.location.replace('/auth');
  }
  if (result.ok && readOp && cacheKey && /^\/(get-posts|get-post|get-user-posts|snaps-feed)(\?|$)/.test(endpoint)) {
    cacheData(cacheKey, result.data);
  }

  return new WorkerResponse(result);
}

// The API is on another origin. Use the session-aware client for every like.
export async function setPostLike(postId, username, wasLiked) {
  if (!username || username !== getCurrentUser()) {
    window.showAuthPrompt?.('Log in to like posts');
    return null;
  }
  try {
    const response = await apiFetch('/like-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postId, username, action: wasLiked ? 'unlike' : 'like' }),
      keepalive: true,
    });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data?.likes)) return data.likes;
    }
  } catch { /* Leave the existing count in place on network failure. */ }
  window.showNotification?.({ title: 'Couldn’t update like', message: 'Please try again.', type: 'error' });
  return null;
}

function getCurrentUser() {
  return window.textmobUser || '';
}

function getChart() {
  return typeof window !== 'undefined' && window.Chart ? window.Chart : null;
}

export {
  API_BASE_URL,
  apiFetch,
  getCurrentUser,
  getChart,
  getMediaUrl,
  isDataSaver,
};

let authenticatedUser = null;
Object.defineProperty(window,'textmobUser',{get:()=>authenticatedUser,configurable:true});

function readLegacy(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); }
  catch { return null; }
}

// A cold server or an interrupted request is not evidence of sign-out.
// Only retry the read. Never replay a login or single-use token exchange.
async function checkSessionWithRetry() {
  for (const delay of [0, 750, 2000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (await restoreSession()) return true;
    if (sessionRejected || !navigator.onLine) break;
  }
  return false;
}

// Only run once at boot. Never revive a revoked cookie on an ordinary 401.
export async function restoreAtStartup() {
  const clearLegacy = () => {
    for (const key of ['currentUser','textmobCallSession','pendingCredentials','textmobSavedAccounts'])
      localStorage.removeItem(key);
  };
  try {
    if (await checkSessionWithRetry()) return clearLegacy();
    if (authenticatedUser !== null || !sessionRejected) return;
    const raw = localStorage.getItem('currentUser')?.trim();
    let username = raw;
    if (raw && /^[{"]/.test(raw)) {
      const value = readLegacy('currentUser');
      username = typeof value === 'string' ? value : value?.username;
    }
    if (typeof username !== 'string' || !username.trim() || /^(undefined|null)$/i.test(username)) return clearLegacy();
    username = username.trim();
    const matches = name => typeof name === 'string' && name.trim().toLowerCase() === username.toLowerCase();
    const old = readLegacy('textmobCallSession');
    const options = {method:'POST',credentials:'include',cache:'no-store',redirect:'error'};
    const headers = {'Content-Type':'application/json','X-Textmob-Web':'1'};
    if (matches(old?.username) && typeof old.token==='string' && old.token.includes('.')) {
      const response = await fetch(API_BASE_URL+'/api/session/upgrade',{
        ...options,headers:{...headers,Authorization:'Bearer '+old.token},body:JSON.stringify({username:old.username})
      });
      if (response.ok) { if (await checkSessionWithRetry()) clearLegacy(); return; }
      if (response.status!==401) return;
    }
    const saved=readLegacy('textmobSavedAccounts');
    const entry=Array.isArray(saved) && saved.find(a=>matches(a?.username) && typeof a.password==='string' && a.password);
    if (entry && typeof entry.password==='string' && entry.password) {
      const response=await fetch(API_BASE_URL+'/login',{...options,headers,
        body:JSON.stringify({identifier:entry.username,password:entry.password,remember:true})});
      if (response.ok) { if (!await checkSessionWithRetry()) return; }
      else if (![400,401,403].includes(response.status)) return;
    }
    if (!authenticatedUser) sessionStorage.setItem('textmob:loginHint',username);
    clearLegacy();
  } catch { /* Preserve unexchanged credentials through connectivity failures. */ }
}

let sessionRejected=false;
export async function restoreSession() {
  sessionRejected=false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(API_BASE_URL+'/api/session',{credentials:'include',cache:'no-store',signal:controller.signal});
    if (res.status===401) { authenticatedUser=null; sessionRejected=true; }
    else if (res.ok) {
      const name = (await res.json())?.username;
      if (typeof name !== 'string' || !name.trim()) return false;
      authenticatedUser=name;
      try { sessionStorage.removeItem('textmob:loginHint'); } catch {}
    }
    else return false;
    if (window.textmobUser) window.socket?.connect();
    return !!window.textmobUser;
  } catch { return false; }
  finally { clearTimeout(timeout); }
}
export async function signOut() {
  const res = await fetch(API_BASE_URL+'/api/logout',{method:'POST',credentials:'include',keepalive:true});
  if (!res.ok && res.status!==401) throw new Error('Could not sign out');
  try {
    for (const key of ['currentUser','textmobCallSession','pendingCredentials','textmobSavedAccounts']) localStorage.removeItem(key);
    sessionStorage.removeItem('textmob:loginHint');
  } catch {}
  window.socket?.disconnect();
  authenticatedUser=null;
  window.location.replace('/auth');
}
