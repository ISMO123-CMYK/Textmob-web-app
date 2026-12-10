import { useState, useEffect, useRef, memo, useMemo } from 'react';
import { apiFetch } from '../../config/api';
import { VerifiedBadge } from '../../components/ui/VerifiedBadge';
import NavIcons from '../../utils/navIcons';
import DiscussionRoom from './DiscussionRoom';
import MobileNav from '../../components/layout/MobileNav';
import { DiscussionsShell } from './ChannelRail';
import {
  CATEGORIES,
  CATEGORY_META,
  timeAgo,
  useMediaQuery,
  getGistBookmarks,
  isGistBookmarked,
  toggleGistBookmark,
  estimateReadTime,
} from './discussionsShared';
import { renderMarkdown, sanitizeHTML } from '../../utils/md';

/* ═══════════════ shared icons ═══════════════ */
const GistIcon = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor">
    <path fillRule="evenodd" d="M5.25 2.25a3 3 0 00-3 3v13.5a3 3 0 003 3h13.5a3 3 0 003-3V5.25a3 3 0 00-3-3H5.25Zm1.5 4.5a.75.75 0 01.75-.75h9a.75.75 0 010 1.5h-9a.75.75 0 01-.75-.75Zm.75 2.25a.75.75 0 000 1.5H12a.75.75 0 000-1.5H7.5Zm.75 3a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5a.75.75 0 01.75-.75Zm4.5-3a.75.75 0 000 1.5h4.5a.75.75 0 000-1.5H12Zm-.75 3a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5a.75.75 0 01.75-.75Z" clipRule="evenodd" />
  </svg>
);

const ChatCountIcon = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
  </svg>
);

const BookmarkIcon = ({ filled, className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
    <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
  </svg>
);

const fmtCount = (n) => {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
};

/* ═══════════════ entry ═══════════════ */
export default function Discussions({ roomId, isActive = true }) {
  if (roomId) return <DiscussionRoom roomId={roomId} active={isActive} />;
  return <GistsHome active={isActive} />;
}

/* ═══════════════ Gist Row ═══════════════ */
const GistRow = memo(function GistRow({ gist, currentUser, bookmarked, onToggleBookmark, onDelete }) {
  const catKey = (gist.category || 'general').toLowerCase();
  const catLabel = (CATEGORY_META[catKey] && CATEGORY_META[catKey].label) || catKey;
  const excerpt = String(gist.description || '')
    .replace(/<[^>]*>/g, '')
    .replace(/[#*`_>~]/g, '')
    .trim();
  const readTime = estimateReadTime(gist.description);
  const ended = gist.status === 'ended';

  return (
    <article className="group bg-white hover:bg-blue-50/30 transition-colors px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <a href={`/discussions/${gist.id}`} data-lexum className="min-w-0 flex-1 block">
          <div className="flex items-center gap-2 text-[11px] text-gray-500 mb-1.5 flex-wrap">
            <span className="font-bold text-brand-700 bg-brand-50 border border-brand-100 px-2 py-0.5 rounded-full">
              {catLabel}
            </span>
            <span className="text-gray-300">·</span>
            <span>{timeAgo(gist.created_at)}</span>
            <span className="text-gray-300">·</span>
            <span>{readTime}</span>
            {gist.unreadCount > 0 && (
              <>
                <span className="text-gray-300">·</span>
                <span className="font-bold text-brand-600">{gist.unreadCount} new</span>
              </>
            )}
          </div>

          <h3 className="font-extrabold text-gray-900 group-hover:text-brand-600 text-base sm:text-[17px] leading-snug transition-colors">
            {gist.title}
          </h3>

          {excerpt && (
            <p className="text-xs sm:text-[13px] text-gray-600 mt-1.5 line-clamp-2 leading-relaxed">
              {excerpt}
            </p>
          )}

          <div className="flex items-center gap-3 mt-3 text-xs text-gray-500 flex-wrap">
            <span className="inline-flex items-center gap-1 font-semibold text-gray-700">
              @{gist.host_username}
              {gist.host_verified && <VerifiedBadge className="w-3.5 h-3.5" />}
            </span>
            <span className="text-gray-300">·</span>
            <span className="inline-flex items-center gap-1 font-medium text-gray-600">
              <ChatCountIcon className="w-3.5 h-3.5 text-gray-400" />
              {fmtCount(gist.message_count || 0)} {Number(gist.message_count) === 1 ? 'reply' : 'replies'}
            </span>
          </div>
        </a>

        <div className="shrink-0 flex flex-col items-end gap-2">
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleBookmark(gist.id); }}
            title={bookmarked ? 'Remove bookmark' : 'Save Gist'}
            className={`p-2 rounded-lg border transition-colors ${bookmarked ? 'bg-brand-50 border-brand-200 text-brand-600' : 'border-transparent text-gray-400 hover:bg-gray-100 hover:text-gray-700'}`}
          >
            <BookmarkIcon filled={bookmarked} className="w-4 h-4" />
          </button>
          {ended && currentUser === gist.host_username && (
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDelete(gist.id); }}
              className="text-[10px] text-red-400 hover:text-red-600 font-semibold"
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </article>
  );
});

/* ═══════════════ Write a Gist Composer Modal ═══════════════ */
const DRAFT_KEY = 'textmob_gist_draft';

function WriteGistModal({ onClose, onCreated, initialCategory = 'general' }) {
  const savedDraft = useMemo(() => {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}'); } catch { return {}; }
  }, []);

  const [title, setTitle] = useState(savedDraft.title || '');
  const [subtitle, setSubtitle] = useState(savedDraft.subtitle || '');
  const [body, setBody] = useState(savedDraft.body || '');
  const [category, setCategory] = useState(savedDraft.category || (initialCategory !== 'all' ? initialCategory : 'general'));
  const [tags, setTags] = useState(savedDraft.tags || '');
  const [editorMode, setEditorMode] = useState('write'); // 'write' | 'preview'
  const [loading, setLoading] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [savedAt, setSavedAt] = useState('');

  // Auto-save draft to localStorage
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ title, subtitle, body, category, tags }));
        if (title || body) setSavedAt('Saved automatically');
      } catch {}
    }, 400);
    return () => clearTimeout(t);
  }, [title, subtitle, body, category, tags]);

  const handleAiGenerate = async () => {
    const username = localStorage.getItem('currentUser');
    if (!username) { setAiError('Please log in first.'); return; }
    if (!aiPrompt.trim() && !body.trim()) return;
    setAiBusy(true);
    setAiError('');
    try {
      const res = await apiFetch('/api/plus/ai-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          prompt: aiPrompt.trim() || `Write an engaging, well-structured Gist article about: ${title.trim()}`,
          draft: body.trim(),
          mode: 'markdown',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'AI writing failed.');
      if (data?.text) {
        setBody(data.text);
        setAiOpen(false);
        setAiPrompt('');
      }
    } catch (e) {
      setAiError(e.message || 'AI writing failed.');
    } finally {
      setAiBusy(false);
    }
  };

  const handlePublish = async () => {
    if (!title.trim()) return;
    setLoading(true);
    try {
      const tagStr = tags
        .split(',')
        .map(t => t.trim().replace(/^#/, ''))
        .filter(Boolean)
        .slice(0, 5)
        .map(t => `#${t}`)
        .join(' ');
      const fullDescription = [
        subtitle.trim() ? `> ${subtitle.trim()}\n\n` : '',
        body.trim(),
        tagStr ? `\n\n${tagStr}` : '',
      ].join('');

      const res = await apiFetch('/api/discussions/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: localStorage.getItem('currentUser'),
          title: title.trim(),
          description: fullDescription.trim(),
          category,
        }),
      });
      const data = await res.json();
      if (data?.id) {
        try { localStorage.removeItem(DRAFT_KEY); } catch {}
        onCreated();
        window.Lexum?.navigate(`/discussions/${data.id}`);
      } else {
        alert(data?.error || 'Failed to publish Gist');
      }
    } catch (e) {
      alert('Failed to publish Gist');
    }
    setLoading(false);
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl p-5 sm:p-6 w-[660px] max-w-full max-h-[92vh] overflow-y-auto border border-gray-200" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center">
              <GistIcon className="w-5 h-5 text-white" />
            </span>
            <div>
              <h2 className="text-base font-bold text-gray-900 leading-none">Write a Gist</h2>
              <p className="text-[11px] text-gray-500 mt-1">Create something worth reading and discussing.</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {savedAt && <span className="text-[11px] text-gray-400 hidden sm:inline">{savedAt}</span>}
            <button onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100">
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5"><path d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        <label className="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Choose a topic</label>
        <div className="flex flex-wrap gap-1.5 mb-4">
          {CATEGORIES.filter(c => c !== 'all').map(c => (
            <button key={c} type="button" onClick={() => setCategory(c)}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${category === c ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}>
              {(CATEGORY_META[c] && CATEGORY_META[c].label) || c}
            </button>
          ))}
        </div>

        <input
          type="text"
          placeholder="Give your Gist a title..."
          value={title}
          onChange={e => setTitle(e.target.value.slice(0, 180))}
          maxLength={180}
          className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-base font-bold text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-brand-500 focus:bg-white transition-colors mb-2.5"
        />

        <input
          type="text"
          placeholder="Add a subtitle (optional)"
          value={subtitle}
          onChange={e => setSubtitle(e.target.value.slice(0, 220))}
          maxLength={220}
          className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-700 placeholder:text-gray-400 focus:outline-none focus:border-brand-500 focus:bg-white transition-colors mb-3"
        />

        <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
          <label className="block text-xs font-bold text-gray-600 uppercase tracking-wider">Article Body (Markdown)</label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => { setAiError(''); setAiOpen(true); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-100 transition-colors"
            >
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-brand-600" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2l2.2 6.3L20.5 10l-6.3 1.7L12 18l-2.2-6.3L3.5 10l6.3-1.7L12 2z" />
              </svg>
              Write with AI
            </button>
            <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[11px] font-semibold">
              <button type="button" onClick={() => setEditorMode('write')}
                className={`px-2.5 py-1 rounded-md transition-colors ${editorMode === 'write' ? 'bg-white text-gray-900' : 'text-gray-500'}`}>
                Write
              </button>
              <button type="button" onClick={() => setEditorMode('preview')}
                className={`px-2.5 py-1 rounded-md transition-colors ${editorMode === 'preview' ? 'bg-white text-gray-900' : 'text-gray-500'}`}>
                Preview
              </button>
            </div>
          </div>
        </div>

        {editorMode === 'write' ? (
          <textarea
            placeholder="Start writing your thoughts here... Markdown supported (**bold**, *italic*, ## headings, > quotes, lists, links)"
            value={body}
            onChange={e => setBody(e.target.value.slice(0, 30000))}
            rows={8}
            className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm leading-relaxed text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-brand-500 focus:bg-white transition-colors mb-3 resize-y"
          />
        ) : (
          <div className="w-full min-h-[192px] max-h-[320px] overflow-y-auto px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg mb-3">
            {body.trim() ? (
              <div
                className="prose markdown max-w-none text-sm leading-relaxed text-gray-800"
                dangerouslySetInnerHTML={{ __html: sanitizeHTML(renderMarkdown(body)) }}
              />
            ) : (
              <p className="text-xs text-gray-400 italic">Nothing to preview yet.</p>
            )}
          </div>
        )}

        <input
          type="text"
          placeholder="Add tags separated by commas (e.g. software, startups, africa)"
          value={tags}
          onChange={e => setTags(e.target.value.slice(0, 120))}
          className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-700 placeholder:text-gray-400 focus:outline-none focus:border-brand-500 focus:bg-white transition-colors mb-4"
        />

        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 py-2.5 bg-gray-100 text-gray-600 text-xs font-bold rounded-lg hover:bg-gray-200 transition-all">
            Cancel
          </button>
          <button type="button" onClick={handlePublish} disabled={!title.trim() || loading}
            className="flex-1 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-lg transition-all disabled:opacity-50">
            {loading ? 'Publishing...' : 'Publish Gist'}
          </button>
        </div>

        {/* AI Writer Modal */}
        {aiOpen && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 p-4" onClick={() => !aiBusy && setAiOpen(false)}>
            <div className="w-full max-w-md rounded-2xl bg-white border border-gray-200 overflow-hidden" onClick={e => e.stopPropagation()}>
              {aiBusy ? (
                <div className="py-12 px-6 flex flex-col items-center justify-center text-center">
                  <div className="w-12 h-12 rounded-full border-4 border-sky-100 border-t-sky-600 animate-spin mb-4" />
                  <p className="text-sm font-bold text-gray-900">Writing your Gist…</p>
                  <p className="text-xs text-gray-400 mt-1">This takes a few seconds</p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-600">
                        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2l2.2 6.3L20.5 10l-6.3 1.7L12 18l-2.2-6.3L3.5 10l6.3-1.7L12 2z" /></svg>
                      </span>
                      <p className="text-sm font-bold text-gray-900">Write with AI</p>
                    </div>
                    <button type="button" onClick={() => setAiOpen(false)} className="text-gray-400 hover:text-gray-600">
                      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12" /></svg>
                    </button>
                  </div>
                  <div className="p-5 space-y-3">
                    <label className="block text-xs font-semibold text-gray-700">
                      {body.trim() ? 'How should AI improve your Gist?' : 'What should your Gist cover?'}
                    </label>
                    <textarea
                      value={aiPrompt}
                      onChange={e => setAiPrompt(e.target.value)}
                      placeholder={body.trim() ? 'e.g. Improve clarity, fix grammar, add headings...' : 'e.g. Why Nigerian developers should stop underpricing their work...'}
                      rows={3}
                      className="w-full resize-none rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs text-gray-800 outline-none focus:border-sky-500 focus:bg-white"
                      autoFocus
                    />
                    {aiError && <p className="text-xs font-semibold text-red-500">{aiError}</p>}
                  </div>
                  <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-gray-100 bg-gray-50/50">
                    <button type="button" onClick={() => setAiOpen(false)} className="h-9 px-4 rounded-lg border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-100">Cancel</button>
                    <button
                      type="button"
                      onClick={handleAiGenerate}
                      disabled={!aiPrompt.trim() && !body.trim()}
                      className="h-9 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-xs font-bold text-white disabled:opacity-40 transition-colors"
                    >
                      {body.trim() ? 'Apply AI Changes' : 'Generate Gist'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════ Gists Homepage ═══════════════ */
const FEED_FILTERS = [
  { id: 'latest', label: 'Latest' },
  { id: 'trending', label: 'Trending' },
  { id: 'following', label: 'Following' },
  { id: 'top', label: 'Top' },
  { id: 'saved', label: 'Saved Gists' },
  { id: 'my-gists', label: 'My Gists' },
];

function GistsHome({ active }) {
  const [filter, setFilter] = useState('latest');
  const [gists, setGists] = useState([]);
  const [trendingSidebar, setTrendingSidebar] = useState([]);
  const [category, setCategory] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loadedKey, setLoadedKey] = useState(null);
  const [bookmarkIds, setBookmarkIds] = useState(() => getGistBookmarks());
  const searchTimeout = useRef(null);
  const currentUser = localStorage.getItem('currentUser');
  const desktop = useMediaQuery('(min-width: 768px)');
  const wide = useMediaQuery('(min-width: 1200px)');

  const query = search.trim();
  const listKey = query ? `q|${query}` : `f|${filter}|${category}|${refreshKey}`;
  const loading = active && listKey !== loadedKey;

  useEffect(() => {
    if (!active) return;
    const key = listKey;
    let alive = true;
    const resolve = (setter) => (r) => (r.ok ? r.json() : [])
      .then(d => { if (alive) { setter(Array.isArray(d) ? d : []); setLoadedKey(key); } })
      .catch(() => { if (alive) setLoadedKey(key); });

    if (query) {
      apiFetch(`/api/discussions/search?q=${encodeURIComponent(query)}&limit=30`).then(resolve(setSearchResults));
    } else if (filter === 'my-gists') {
      if (!currentUser) { setGists([]); setLoadedKey(key); return; }
      apiFetch(`/api/discussions/my-archive?username=${encodeURIComponent(currentUser)}`).then(resolve(setGists));
    } else {
      const apiFilter = filter === 'saved' ? 'latest' : filter;
      const lim = filter === 'saved' ? 100 : 50;
      const base = category === 'all'
        ? `/api/discussions/active?limit=${lim}&filter=${apiFilter}`
        : `/api/discussions/active?category=${encodeURIComponent(category)}&limit=${lim}&filter=${apiFilter}`;
      const url = currentUser ? `${base}&username=${encodeURIComponent(currentUser)}` : base;
      apiFetch(url).then(resolve(setGists));
    }
    return () => { alive = false; };
  }, [active, listKey, query, filter, category, currentUser]);

  // Load right-rail Trending Gists
  useEffect(() => {
    if (!active || !wide) return;
    apiFetch(`/api/discussions/active?limit=5&filter=trending${currentUser ? `&username=${encodeURIComponent(currentUser)}` : ''}`)
      .then(r => (r.ok ? r.json() : []))
      .then(d => setTrendingSidebar(Array.isArray(d) ? d.slice(0, 5) : []))
      .catch(() => {});
  }, [active, wide, currentUser, refreshKey]);

  const handleSearch = (v) => {
    setSearchInput(v);
    clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => setSearch(v), 280);
  };

  const handleToggleBookmark = (id) => {
    toggleGistBookmark(id);
    setBookmarkIds(getGistBookmarks());
  };

  const handleDelete = async (rid) => {
    if (!confirm('Delete this Gist?')) return;
    try {
      const res = await apiFetch(`/api/discussions/room/${rid}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: currentUser }),
      });
      if (res.ok) setGists(prev => prev.filter(r => r.id !== rid));
    } catch {}
  };

  const displayGists = useMemo(() => {
    const raw = query ? searchResults : gists;
    if (!query && filter === 'saved') {
      const set = new Set(bookmarkIds);
      return raw.filter(g => set.has(String(g.id)));
    }
    return raw;
  }, [query, searchResults, gists, filter, bookmarkIds]);

  const activeCatMeta = CATEGORY_META[category] || CATEGORY_META.all;

  const rightPanel = desktop && wide ? (
    <aside className="w-[320px] shrink-0 bg-white border-l border-gray-200 overflow-y-auto p-5 space-y-6">
      <div>
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-gray-400 mb-3">Trending Gists</h3>
        {trendingSidebar.length === 0 ? (
          <p className="text-xs text-gray-400">No trending Gists yet.</p>
        ) : (
          <div className="space-y-3">
            {trendingSidebar.map((g, idx) => (
              <a key={g.id} href={`/discussions/${g.id}`} data-lexum className="block group">
                <div className="flex items-start gap-2.5">
                  <span className="text-xs font-black text-gray-300 w-4 shrink-0 pt-0.5">{idx + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-gray-900 group-hover:text-brand-600 leading-snug line-clamp-2">{g.title}</p>
                    <p className="text-[11px] text-gray-400 mt-0.5">@{g.host_username} · {fmtCount(g.message_count || 0)} replies</p>
                  </div>
                </div>
              </a>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-gray-100 pt-5">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-gray-400 mb-3">Explore Topics</h3>
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.filter(c => c !== 'all').map(c => (
            <button
              key={c}
              onClick={() => { setCategory(c); setFilter('latest'); }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${category === c ? 'bg-brand-600 border-brand-600 text-white' : 'bg-gray-50 border-gray-200 text-gray-600 hover:border-brand-300'}`}
            >
              {(CATEGORY_META[c] && CATEGORY_META[c].label) || c}
            </button>
          ))}
        </div>
      </div>
    </aside>
  ) : null;

  return (
    <DiscussionsShell
      activeRoomId=""
      onNew={() => setShowCreate(true)}
      onHome={() => window.Lexum?.navigate('/discussions')}
      rightPanel={rightPanel}
    >
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-y-auto bg-[#f8fafc]">
        <div className="max-w-3xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 pb-24">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5 min-w-0">
              {!desktop && (
                <a href="/" data-lexum className="p-1.5 -ml-1 rounded-lg hover:bg-gray-200/60 text-gray-600" aria-label="Home">
                  <NavIcons.ArrowLeft className="w-5 h-5" />
                </a>
              )}
              <div>
                <h1 className="text-xl sm:text-2xl font-black text-gray-900 tracking-tight leading-none">Gists</h1>
                <p className="text-xs text-gray-500 mt-1">Ideas, stories, opinions and conversations from the community.</p>
              </div>
            </div>
            {currentUser && (
              <button
                onClick={() => setShowCreate(true)}
                className="h-9 px-4 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-lg transition-colors shrink-0"
              >
                Write a Gist
              </button>
            )}
          </div>

          {/* Search */}
          <div className="flex items-center gap-2 px-3.5 h-10 bg-white border border-gray-200 rounded-xl focus-within:border-brand-400 transition-colors mb-4">
            <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0 fill-none stroke-gray-400" strokeWidth="2"><path strokeLinecap="round" d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z" /></svg>
            <input
              type="text"
              placeholder="Search gists, topics and writers..."
              value={searchInput}
              onChange={e => handleSearch(e.target.value)}
              className="flex-1 min-w-0 h-full bg-transparent text-xs sm:text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none"
            />
            {searchInput && (
              <button onClick={() => handleSearch('')} className="text-gray-400 hover:text-gray-600" aria-label="Clear search">
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            )}
          </div>

          {/* Filter Tabs & Topic Strip: Dropdowns on mobile, horizontal tabs/chips on desktop */}
          {!query && !desktop && (
            <div className="grid grid-cols-2 gap-2 mb-4">
              <select
                value={filter}
                onChange={e => {
                  const v = e.target.value;
                  setFilter(v);
                  if (v === 'saved') setBookmarkIds(getGistBookmarks());
                }}
                aria-label="Filter Gists"
                className="h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-800 outline-none focus:border-brand-500"
              >
                {FEED_FILTERS.map(f => (
                  <option key={f.id} value={f.id}>{f.label}</option>
                ))}
              </select>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                aria-label="Select Topic"
                className="h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-800 outline-none focus:border-brand-500"
              >
                {CATEGORIES.map(cat => (
                  <option key={cat} value={cat}>{(CATEGORY_META[cat] && CATEGORY_META[cat].label) || cat}</option>
                ))}
              </select>
            </div>
          )}

          {!query && desktop && (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-2 mb-2 scrollbar-none">
                {FEED_FILTERS.map(f => (
                  <button
                    key={f.id}
                    onClick={() => {
                      setFilter(f.id);
                      if (f.id === 'saved') setBookmarkIds(getGistBookmarks());
                    }}
                    className={`flex-shrink-0 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${filter === f.id ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5 overflow-x-auto pb-2 mb-4 scrollbar-none">
                {CATEGORIES.map(cat => (
                  <button
                    key={cat}
                    onClick={() => setCategory(cat)}
                    className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${category === cat ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}
                  >
                    {(CATEGORY_META[cat] && CATEGORY_META[cat].label) || cat}
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Category Banner when a specific topic is selected */}
          {!query && category !== 'all' && (
            <div className="bg-white border border-gray-200 rounded-xl p-4 mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-gray-900">{activeCatMeta.label}</h2>
                <p className="text-xs text-gray-500 mt-0.5">{activeCatMeta.desc}</p>
              </div>
              {currentUser && (
                <button onClick={() => setShowCreate(true)} className="h-8 px-3 rounded-lg bg-brand-50 text-brand-700 text-xs font-bold hover:bg-brand-100 shrink-0">
                  Write in {activeCatMeta.label}
                </button>
              )}
            </div>
          )}

          {/* Gists List */}
          {loading ? (
            <div className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
              {[0, 1, 2, 3].map(i => (
                <div key={i} className="p-4 space-y-2">
                  <div className="h-3 bg-gray-100 rounded w-24 animate-pulse" />
                  <div className="h-4 bg-gray-100 rounded w-3/4 animate-pulse" />
                  <div className="h-3 bg-gray-100 rounded w-1/2 animate-pulse" />
                </div>
              ))}
            </div>
          ) : displayGists.length === 0 ? (
            <div className="bg-white border border-gray-200 rounded-xl py-16 px-4 text-center">
              <GistIcon className="w-10 h-10 text-gray-200 mx-auto mb-2" />
              <p className="text-sm font-bold text-gray-700">
                {query ? 'No matching Gists found' : filter === 'saved' ? 'No saved Gists yet' : 'No Gists here yet'}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {filter === 'saved' ? 'Bookmark any Gist to read it later.' : 'Be the first to publish a Gist in this topic.'}
              </p>
            </div>
          ) : (
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-200">
              {displayGists.map(gist => (
                <GistRow
                  key={gist.id}
                  gist={gist}
                  currentUser={currentUser}
                  bookmarked={bookmarkIds.includes(String(gist.id))}
                  onToggleBookmark={handleToggleBookmark}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {!desktop && <MobileNav />}

      {showCreate && (
        <WriteGistModal
          initialCategory={category}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); setRefreshKey(k => k + 1); }}
        />
      )}
    </DiscussionsShell>
  );
}
