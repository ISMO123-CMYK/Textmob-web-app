import { useState, useEffect } from 'react';
import { onLoudaUnread, refreshLoudaUnread, connectLoudaSocket, refreshLoudaPresence } from '../../bridge/connector.js';
import { apiFetch } from '../../config/api';
import { cn } from '../../utils/classNames';
import NavIcons from '../../utils/navIcons';
import { LIVE_STREAMING_ENABLED } from '../../config/live';

const FEED_MODES = [
  { key: 'foryou', label: 'For You' },
  { key: 'following', label: 'Following' },
  { key: 'trending', label: 'Trending' },
];

function Badge({ count, className = '' }) {
  if (!count) return null;
  return (
    <span className={cn('absolute flex items-center justify-center min-w-[16px] h-4 px-1 bg-red-500 text-white text-[9px] font-black rounded-full ring-2 ring-white dark:ring-slate-900', className)}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

export default function MobileNav() {
  const [showCreate, setShowCreate] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loudaUnread, setLoudaUnread] = useState(0);
  const [discUnread, setDiscUnread] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [profile, setProfile] = useState(null);
  const [feedMode, setFeedMode] = useState(() => window.__feedState?.activeTab || 'foryou');
  const [activeView, setActiveView] = useState(() => {
    if (window.location.pathname.startsWith('/snaps')) return 'snaps';
    try {
      return new URLSearchParams(window.location.search).get('view') === 'snaps' ? 'snaps' : 'posts';
    } catch { return 'posts'; }
  });
  const [currentPath, setCurrentPath] = useState(window.location.pathname);
  const currentUser = localStorage.getItem('currentUser');
  const isLoggedIn = !!currentUser && currentUser !== 'undefined';

  // Keep path + active home view in sync without remounting
  useEffect(() => {
    const update = () => { setCurrentPath(window.location.pathname); setMenuOpen(false); };
    const onView = (e) => {
      if (e?.detail === 'posts' || e?.detail === 'snaps') {
        setActiveView(e.detail);
        setMenuOpen(false);
      }
    };
    const onMode = (e) => {
      if (e?.detail) {
        setFeedMode(e.detail);
        setMenuOpen(false);
      }
    };
    window.addEventListener('popstate', update);
    window.addEventListener('textmob-switch-view', onView);
    window.addEventListener('textmob-feed-mode', onMode);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener('textmob-switch-view', onView);
      window.removeEventListener('textmob-feed-mode', onMode);
    };
  }, []);

  useEffect(() => {
    if (!currentUser) return;

    // Louda unread via bridge: live socket events + slow reconcile
    const offLouda = onLoudaUnread((count) => setLoudaUnread(count));
    refreshLoudaUnread().catch(() => {});
    connectLoudaSocket().catch(() => {});
    const reconcile = setInterval(() => refreshLoudaUnread().catch(() => {}), 45000);
    const onVis = () => {
      if (!document.hidden) {
        refreshLoudaUnread().catch(() => {});
        refreshLoudaPresence();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(reconcile);
      document.removeEventListener('visibilitychange', onVis);
      offLouda();
    };
  }, [currentUser]);

  // Profile (for the expanded menu header)
  useEffect(() => {
    if (!currentUser) return;
    apiFetch(`/profile/${encodeURIComponent(currentUser)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data) return;
        setProfile(data);
        if (data.profile_pic) localStorage.setItem('cached_profile_pic', data.profile_pic);
      })
      .catch(() => {});
  }, [currentUser]);

  // Notifications badge (shown on the menu button + activity row)
  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    async function poll() {
      try {
        const res = await apiFetch(`/get-notifications?username=${encodeURIComponent(currentUser)}`);
        if (!res.ok || !active) return;
        const list = await res.json();
        setUnreadNotifications(Array.isArray(list) ? list.filter(n => !n.read).length : 0);
      } catch {}
    }
    poll();
    const interval = setInterval(() => { if (!document.hidden) poll(); }, 12000);
    return () => { active = false; clearInterval(interval); };
  }, [currentUser]);

  // Discussions unread badge
  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    const fetchDisc = () => {
      apiFetch(`/api/discussions-unread?username=${encodeURIComponent(currentUser)}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : { unreadCount: 0 }))
        .then(d => { if (active) setDiscUnread(d?.unreadCount || 0); })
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
      active = false;
      clearInterval(reconcile);
      document.removeEventListener('visibilitychange', onVis);
      if (sock) {
        sock.off('discussion_unread', onUnread);
        sock.off('discussion_read', onRead);
      }
    };
  }, [currentUser]);

  useEffect(() => {
    if (!menuOpen && !showCreate) return;
    const handler = (e) => { if (e.key === 'Escape') { setMenuOpen(false); setShowCreate(false); } };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [menuOpen, showCreate]);

  // Lock the page behind the expanded menu / create sheet
  useEffect(() => {
    if (!menuOpen && !showCreate) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [menuOpen, showCreate]);

  const go = (to) => {
    setMenuOpen(false);
    window.Lexum?.navigate(to);
  };

  const openSearch = () => {
    setMenuOpen(false);
    window.dispatchEvent(new CustomEvent('open-search-modal'));
  };

  const openActivity = () => {
    setMenuOpen(false);
    window.dispatchEvent(new CustomEvent('open-activity-drawer'));
  };

  const goProfile = () => {
    const name = profile?.username || currentUser;
    if (!name) return;
    setMenuOpen(false);
    window.Lexum?.navigate(`/@${name}`);
  };

  const switchView = (view) => {
    setMenuOpen(false);
    if (currentPath === '/' || currentPath === '/feed') {
      window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: view }));
    } else {
      window.Lexum?.navigate(view === 'snaps' ? '/?view=snaps' : '/');
    }
  };

  const switchFeedMode = (mode) => {
    if (mode === 'following' && !isLoggedIn) return;
    setFeedMode(mode);
    if (window.__feedState) window.__feedState.activeTab = mode;
    setMenuOpen(false);
    if (currentPath === '/' || currentPath === '/feed') {
      window.dispatchEvent(new CustomEvent('textmob-feed-mode', { detail: mode }));
    } else {
      window.Lexum?.navigate('/');
    }
  };

  const openCreate = () => {
    if (!isLoggedIn) { window.showAuthPrompt?.('Create an account to get started'); window.Lexum?.navigate('/auth'); return; }
    setMenuOpen(false);
    setShowCreate(true);
  };

  const openSnapCreator = () => {
    setShowCreate(false);
    if (!isLoggedIn) {
      if (window.showAuthPrompt) window.showAuthPrompt('Log in to create snaps');
      if (window.Lexum && window.Lexum.navigate) window.Lexum.navigate('/auth');
      return;
    }

    const path = window.location.pathname;
    const isHomeOrSnaps = path === '/' || path === '/feed' || path.indexOf('/snaps') === 0;
    if (isHomeOrSnaps) {
      window.dispatchEvent(new CustomEvent('textmob-open-create-snap'));
      return;
    }

    if (window.Lexum && window.Lexum.navigate) {
      window.Lexum.navigate('/?view=snaps&createSnap=1');
    } else {
      window.location.href = '/?view=snaps&createSnap=1';
    }
  };

  const openFeedSettings = () => {
    setMenuOpen(false);
    const onHome = currentPath === '/' || currentPath === '/feed';
    if (onHome && activeView !== 'posts') {
      window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: 'posts' }));
    } else if (!onHome) {
      switchView('posts');
    }
    // Let HomeFeed mount before asking it to open its preferences panel
    setTimeout(() => window.dispatchEvent(new CustomEvent('textmob-feed-settings-open')), 90);
  };

  const handleFeedNav = () => {
    if (currentPath === '/' || currentPath === '/feed') {
      setMenuOpen(false);
      window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: 'posts' }));
      window.dispatchEvent(new Event('textmob-feed-refresh'));
      return;
    }
    go('/');
  };

  const handleSnapsNav = () => {
    if (currentPath === '/' || currentPath === '/feed') {
      setMenuOpen(false);
      window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: 'snaps' }));
      return;
    }
    if (currentPath.startsWith('/snaps')) {
      setMenuOpen(false);
      return;
    }
    go('/?view=snaps');
  };

  const createItems = [
    { label: 'Post', sub: "Share what's on your mind", icon: NavIcons.Edit, to: '/make-post', live: false },
    { label: 'Snap', sub: 'Capture a moment', icon: NavIcons.Snaps, to: '/snaps', live: false },
    ...(LIVE_STREAMING_ENABLED ? [{ label: 'Go Live', sub: 'Broadcast to your people', icon: NavIcons.Live, to: '/create-live', live: true }] : []),
  ];

  const exploreItems = [
    { label: 'Gists', Icon: NavIcons.Discussions, badge: discUnread, action: () => go('/discussions') },
    { label: 'Fame', Icon: NavIcons.Leaderboard, action: () => go('/halloffame') },
    { label: 'Wallet', Icon: NavIcons.Wallet, action: () => go('/wallet') },
    { label: 'Saved', Icon: NavIcons.Saved, action: () => go('/saved') },
    ...(LIVE_STREAMING_ENABLED ? [{ label: 'Go Live', Icon: NavIcons.Live, action: () => go('/create-live'), accent: true }] : []),
    { label: 'Discover', Icon: NavIcons.Search, action: () => go('/topsearch') },
    { label: 'More', Icon: NavIcons.Dots, action: () => go('/menu') },
    { label: 'About', Icon: NavIcons.Info, action: () => go('/about') },
  ];

  const isHomePath = currentPath === '/' || currentPath === '/feed' || currentPath.startsWith('/snaps');
  const feedActive = isHomePath && activeView === 'posts';
  const snapsActive = isHomePath && activeView === 'snaps';
  const menuActive = menuOpen || (!isHomePath && !currentPath.startsWith('/chats'));

  if (!isLoggedIn) {
    return (
      <>
        <div className="h-24 md:hidden" />
        <footer className="md:hidden fixed inset-x-0 bottom-0 z-40 pointer-events-none">
          <div className="mx-auto w-full max-w-md px-3 pb-[max(10px,env(safe-area-inset-bottom))]">
            <div className="pointer-events-auto flex items-center h-16 px-2 rounded-[26px] border border-white/60 dark:border-white/10 bg-white/85 dark:bg-slate-900/85 backdrop-blur-2xl shadow-[0_18px_50px_-12px_rgba(15,23,42,0.35)]">
              <button onClick={() => go('/')} className="flex-1 h-full flex flex-col items-center justify-center gap-0.5 active:scale-90 transition-transform" aria-label="Feed">
                <NavIcons.Feed className="w-[22px] h-[22px] text-gray-400" />
                <span className="text-[9px] font-bold text-gray-400">Feed</span>
              </button>
              <button onClick={openSearch} className="flex-1 h-full flex flex-col items-center justify-center gap-0.5 active:scale-90 transition-transform" aria-label="Search">
                <NavIcons.Search className="w-[22px] h-[22px] text-gray-400" />
                <span className="text-[9px] font-bold text-gray-400">Search</span>
              </button>
              <div className="flex-1 flex items-center justify-center relative -mt-6">
                <button onClick={openCreate} aria-label="Create" className="w-14 h-14 rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center ring-[5px] ring-white dark:ring-slate-900 shadow-[0_10px_24px_-6px_rgba(43,62,232,0.6)] active:scale-90 transition-transform">
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" />
                  </svg>
                </button>
              </div>
              <button onClick={() => go('/?view=snaps')} className="flex-1 h-full flex flex-col items-center justify-center gap-0.5 active:scale-90 transition-transform" aria-label="Snaps">
                <NavIcons.Snaps className="w-[22px] h-[22px] text-gray-400" />
                <span className="text-[9px] font-bold text-gray-400">Snaps</span>
              </button>
              <button onClick={() => go('/auth')} className="flex-1 h-full flex flex-col items-center justify-center gap-0.5 active:scale-90 transition-transform" aria-label="Log in">
                <NavIcons.User className="w-[22px] h-[22px] text-gray-400" />
                <span className="text-[9px] font-bold text-gray-400">Log in</span>
              </button>
            </div>
          </div>
        </footer>
      </>
    );
  }

  const profilePic = profile?.profile_pic || localStorage.getItem('cached_profile_pic') || 'https://res.cloudinary.com/dtln8gnxh/image/upload/v1789326672/profile-pictures/hjpbzboieesk1jfb6jrh.png';

  const barItem = (item) => {
    const active = item.active;
    return (
      <button
        key={item.label}
        onClick={item.onClick}
        aria-label={item.label}
        className="flex-1 h-full flex flex-col items-center justify-center gap-0.5 relative active:scale-90 transition-transform"
      >
        {active && <span className="absolute top-1.5 w-9 h-7 rounded-full bg-brand-600/10 dark:bg-brand-500/25" />}
        <item.Icon className={cn('w-[22px] h-[22px] relative z-10 transition-colors', active ? 'text-brand-600 dark:text-brand-400' : 'text-gray-400 dark:text-slate-400')} />
        <span className={cn('text-[9px] font-bold tracking-tight relative z-10 transition-colors', active ? 'text-brand-600 dark:text-brand-400' : 'text-gray-400 dark:text-slate-400')}>{item.label}</span>
        {item.badge > 0 && <Badge count={item.badge} className="top-1.5 right-3" />}
      </button>
    );
  };

  return (
    <>
      <div className="h-24 md:hidden" />

      {/* Expanded menu backdrop */}
      {menuOpen && (
        <div
          className="md:hidden fixed inset-0 z-[45] bg-slate-950/35 backdrop-blur-[2px]"
          style={{ animation: 'tmNavFadeIn .18s ease-out' }}
          onClick={() => setMenuOpen(false)}
        />
      )}

      <footer className="md:hidden fixed bottom-0 left-0 right-0 z-[46] pointer-events-none">
        <div className="mx-auto w-full max-w-md px-3 pb-[max(10px,env(safe-area-inset-bottom))]">

          {/* Collapsible full menu */}
          {menuOpen && (
            <div
              className="pointer-events-auto mb-2.5 rounded-[28px] border border-white/60 dark:border-white/10 bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl shadow-[0_24px_70px_-16px_rgba(15,23,42,0.45)] overflow-hidden"
              style={{ animation: 'tmNavExpand .24s cubic-bezier(.22,.68,0,1)' }}
            >
              <div className="max-h-[68vh] overflow-y-auto tm-no-scrollbar">
                {/* Profile + quick actions */}
                <div className="flex items-center gap-2 px-4 pt-4 pb-3">
                  <button onClick={goProfile} className="flex items-center gap-2.5 min-w-0 flex-1 text-left active:scale-[0.98] transition-transform">
                    <img src={profilePic} alt="" className="w-10 h-10 rounded-full object-cover ring-2 ring-white dark:ring-white/20 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-gray-900 dark:text-slate-100 truncate">{profile?.fullname || 'You'}</p>
                      <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate">@{profile?.username || currentUser}</p>
                    </div>
                  </button>
                  <button onClick={openActivity} aria-label="Notifications" className="relative w-10 h-10 rounded-full bg-gray-100/80 dark:bg-white/10 flex items-center justify-center text-gray-600 dark:text-slate-300 active:scale-90 transition-transform">
                    <NavIcons.Bell className="w-5 h-5" />
                    <Badge count={unreadNotifications} className="-top-0.5 -right-0.5" />
                  </button>
                  <button onClick={() => go('/accountscenter')} aria-label="Account Center" className="w-10 h-10 rounded-full bg-gray-100/80 dark:bg-white/10 flex items-center justify-center text-gray-600 dark:text-slate-300 active:scale-90 transition-transform">
                    <NavIcons.Cog className="w-5 h-5" />
                  </button>
                </div>

                {/* Search */}
                <button onClick={openSearch} className="mx-4 mb-3 flex items-center gap-2.5 w-[calc(100%-2rem)] h-10 px-3.5 rounded-full bg-gray-100/80 dark:bg-white/10 text-gray-500 dark:text-slate-400 active:scale-[0.99] transition-transform">
                  <NavIcons.Search className="w-4 h-4" />
                  <span className="text-xs font-semibold">Search Textmob</span>
                </button>

                {/* Feed modes (moved from the old tab bar) */}
                <div className="px-4 pb-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-gray-400 dark:text-slate-500">Feed</p>
                    <button
                      onClick={openFeedSettings}
                      className="flex items-center gap-1 text-[10px] font-bold text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200 active:scale-95 transition-colors"
                    >
                      <NavIcons.Cog className="w-3.5 h-3.5" />
                      Preferences
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    {FEED_MODES.map(mode => {
                      const hidden = mode.key === 'following' && !isLoggedIn;
                      if (hidden) return null;
                      const active = feedMode === mode.key;
                      return (
                        <button
                          key={mode.key}
                          onClick={() => switchFeedMode(mode.key)}
                          className={cn(
                            'flex-1 h-8 rounded-full text-[11px] font-bold transition-colors active:scale-95',
                            active
                              ? 'bg-brand-600 text-white'
                              : 'bg-gray-100/80 dark:bg-white/10 text-gray-600 dark:text-slate-300'
                          )}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Explore grid */}
                <div className="px-3 pb-1">
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-gray-400 dark:text-slate-500 px-1 mb-1.5">Explore</p>
                  <div className="grid grid-cols-4 gap-1">
                    {exploreItems.map(item => (
                      <button
                        key={item.label}
                        onClick={item.action}
                        className="relative flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-2xl text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-white/10 active:scale-95 transition-all"
                      >
                        <item.Icon className={cn('w-5 h-5', item.accent ? 'text-red-500' : 'text-gray-500 dark:text-slate-400')} />
                        <span className="text-[10px] font-semibold leading-none">{item.label}</span>
                        {item.badge > 0 && <Badge count={item.badge} className="top-1 right-2.5" />}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Create shortcuts */}
                <div className="px-4 pt-2 pb-4">
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-gray-400 dark:text-slate-500 mb-2">Create</p>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => { setMenuOpen(false); window.dispatchEvent(new CustomEvent('open-quick-compose')); }}
                      className="flex items-center justify-center gap-1.5 h-10 rounded-2xl bg-gray-100/80 dark:bg-white/10 text-xs font-bold text-gray-700 dark:text-slate-200 active:scale-95 transition-transform"
                    >
                      <NavIcons.Edit className="w-4 h-4 text-brand-600" /> Post
                    </button>
                    <button
                      onClick={() => switchView('snaps')}
                      className="flex items-center justify-center gap-1.5 h-10 rounded-2xl bg-gray-100/80 dark:bg-white/10 text-xs font-bold text-gray-700 dark:text-slate-200 active:scale-95 transition-transform"
                    >
                      <NavIcons.Snaps className="w-4 h-4 text-brand-600" /> Snap
                    </button>
                    {LIVE_STREAMING_ENABLED ? (
                      <button
                        onClick={() => go('/create-live')}
                        className="flex items-center justify-center gap-1.5 h-10 rounded-2xl bg-gray-100/80 dark:bg-white/10 text-xs font-bold text-gray-700 dark:text-slate-200 active:scale-95 transition-transform"
                      >
                        <NavIcons.Live className="w-4 h-4 text-red-500" /> Live
                      </button>
                    ) : (
                      <button
                        onClick={() => go('/discussions')}
                        className="flex items-center justify-center gap-1.5 h-10 rounded-2xl bg-gray-100/80 dark:bg-white/10 text-xs font-bold text-gray-700 dark:text-slate-200 active:scale-95 transition-transform"
                      >
                        <NavIcons.Discussions className="w-4 h-4 text-brand-600" /> Gist
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Collapsed floating bar */}
          <div className="pointer-events-auto relative flex items-center h-16 px-1.5 rounded-[26px] border border-white/60 dark:border-white/10 bg-white/85 dark:bg-slate-900/85 backdrop-blur-2xl shadow-[0_18px_50px_-12px_rgba(15,23,42,0.35)]">
            {barItem({ label: 'Feed', Icon: NavIcons.Feed, active: feedActive, onClick: handleFeedNav })}
            {barItem({ label: 'Snaps', Icon: NavIcons.Snaps, active: snapsActive, onClick: handleSnapsNav })}

            {/* Center create button (drops into the bar while the menu is open) */}
            <div className={cn('flex-1 flex items-center justify-center relative transition-all duration-200', menuOpen ? '' : '-mt-7')}>
              <button
                onClick={openCreate}
                aria-label="Create"
                className="w-14 h-14 rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center ring-[5px] ring-white/90 dark:ring-slate-900 shadow-[0_10px_24px_-6px_rgba(43,62,232,0.65)] active:scale-90 transition-transform"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" />
                </svg>
              </button>
            </div>

            {barItem({ label: 'Messages', Icon: NavIcons.Messages, active: currentPath.startsWith('/chats'), badge: loudaUnread, onClick: () => go('/chats') })}

            {/* Menu / collapse toggle */}
            <button
              onClick={() => {
                if (!menuOpen) setFeedMode(window.__feedState?.activeTab || feedMode);
                setMenuOpen(o => !o);
              }}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              className="flex-1 h-full flex flex-col items-center justify-center gap-0.5 relative active:scale-90 transition-transform"
            >
              {menuActive && <span className="absolute top-1.5 w-9 h-7 rounded-full bg-brand-600/10 dark:bg-brand-500/25" />}
              {menuOpen ? (
                <svg className="w-[22px] h-[22px] relative z-10 text-brand-600 dark:text-brand-400" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              ) : (
                <svg className={cn('w-[22px] h-[22px] relative z-10', menuActive ? 'text-brand-600 dark:text-brand-400' : 'text-gray-400 dark:text-slate-400')} fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <rect x="4" y="4" width="6" height="6" rx="1.6" />
                  <rect x="14" y="4" width="6" height="6" rx="1.6" />
                  <rect x="4" y="14" width="6" height="6" rx="1.6" />
                  <path strokeLinecap="round" d="M17 14v6M14 17h6" />
                </svg>
              )}
              <span className={cn('text-[9px] font-bold tracking-tight relative z-10', menuActive ? 'text-brand-600 dark:text-brand-400' : 'text-gray-400 dark:text-slate-400')}>Menu</span>
              {!menuOpen && unreadNotifications > 0 && <Badge count={unreadNotifications} className="top-1.5 right-3" />}
            </button>
          </div>
        </div>
      </footer>

      {/* Create sheet */}
      {showCreate && (
        <>
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[100]"
            onClick={() => setShowCreate(false)}
          />
          <div
            className="fixed bottom-0 left-0 right-0 z-[110] tm-glass-card rounded-t-3xl border-t border-gray-200/70 dark:border-white/10"
            style={{ animation: 'tmNavSheetUp .26s cubic-bezier(.22,.68,0,1)' }}
          >
            <div className="flex justify-center pt-3 pb-1">
              <div className="w-9 h-1 rounded-full bg-gray-300 dark:bg-white/20" />
            </div>
            <div className="px-4 pt-2 pb-8">
              <p className="text-[11px] font-bold uppercase tracking-widest text-gray-400 text-center mb-4">Create</p>
              <div className="space-y-2">
                {createItems.map((item) => (
                  <button
                    key={item.label}
                    onClick={() => {
                      setShowCreate(false);
                      if (item.to === '/make-post') {
                        window.dispatchEvent(new CustomEvent('open-quick-compose'));
                      } else if (item.to === '/snaps') {
                        openSnapCreator();
                      } else {
                        window.Lexum?.navigate(item.to);
                      }
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-gray-100/80 dark:bg-white/10 hover:bg-gray-200/80 dark:hover:bg-white/15 active:scale-[0.98] transition-all text-left"
                  >
                    <div className={cn('w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0', item.live ? 'bg-red-500/20' : 'bg-brand-600/20')}>
                      <item.icon className={cn('w-5 h-5', item.live ? 'text-red-500' : 'text-brand-600 dark:text-brand-400')} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-gray-900 dark:text-slate-100">{item.label}</span>
                        {item.live && <span className="text-[9px] font-black tracking-widest text-red-500 border border-red-300 px-1.5 py-0.5 rounded-full leading-none">LIVE</span>}
                      </div>
                      <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5 truncate">{item.sub}</p>
                    </div>
                    <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                ))}
              </div>
              <button onClick={() => setShowCreate(false)} className="w-full mt-3 py-3 text-sm font-semibold text-gray-500 dark:text-slate-400 hover:text-gray-800 active:scale-95 transition-colors">Cancel</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
