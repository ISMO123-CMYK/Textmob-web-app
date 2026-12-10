import { useState, useEffect, useCallback } from 'react';
import { apiFetch } from '../../config/api';
import HomeFeed from './HomeFeed';
import NavIcons from '../../utils/navIcons';

const SAVED_KEY = 'textmob_saved_posts';

function getSavedIds() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    return Array.isArray(saved) ? saved.map(String) : [];
  } catch { return []; }
}

export default function SavedPostsFeed() {
  const [posts, setPosts] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchSaved = useCallback(() => {
    const ids = getSavedIds();
    if (ids.length === 0) { setPosts([]); setLoading(false); return; }
    apiFetch('/get-posts-by-ids', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    })
      .then(r => r.ok ? r.json() : [])
      .then(data => { setPosts(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(() => { setPosts([]); setLoading(false); });
  }, []);

  useEffect(() => {
    fetchSaved();
    const onChanged = (e) => {
      const id = e?.detail?.id;
      const saved = e?.detail?.saved;
      if (id && saved === false) {
        setPosts(prev => Array.isArray(prev) ? prev.filter(p => String(p.id) !== String(id)) : prev);
      } else {
        fetchSaved();
      }
    };
    window.addEventListener('saved-posts-changed', onChanged);
    return () => window.removeEventListener('saved-posts-changed', onChanged);
  }, [fetchSaved]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-7 h-7 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!posts || posts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-center px-4">
        <NavIcons.Saved className="w-12 h-12 text-gray-300 dark:text-slate-600" />
        <p className="text-sm text-gray-600 dark:text-slate-300 font-bold">No saved posts yet</p>
        <p className="text-xs text-gray-400 dark:text-slate-400">Tap the bookmark icon on any post or snap to save it here</p>
      </div>
    );
  }

  return (
    <div className="py-3">
      <HomeFeed propPosts={posts} desktopLayout />
    </div>
  );
}
