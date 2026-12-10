import { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../../config/api';
import { DEFAULT_AVATAR } from '../../utils/defaultAvatar.js';
import { VerifiedBadge } from '../../components/ui/VerifiedBadge';

function isOrganisation(person) {
  return String(person?.profile_type || '').toLowerCase() === 'organisation';
}

function ConnectionRow({ person, connected, onAction, busy }) {
  const name = person?.username || '';
  const full = person?.fullname || name;
  const org = isOrganisation(person);
  const label = org ? (connected ? 'Following' : 'Follow') : (connected ? 'Friends' : 'Add Friend');

  return (
    <div className="flex items-center gap-3 p-4 rounded-2xl tm-glass-card hover:border-brand-300 dark:hover:border-brand-500/40 transition-all">
      {person?.profile_pic ? (
        <img src={person.profile_pic} alt={full} className="w-11 h-11 rounded-full object-cover flex-shrink-0 border border-gray-200/70 dark:border-white/15" />
      ) : (
        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-brand-500 to-indigo-600 flex items-center justify-center text-white text-sm font-bold flex-shrink-0">
          {(full || '?')[0].toUpperCase()}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <a href={`/@${name}`} data-lexum className="text-sm font-bold text-gray-900 dark:text-slate-100 hover:text-brand-600 truncate flex items-center gap-1">
          <span className="truncate">{full}</span>
          {person?.verified && <VerifiedBadge className="w-3.5 h-3.5 flex-shrink-0" />}
        </a>
        <p className="text-xs text-gray-400 dark:text-slate-400 truncate">
          @{name}{org ? ' · Organisation' : ''}
        </p>
      </div>
      <button
        onClick={() => onAction(person)}
        disabled={busy}
        className={`px-4 py-2 rounded-full text-xs font-bold transition-all active:scale-95 disabled:opacity-50 tm-no-shadow ${
          connected
            ? 'bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-slate-200 hover:bg-red-50 hover:text-red-500'
            : 'bg-brand-600 text-white hover:bg-brand-700'
        }`}
      >
        {busy ? '…' : label}
      </button>
    </div>
  );
}

export default function ConnectionsContent() {
  const [tab, setTab] = useState('followers');
  const [profile, setProfile] = useState(null);
  const [followers, setFollowers] = useState([]);
  const [friends, setFriends] = useState([]);
  const [following, setFollowing] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [people, setPeople] = useState({});
  const [busyUser, setBusyUser] = useState('');
  const [loading, setLoading] = useState(true);
  const username = localStorage.getItem('currentUser') || '';

  useEffect(() => {
    if (!username) {
      window.Lexum ? window.Lexum.navigate('/auth') : (window.location.href = '/auth');
    }
  }, [username]);

  useEffect(() => {
    if (!username) return;
    let active = true;

    async function load() {
      const [profResult, suggResult] = await Promise.allSettled([
        apiFetch(`/profile/${encodeURIComponent(username)}`).then(r => r.ok ? r.json() : null),
        apiFetch(`/get-suggestions-feed?username=${encodeURIComponent(username)}`).then(r => r.ok ? r.json() : []),
      ]);

      if (!active) return;

      const p = profResult.status === 'fulfilled' ? profResult.value : null;
      const sugg = suggResult.status === 'fulfilled' && Array.isArray(suggResult.value) ? suggResult.value : [];
      const nextFollowers = Array.isArray(p?.followers) ? p.followers : [];
      const nextFriends = Array.isArray(p?.friends) ? p.friends : [];
      const nextFollowing = Array.isArray(p?.following) ? p.following : [];

      setProfile(p);
      setFollowers(nextFollowers);
      setFriends(nextFriends);
      setFollowing(nextFollowing);
      setSuggestions(sugg);

      // Resolve every connection + suggestion into a full profile card. One
      // batch request keeps a long followers list cheap.
      const names = [...new Set([
        ...nextFollowers,
        ...nextFriends,
        ...nextFollowing,
        ...sugg.map(s => s && s.username),
      ].filter(Boolean))].slice(0, 100);

      if (names.length) {
        try {
          const res = await apiFetch(`/get-profiles?usernames=${encodeURIComponent(names.join(','))}`);
          const list = res.ok ? await res.json() : [];
          if (!active) return;
          const map = {};
          (Array.isArray(list) ? list : []).forEach(item => {
            if (item && item.username) map[item.username] = item;
          });
          // Suggestions carry their own pic/name as a useful fallback.
          sugg.forEach(item => {
            if (!item || !item.username) return;
            map[item.username] = { ...item, ...(map[item.username] || {}) };
          });
          setPeople(map);
        } catch (err) {
          console.error('Connections profiles:', err);
        }
      }

      if (active) setLoading(false);
    }

    load();
    return () => { active = false; };
  }, [username]);

  const isOrgAccount = String(profile?.profile_type || '').toLowerCase() !== 'individual';

  const tabs = useMemo(() => {
    if (isOrgAccount) {
      return [
        { key: 'followers', label: 'Followers', count: followers.length },
        { key: 'following', label: 'Following', count: following.length },
        { key: 'suggestions', label: 'Discover', count: suggestions.length },
      ];
    }
    return [
      { key: 'followers', label: 'Friends', count: friends.length },
      { key: 'following', label: 'Following', count: following.length },
      { key: 'suggestions', label: 'Discover', count: suggestions.length },
    ];
  }, [isOrgAccount, followers.length, friends.length, following.length, suggestions.length]);

  // If an account changes type while this page is open, keep the active tab valid.
  useEffect(() => {
    if (!tabs.some(t => t.key === tab)) setTab(tabs[0]?.key || 'followers');
  }, [tabs, tab]);

  const names = tab === 'suggestions'
    ? suggestions.map(s => s && s.username).filter(Boolean)
    : tab === 'following'
      ? following
      : isOrgAccount
        ? followers
        : friends;

  const folder = tab === 'following' ? 'following' : (isOrgAccount ? 'followers' : 'friends');
  const list = names.map(name => ({ ...(people[name] || {}), username: name }));

  async function handleAction(person) {
    const name = person?.username;
    if (!name || name === username || busyUser) return;

    const org = isOrganisation(person);
    const connected = org
      ? following.includes(name)
      : (friends.includes(name) || following.includes(name));
    const endpoint = org ? '/follow' : '/friend';
    const action = org
      ? (connected ? 'unfollow' : 'follow')
      : (connected ? 'unfriend' : 'friend');

    setBusyUser(name);
    try {
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, currentUsername: username, action }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Action failed');
      }

      if (org) {
        setFollowing(prev => connected ? prev.filter(u => u !== name) : [...prev, name]);
        if (connected) setFollowers(prev => prev.filter(u => u !== name));
      } else {
        setFriends(prev => connected ? prev.filter(u => u !== name) : [...prev, name]);
        if (connected) setFollowers(prev => prev.filter(u => u !== name));
      }
      setSuggestions(prev => prev.filter(s => s && s.username !== name));
    } catch (err) {
      console.error('Connections action:', err);
      window.showNotification?.({ title: 'Connection failed', message: err.message, type: 'error' });
    } finally {
      setBusyUser('');
    }
  }

  const emptyText = tab === 'suggestions'
    ? 'No new suggestions right now'
    : tab === 'following'
      ? 'Not following anyone yet'
      : isOrgAccount ? 'No followers yet' : 'No friends yet';

  if (loading) {
    return <div className="p-6 space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-16 bg-gray-50 dark:bg-white/5 rounded-2xl animate-pulse" />)}</div>;
  }

  return (
    <div className="min-h-full">
      <div className="hidden md:flex sticky top-0 z-30 tm-glass border-b border-gray-200/60 dark:border-white/10 px-8 h-16 items-center">
        <h1 className="text-xl font-extrabold tracking-tight text-gray-900 dark:text-slate-100">Connections</h1>
      </div>
      <div className="border-b border-gray-200/60 dark:border-white/10 tm-glass flex px-3 md:px-8">
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`flex-1 py-3 text-sm font-bold text-center transition-colors relative tm-no-shadow ${tab === t.key ? 'text-brand-600 dark:text-brand-400' : 'text-gray-400 hover:text-gray-700 dark:hover:text-slate-200'}`}>
            {t.label} <span className="text-xs ml-1 opacity-60">{t.count}</span>
            {tab === t.key && <div className="absolute bottom-0 left-1/4 right-1/4 h-0.5 bg-brand-600 rounded-full" />}
          </button>
        ))}
      </div>
      <div className="max-w-5xl mx-auto p-4 lg:p-8 grid grid-cols-1 md:grid-cols-2 gap-3 lg:gap-4">
        {list.length === 0 ? (
          <div className="md:col-span-2 rounded-3xl border border-dashed border-gray-300/70 dark:border-white/15 tm-glass-card text-center py-20">
            <p className="text-sm font-bold text-gray-900 dark:text-slate-100">{emptyText}</p>
            <p className="text-xs text-gray-400 mt-1">
              {tab === 'suggestions' ? 'Check back after you connect with a few people' : 'Start connecting with people'}
            </p>
          </div>
        ) : list.map((person, i) => {
          const name = person.username || '';
          const org = isOrganisation(person);
          const connected = org
            ? following.includes(name)
            : (friends.includes(name) || following.includes(name));
          return (
            <ConnectionRow
              key={name || i}
              person={person}
              connected={connected}
              busy={busyUser === name}
              onAction={handleAction}
            />
          );
        })}
      </div>
      <p className="sr-only">Viewing {folder}</p>
    </div>
  );
}
