import { DEFAULT_AVATAR } from '../../utils/defaultAvatar.js';
import { useState, useEffect, useRef } from 'react';
import { cn } from '../../utils/classNames';
import { apiFetch } from '../../config/api';
import { onLoudaUnread, refreshLoudaUnread, connectLoudaSocket, clearLoudaSession, provisionLoudaSession, refreshLoudaPresence } from '../../bridge/connector.js';
import NavIcons from '../../utils/navIcons';
import { LIVE_STREAMING_ENABLED } from '../../config/live';

export default function Sidebar() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem('sidebar-collapsed-v2');
      return saved === null ? true : JSON.parse(saved);
    } catch { return true; }
  });
  const [profile, setProfile] = useState(null);
  const [unread, setUnread] = useState(null);
  const [loudaUnread, setLoudaUnread] = useState(0);
  const [discUnread, setDiscUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState([]);
  const [showAccountSwitcher, setShowAccountSwitcher] = useState(false);
  const menuRef = useRef(null);
  const createMenuRef = useRef(null);

  useEffect(() => {
    const load = () => {
      let arr = [];
      try {
        const raw = JSON.parse(localStorage.getItem('textmobSavedAccounts') || '[]');
        if (Array.isArray(raw)) arr = raw;
      } catch { }
      setSavedAccounts(arr.map(a => ({ ...a, username: a.username?.toLowerCase(), profile_pic: a.profile_pic || '' })));
    };
    load();
    window.addEventListener('storage', load);
    return () => window.removeEventListener('storage', load);
  }, []);

  async function removeSavedAccount(username) {
    try {
      const next = savedAccounts.filter(a => a.username !== username);
      localStorage.setItem('textmobSavedAccounts', JSON.stringify(next));
      setSavedAccounts(next);
    } catch { }
  }

  async function switchAccount(username, password) {
    try {
      const res = await apiFetch('/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: username, password }),
      });
      const data = await res.json();
      if (!res.ok) { window.showNotification?.({ title: 'Login Failed', message: data.error, type: 'error' }); return; }
      localStorage.setItem('currentUser', data.user.username);
      clearLoudaSession(); // switching identity invalidates the linked Louda session
      provisionLoudaSession(); // auto-log in Louda as the new identity (background)
      window.__feedState = { activeTab: 'foryou', foryou: { posts: [], page: 1, hasMore: true, scrollY: 0 }, following: { posts: [], page: 1, hasMore: true, scrollY: 0 } };
      try {
        Object.keys(localStorage).filter(k => k.startsWith('tmob_cache_')).forEach(k => localStorage.removeItem(k));
      } catch { }
      window.location.href = '/';
    } catch (e) { window.showNotification?.({ title: 'Error', message: e.message, type: 'error' }); }
  }

  const currentUser = localStorage.getItem('currentUser');
  const isLoggedIn = !!currentUser && currentUser !== 'undefined';

  useEffect(() => {
    const user = localStorage.getItem('currentUser');
    if (!user) return;

    const fetchUnread = () => {
      apiFetch(`/ms-unread?username=${user}`, { cache: 'no-store' })
        .then(r => r.ok ? r.json() : { unreadCount: 0 })
        .then(setUnread)
        .catch(() => setUnread({ unreadCount: 0 }));
    };

    fetchUnread();
    const interval = setInterval(fetchUnread, 5000);

    // Louda unread via bridge: live socket events + slow reconcile (no more 5s REST poll)
    const offLouda = onLoudaUnread((count) => setLoudaUnread(count));
    refreshLoudaUnread().catch(() => {});
    connectLoudaSocket().catch(() => {});
    const reconcile = setInterval(() => refreshLoudaUnread().catch(() => {}), 45000);
    const onVis = () => {
      if (!document.hidden) {
        refreshLoudaUnread().catch(() => {});
        refreshLoudaPresence(); // stay online + heal dropped socket
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(interval);
      clearInterval(reconcile);
      document.removeEventListener('visibilitychange', onVis);
      offLouda();
    };
  }, []);

  useEffect(() => {
    const user = localStorage.getItem('currentUser');
    if (!user) return;
    apiFetch(`/profile/${user}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).then(setProfile).catch(() => setProfile({}));
  }, []);

  // Discussion unread badge: one fetch on mount + live socket deltas
  useEffect(() => {
    const user = localStorage.getItem('currentUser');
    if (!user) return;
    const fetchDisc = () => {
      apiFetch(`/api/discussions-unread?username=${encodeURIComponent(user)}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : { unreadCount: 0 }))
        .then(d => setDiscUnread(d?.unreadCount || 0))
        .catch(() => {});
    };
    fetchDisc();
    const reconcile = setInterval(() => { if (!document.hidden) fetchDisc(); }, 45000);
    const onVis = () => { if (!document.hidden) fetchDisc(); };
    document.addEventListener('visibilitychange', onVis);
    const sock = window.socket;
    const onUnread = ({ delta = 1 }) => setDiscUnread(n => n + (Number(delta) || 0));
    const onRead = () => fetchDisc();
    if (sock) {
      sock.on('discussion_unread', onUnread);
      sock.on('discussion_read', onRead);
    }
    return () => {
      clearInterval(reconcile);
      document.removeEventListener('visibilitychange', onVis);
      if (sock) {
        sock.off('discussion_unread', onUnread);
        sock.off('discussion_read', onRead);
      }
    };
  }, []);

  const currentPath = window.location.pathname;

  const navItems = [
    { Icon: NavIcons.Feed, label: 'Feed', badge: null, to: '/' },
    { Icon: NavIcons.Snaps, label: 'Snaps', badge: null, to: '/snaps' },
    { Icon: NavIcons.Search, label: 'Discover', badge: null, to: '/topsearch' },
    { Icon: NavIcons.Discussions, label: 'Gists', badge: discUnread || null, to: '/discussions' },
    ...(LIVE_STREAMING_ENABLED ? [{ Icon: NavIcons.Live, label: 'Go Live', badge: null, to: '/create-live' }] : []),

    { Icon: NavIcons.Messages, label: 'Messages', badge: loudaUnread || null, to: '/chats' },
    { Icon: NavIcons.Leaderboard, label: 'Hall of Fame', badge: null, to: '/halloffame' },
    { Icon: NavIcons.Wallet, label: 'Wallet', badge: null, to: '/wallet' },
    { Icon: NavIcons.Dots, label: 'More', badge: null, to: '/menu' },
  ];

  // Guest CTA sidebar
  if (!isLoggedIn) {
    return (
      <aside className="hidden md:flex flex-col h-screen sticky top-0 w-80 bg-white border-r border-gray-200">
        <div className="flex flex-col items-center justify-center h-full px-8 text-center">
          <div className="w-16 h-16 rounded-lg bg-brand-50 flex items-center justify-center mb-5">
            <svg viewBox="0 0 24 24" className="w-8 h-8 text-brand-600 fill-none stroke-current" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
            </svg>
          </div>
          <p className="text-lg font-bold text-gray-900 mb-2">Create a Textmob account</p>
          <p className="text-sm text-gray-500 mb-6 leading-relaxed">Join Africa's fastest growing social network. Post, go live, earn real money, and connect with millions.</p>
          <button
            onClick={() => window.Lexum?.navigate('/auth')}
            className="w-full py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold transition-all active:scale-[0.97]"
          >
            Create account
          </button>
          <p className="text-xs text-gray-400 mt-3">
            Already have an account?{' '}
            <button onClick={() => window.Lexum?.navigate('/auth')} className="text-brand-600 font-semibold hover:underline">Log in</button>
          </p>
        </div>
      </aside>
    );
  }

  if (!profile || unread === null) {
    return (
      <aside className={cn('hidden md:flex flex-col h-screen panel-solid border-r border-gray-200/50 overflow-y-auto', collapsed ? 'w-20' : 'w-64')}>
        <div className="p-4 space-y-3">
          <div className="w-10 h-10 rounded-full bg-gray-100 animate-pulse" />
          {!collapsed && <>
            <div className="h-3 bg-gray-100 rounded-full w-2/3 animate-pulse" />
            <div className="h-2.5 bg-gray-100 rounded-full w-1/2 animate-pulse" />
          </>}
        </div>
      </aside>
    );
  }

  const { profile_pic: pic = '', fullname: name = 'User', username = 'user' } = profile;

  const profileMenuItems = [
    { label: 'View profile', to: `/@${username}`, icon: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z' },
    { label: 'Edit profile', to: '/accountscenter', icon: 'M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z' },
    { label: 'Settings', to: '/accountscenter', icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z' },
  ];

  return (
    <>
      <aside className={cn('hidden md:flex flex-col h-screen tm-glass border-r border-gray-200/60 dark:border-white/10 overflow-y-auto sticky top-0 transition-[width] duration-300 z-30', collapsed ? 'w-20' : 'w-64')}>
        {/* Header */}
        <div className={cn('flex items-center px-4 pt-5 pb-3', collapsed ? 'justify-center' : 'justify-between')}>
          {!collapsed ? (
            <button
              onClick={() => window.Lexum?.navigate('/')}
              className="text-2xl font-black tracking-tight select-none active:scale-95 transition-transform text-brand-600 dark:text-brand-400"
            >
              textmob
            </button>
          ) : (
            <button
              onClick={() => window.Lexum?.navigate('/')}
              className="text-xl font-black tracking-tight select-none active:scale-95 transition-transform text-brand-600 dark:text-brand-400"
              title="textmob"
            >
              t
            </button>
          )}
          <button onClick={() => { const next = !collapsed; setCollapsed(next); try { localStorage.setItem('sidebar-collapsed-v2', JSON.stringify(next)); } catch { } }} className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-200/60 dark:hover:bg-white/10 hover:text-gray-700 dark:hover:text-white transition-colors" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d={collapsed ? 'M9 5l7 7-7 7' : 'M15 19l-7-7 7-7'} />
            </svg>
          </button>
        </div>

        {/* Profile dropdown */}
        <div className={cn('relative px-3 pb-4', collapsed ? 'flex justify-center' : '')}>
          <button onClick={() => setMenuOpen(v => !v)} className={cn('flex items-center gap-2 w-full rounded-lg px-2 py-2 hover:bg-gray-50 transition-colors', collapsed ? 'justify-center p-0 hover:bg-transparent' : '')}>
            <img src={pic} alt={name} className="w-10 h-10 rounded-full object-cover flex-shrink-0 border border-gray-200" loading="lazy" />
            {!collapsed && <>
              <div className="flex-1 min-w-0 text-left">
                <p className="text-sm font-bold text-gray-900 truncate leading-snug">{name}</p>
                <p className="text-xs text-gray-400 truncate">@{username}</p>
              </div>
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-gray-300 flex-shrink-0 fill-none stroke-current" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </>}
          </button>

          {menuOpen && (
            <div
              ref={menuRef}
              className="absolute left-2 right-2 top-[calc(100%-4px)] z-50 bg-white/95 border border-gray-200/50 rounded-lg overflow-hidden shadow-xl"
              role="menu"
            >
              {showAccountSwitcher ? (
                <>
                  <div className="border-b border-gray-100">
                    <button onClick={() => setShowAccountSwitcher(false)} className="flex items-center gap-2 w-full px-4 py-3 text-sm text-gray-600 hover:bg-gray-50 transition-colors">
                      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
                      <span className="font-semibold">Switch account</span>
                    </button>
                  </div>
                  {savedAccounts.map(acc => (
                    <div key={acc.username} className="flex items-center gap-3 w-full px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition-colors border-b border-gray-100 last:border-0">
                      <button onClick={() => switchAccount(acc.username, acc.password)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                        {acc.profile_pic ? (
                          <img src={acc.profile_pic} alt="" className="w-8 h-8 rounded-full object-cover flex-shrink-0 border border-gray-100" loading="lazy" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-brand-100 flex items-center justify-center text-brand-600 font-bold text-xs shrink-0">{acc.username.slice(0, 2).toUpperCase()}</div>
                        )}
                        <span className="font-semibold flex-1 truncate">@{acc.username}</span>
                        <span className="text-brand-600 text-xs font-bold">Switch</span>
                      </button>
                      <button
                        onClick={() => removeSavedAccount(acc.username)}
                        aria-label={`Remove ${acc.username}`}
                        className="w-5 h-5 flex-shrink-0 text-gray-300 hover:text-red-400 transition-colors"
                      >
                        <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                      </button>
                    </div>
                  ))}
                  {savedAccounts.length === 0 && <p className="px-4 py-3 text-xs text-gray-400">No saved accounts</p>}
                </>
              ) : (
                <>
                  <div className="px-4 py-3 border-b border-gray-200 flex items-center gap-2">
                    <img src={pic} alt={name} className="w-8 h-8 rounded-full object-cover" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900 truncate">{name}</p>
                      <p className="text-[11px] text-gray-400 truncate">@{username}</p>
                    </div>
                  </div>
                  {profileMenuItems.map(({ label, to, icon }) => (
                    <a href={to} data-lexum={true} role="menuitem" className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition-colors" onClick={() => setMenuOpen(false)} key={label}>
                      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current text-gray-400" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d={icon} /></svg>
                      {label}
                    </a>
                  ))}
                  <div className="border-t border-gray-100">
                    <button role="menuitem" onClick={() => { setShowAccountSwitcher(true); }} className="flex items-center gap-3 w-full px-4 py-3 text-sm text-gray-700 hover:bg-gray-50 transition-colors">
                      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current text-gray-400" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                      Switch account
                    </button>
                  </div>
                  <div className="border-t border-gray-200">
                    <button role="menuitem" onClick={() => { localStorage.removeItem('currentUser'); clearLoudaSession(); window.Lexum?.navigate('/auth'); }} className="flex items-center gap-3 w-full px-4 py-3 text-sm text-red-500 hover:bg-red-50 transition-colors">
                      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
                      Log out
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="mx-4 border-t border-gray-200 mb-2" />

        {/* Nav items */}
        <nav className="flex-1 px-3 space-y-1 overflow-y-auto">
          {navItems.map(({ Icon, label, badge, to }) => {
            const active = to === '/' ? currentPath === '/' : currentPath.startsWith(to);
            const handleNavClick = (e) => {
              if (to === '/snaps') {
                e.preventDefault();
                if (currentPath === '/' || currentPath === '/feed') {
                  window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: 'snaps' }));
                } else {
                  window.Lexum?.navigate('/?view=snaps');
                }
                return;
              }
              if (to === '/topsearch') {
                e.preventDefault();
                window.dispatchEvent(new CustomEvent('open-search-modal'));
                return;
              }
              if (to === '/' && (currentPath === '/' || currentPath === '/feed')) {
                e.preventDefault();
                window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: 'posts' }));
                window.dispatchEvent(new Event('textmob-feed-refresh'));
              }
            };
            return (
              <a
                href={to}
                data-lexum={to !== '/snaps' && to !== '/topsearch'}
                onClick={handleNavClick}
                className={cn(
                  'relative flex items-center gap-3 px-3 py-2.5 rounded-full text-sm font-medium transition-colors active:scale-95',
                  collapsed ? 'justify-center px-0 w-12 h-12 mx-auto' : '',
                  active ? 'bg-brand-600 text-white font-semibold' : 'text-gray-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-white/10 hover:text-gray-900 dark:hover:text-white'
                )}
                title={collapsed ? label : undefined}
                key={label}
              >
                <Icon className={cn('w-5 h-5 flex-shrink-0', active ? 'text-white' : 'text-gray-500 dark:text-slate-400')} />
                {!collapsed && <span className="flex-1 truncate">{label}</span>}
                {!collapsed && badge != null && badge > 0 && <span className="ml-auto text-[10px] font-bold bg-red-500 text-white rounded-full px-1.5 py-0.5 leading-none">{badge > 99 ? '99+' : badge}</span>}
                {collapsed && badge != null && badge > 0 && <span className="absolute right-2 top-2 w-2 h-2 bg-red-500 rounded-full" />}
              </a>
            );
          })}
        </nav>

        {/* Create Dropdown Menu */}
        <div className="relative px-3 py-2" ref={createMenuRef}>
          <button
            onClick={() => setCreateMenuOpen(prev => !prev)}
            className={cn(
              "w-full flex items-center justify-center gap-2 py-3 bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold rounded-full active:scale-[0.96] transition-all",
              collapsed ? "w-12 h-12 p-0 mx-auto rounded-full" : ""
            )}
            title={collapsed ? "Create" : undefined}
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
            {!collapsed && <span>Create</span>}
          </button>

          {createMenuOpen && (
            <div
              className={cn("absolute z-50 tm-glass-card rounded-2xl overflow-hidden w-48 bottom-full mb-2", collapsed ? "left-2" : "left-3 right-3")}
              style={{ animation: 'sheetSlideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)' }}
            >
              <button
                onClick={() => { setCreateMenuOpen(false); window.dispatchEvent(new CustomEvent('open-quick-compose')); }}
                className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-slate-200 hover:bg-gray-100/80 dark:hover:bg-white/10 transition-colors text-left font-semibold border-b border-gray-200/60 dark:border-white/10"
              >
                <NavIcons.Edit className="w-4 h-4 text-brand-500 flex-shrink-0" />
                <span>Create Post</span>
              </button>
              {LIVE_STREAMING_ENABLED && (
                <button
                  onClick={() => { setCreateMenuOpen(false); window.Lexum?.navigate('/create-live'); }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-slate-200 hover:bg-gray-100/80 dark:hover:bg-white/10 transition-colors text-left font-semibold border-b border-gray-200/60 dark:border-white/10"
                >
                  <NavIcons.Live className="w-4 h-4 text-red-500 flex-shrink-0" />
                  <span>Go Live</span>
                </button>
              )}
              <button
                onClick={() => {
                  setCreateMenuOpen(false);
                  if (currentPath === '/' || currentPath === '/feed') {
                    window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: 'snaps' }));
                  } else {
                    window.Lexum?.navigate('/?view=snaps');
                  }
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-slate-200 hover:bg-gray-100/80 dark:hover:bg-white/10 transition-colors text-left font-semibold border-b border-gray-200/60 dark:border-white/10"
              >
                <NavIcons.Snaps className="w-4 h-4 text-purple-500 flex-shrink-0" />
                <span>Snaps</span>
              </button>
              <button
                onClick={() => { setCreateMenuOpen(false); window.Lexum?.navigate('/discussions'); }}
                className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-slate-200 hover:bg-gray-100/80 dark:hover:bg-white/10 transition-colors text-left font-semibold"
              >
                <NavIcons.Discussions className="w-4 h-4 text-brand-500 flex-shrink-0" />
                <span>Gists</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-4 border-t border-gray-200 mt-auto">
          {collapsed ? (
            <div className="flex justify-center"><span className="text-[10px] text-gray-300 font-bold">TM</span></div>
          ) : (
            <div className="text-center space-y-1">
              <p className="text-[11px] font-semibold text-gray-400">Textmob © {new Date().getFullYear()}</p>
              <div className="flex justify-center gap-3">
                {[
                  { label: 'About', href: '/about.html' },
                  { label: 'Privacy', href: '/privacy.html' },
                  { label: 'Terms', href: '/terms.html' }
                ].map(l => (
                  <a href={l.href} data-no-lexum="true" className="text-[11px] text-gray-400 hover:text-gray-600 transition-colors" key={l.label}>
                    {l.label}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
