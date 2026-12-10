import { useState, useEffect, useRef } from 'react';
import { Search, X, Clock, Image as ImageIcon, Send, Sparkles, ArrowUpRight, Bell } from 'lucide-react';
import { apiFetch } from '../../config/api';
import { DEFAULT_AVATAR } from '../../utils/defaultAvatar';
import { VerifiedBadge } from './VerifiedBadge';
import ActivityContent from '../../pages/activity/ActivityContent';

const HISTORY_KEY = 'textmob_search_history';

function readHistory() {
  try {
    const arr = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(arr) ? arr.slice(0, 8) : [];
  } catch { return []; }
}

function pushHistory(q) {
  const clean = String(q || '').trim();
  if (!clean) return;
  try {
    const next = [clean, ...readHistory().filter(x => x !== clean)].slice(0, 8);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {}
}

export default function GlobalOverlays() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [quoteId, setQuoteId] = useState(null);

  // Search state
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [users, setUsers] = useState([]);
  const [posts, setPosts] = useState([]);
  const [history, setHistory] = useState(readHistory);
  const searchInputRef = useRef(null);

  // Quick compose state
  const [postText, setPostText] = useState('');
  const [mediaFiles, setMediaFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [composeErr, setComposeErr] = useState('');
  const fileInputRef = useRef(null);

  useEffect(() => {
    const onOpenSearch = () => {
      setHistory(readHistory());
      setSearchOpen(true);
      setActivityOpen(false);
      setComposeOpen(false);
      setTimeout(() => searchInputRef.current?.focus(), 40);
    };
    const onOpenActivity = () => {
      if (!localStorage.currentUser) { window.showAuthPrompt?.('Log in to view notifications'); return; }
      setActivityOpen(true);
      setSearchOpen(false);
      setComposeOpen(false);
    };
    const onOpenCompose = (e) => {
      if (!localStorage.currentUser) { window.showAuthPrompt?.('Log in to create a post'); return; }
      setQuoteId(e?.detail?.quoteId || null);
      setComposeErr('');
      setComposeOpen(true);
      setSearchOpen(false);
      setActivityOpen(false);
    };
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenSearch();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setActivityOpen(false);
        setComposeOpen(false);
      }
    };
    window.addEventListener('open-search-modal', onOpenSearch);
    window.addEventListener('open-activity-drawer', onOpenActivity);
    window.addEventListener('open-quick-compose', onOpenCompose);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('open-search-modal', onOpenSearch);
      window.removeEventListener('open-activity-drawer', onOpenActivity);
      window.removeEventListener('open-quick-compose', onOpenCompose);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Debounced live search
  useEffect(() => {
    if (!searchOpen) return;
    const q = query.trim();
    if (!q) {
      setUsers([]);
      setPosts([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const current = localStorage.currentUser || '';
        const [uRes, sRes] = await Promise.all([
          apiFetch(`/search-users?q=${encodeURIComponent(q)}&limit=5`),
          apiFetch(`/search?q=${encodeURIComponent(q)}&username=${encodeURIComponent(current)}&limit=5`).catch(() => null),
        ]);
        const uData = uRes?.ok ? await uRes.json() : [];
        const sData = sRes?.ok ? await sRes.json() : {};
        if (!cancelled) {
          setUsers(Array.isArray(uData) ? uData : (uData.users || []));
          const pList = Array.isArray(sData) ? sData : (sData.posts || []);
          setPosts(pList.slice(0, 5));
        }
      } catch {
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, searchOpen]);

  const navAndClose = (path) => {
    if (query.trim()) pushHistory(query.trim());
    setSearchOpen(false);
    setActivityOpen(false);
    window.Lexum?.navigate(path);
  };

  const handlePublish = async () => {
    if (!postText.trim() && mediaFiles.length === 0) return;
    setSubmitting(true);
    setComposeErr('');
    try {
      const fd = new FormData();
      fd.append('username', localStorage.currentUser || 'Guest');
      fd.append('text', postText.trim());
      fd.append('content_format', 'markdown');
      fd.append('visib', 'public');
      if (quoteId) fd.append('quoted_post_id', quoteId);
      mediaFiles.forEach(f => fd.append('media', f));

      const res = await apiFetch('/create-post', { method: 'POST', body: fd });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Could not publish post');
      }
      setPostText('');
      setMediaFiles([]);
      setQuoteId(null);
      setComposeOpen(false);
      window.showNotification?.({ title: 'Published', message: 'Your post is live.', type: 'success' });
      window.dispatchEvent(new Event('textmob-feed-refresh'));
    } catch (err) {
      setComposeErr(err.message || 'Failed to publish');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {/* 1. In-Place Spotlight Search Overlay */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-[900] bg-black/40 backdrop-blur-sm flex items-start justify-center pt-14 md:pt-20 px-4"
          onClick={() => setSearchOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-xl rounded-3xl tm-glass-card overflow-hidden border border-gray-200/80 dark:border-white/10"
          >
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-gray-200/70 dark:border-white/10">
              <Search className="w-5 h-5 text-brand-600 shrink-0" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && query.trim()) {
                    navAndClose(`/topsearch?q=${encodeURIComponent(query.trim())}`);
                  }
                }}
                placeholder="Search people, posts, gists…"
                className="flex-1 bg-transparent text-[15px] text-gray-900 dark:text-slate-100 placeholder-gray-400 outline-none border-none"
              />
              {query && (
                <button onClick={() => setQuery('')} className="p-1.5 rounded-full text-gray-400 hover:bg-gray-100 dark:hover:bg-white/10">
                  <X className="w-4 h-4" />
                </button>
              )}
              <button onClick={() => setSearchOpen(false)} className="px-2.5 py-1 rounded-full text-xs font-semibold text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10">
                Esc
              </button>
            </div>

            <div className="max-h-[65vh] overflow-y-auto p-3 space-y-3">
              {!query.trim() ? (
                <>
                  {history.length > 0 && (
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 px-2 mb-2">Recent</p>
                      <div className="flex flex-wrap gap-1.5 px-1">
                        {history.map(item => (
                          <button
                            key={item}
                            onClick={() => setQuery(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-gray-100/90 dark:bg-white/10 text-gray-700 dark:text-slate-200 hover:bg-gray-200 dark:hover:bg-white/15 transition"
                          >
                            <Clock className="w-3 h-3 text-gray-400" />
                            {item}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between px-2 py-2 rounded-2xl bg-gray-100/70 dark:bg-white/5">
                    <span className="text-xs text-gray-500 dark:text-slate-400">Want full filters &amp; trending explore?</span>
                    <button
                      onClick={() => navAndClose('/topsearch')}
                      className="inline-flex items-center gap-1 text-xs font-bold text-brand-600 hover:underline"
                    >
                      Discover page <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              ) : searching ? (
                <div className="py-8 text-center text-xs text-gray-400 animate-pulse">Searching…</div>
              ) : (
                <>
                  {users.length > 0 && (
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 px-2 mb-1.5">People</p>
                      <div className="space-y-1">
                        {users.map(u => (
                          <button
                            key={u.username}
                            onClick={() => navAndClose(`/@${u.username}`)}
                            className="w-full flex items-center gap-3 px-2.5 py-2 rounded-2xl hover:bg-gray-100/80 dark:hover:bg-white/10 text-left transition"
                          >
                            <img src={u.profile_pic || DEFAULT_AVATAR} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span className="text-sm font-bold text-gray-900 dark:text-slate-100 truncate">{u.fullname || u.username}</span>
                                {u.verified && <VerifiedBadge className="w-3.5 h-3.5" />}
                              </div>
                              <p className="text-xs text-gray-500 dark:text-slate-400 truncate">@{u.username}</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {posts.length > 0 && (
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 px-2 mb-1.5">Posts</p>
                      <div className="space-y-1">
                        {posts.map(p => (
                          <button
                            key={p.id}
                            onClick={() => navAndClose(`/post/${p.id}`)}
                            className="w-full text-left px-3 py-2 rounded-2xl hover:bg-gray-100/80 dark:hover:bg-white/10 transition"
                          >
                            <p className="text-xs font-bold text-brand-600">@{p.username}</p>
                            <p className="text-xs text-gray-700 dark:text-slate-200 line-clamp-2 mt-0.5">
                              {String(p.text || 'Media post').replace(/<[^>]*>/g, '')}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {users.length === 0 && posts.length === 0 && (
                    <div className="py-8 text-center text-xs text-gray-400">
                      No quick matches for “{query}”.{' '}
                      <button onClick={() => navAndClose(`/topsearch?q=${encodeURIComponent(query.trim())}`)} className="text-brand-600 font-bold hover:underline">
                        Full search
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. In-Place Activity / Notifications Drawer */}
      {activityOpen && (
        <div
          className="fixed inset-0 z-[900] bg-black/35 backdrop-blur-sm flex justify-end"
          onClick={() => setActivityOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md h-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-l border-gray-200/70 dark:border-white/10 flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200/70 dark:border-white/10">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-brand-600" />
                <span className="text-sm font-bold text-gray-900 dark:text-slate-100">Notifications</span>
              </div>
              <button
                onClick={() => setActivityOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <ActivityContent onClose={() => setActivityOpen(false)} />
            </div>
          </div>
        </div>
      )}

      {/* 3. In-Place Quick Post / Quote Composer Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-[900] bg-black/40 backdrop-blur-sm flex items-start md:items-center justify-center pt-16 md:pt-0 px-4"
          onClick={() => setComposeOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-lg rounded-3xl tm-glass-card overflow-hidden border border-gray-200/80 dark:border-white/10 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-brand-600" />
                <span className="text-sm font-bold text-gray-900 dark:text-slate-100">
                  {quoteId ? 'Quote post' : 'New post'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setComposeOpen(false);
                    window.Lexum?.navigate(quoteId ? `/make-post/${quoteId}` : '/make-post');
                  }}
                  className="text-xs font-semibold text-brand-600 hover:underline px-2 py-1"
                >
                  Full editor
                </button>
                <button
                  onClick={() => setComposeOpen(false)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <textarea
              value={postText}
              onChange={e => setPostText(e.target.value)}
              rows={4}
              autoFocus
              placeholder="What's happening?"
              className="w-full bg-gray-100/80 dark:bg-white/5 rounded-2xl p-3.5 text-[15px] text-gray-900 dark:text-slate-100 placeholder-gray-400 resize-none border border-transparent focus:border-brand-500 outline-none"
            />

            {mediaFiles.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {mediaFiles.map((f, i) => (
                  <div key={i} className="relative w-20 h-20 rounded-xl overflow-hidden shrink-0 border border-gray-200 dark:border-white/10">
                    <img src={URL.createObjectURL(f)} alt="" className="w-full h-full object-cover" />
                    <button
                      onClick={() => setMediaFiles(prev => prev.filter((_, idx) => idx !== i))}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {composeErr && <p className="text-xs font-medium text-red-500">{composeErr}</p>}

            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  className="hidden"
                  onChange={e => {
                    const files = Array.from(e.target.files || []).slice(0, 4);
                    setMediaFiles(prev => [...prev, ...files].slice(0, 4));
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="p-2 rounded-full text-brand-600 hover:bg-brand-50 dark:hover:bg-white/10 transition"
                  title="Add photo/video"
                >
                  <ImageIcon className="w-5 h-5" />
                </button>
              </div>
              <button
                onClick={handlePublish}
                disabled={submitting || (!postText.trim() && mediaFiles.length === 0)}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-brand-600 hover:bg-brand-700 disabled:opacity-45 text-white text-xs font-bold active:scale-95 transition"
              >
                <Send className="w-3.5 h-3.5" />
                {submitting ? 'Posting…' : 'Post'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
