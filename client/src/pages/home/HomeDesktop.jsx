import { useState, useEffect } from 'react';
import { Compass, UserCheck, Flame, LayoutList, Play, Search, Bell, SquarePen, SlidersHorizontal } from 'lucide-react';
import Sidebar from '../../components/layout/Sidebar';
import RightSidebar from '../../components/layout/RightSidebar';
import HomeFeed from './HomeFeed';
import SnapsContent from '../snaps/SnapsContent';
import NotificationBanner from '../../components/layout/NotificationBanner';
import { apiFetch } from '../../config/api';
import { cn } from '../../utils/classNames';

export default function HomeDesktop({ initialView, startSnapId = null }) {
  // /snap/:id links: land on the Snaps view and start on that snap
  if (typeof window !== 'undefined' && /^\/snap\//.test(window.location.pathname)) initialView = 'snaps';
  const [activeView, setActiveView] = useState(() => {
    if (initialView === 'snaps' || initialView === 'posts') return initialView;
    try {
      return new URLSearchParams(window.location.search).get('view') === 'snaps' ? 'snaps' : 'posts';
    } catch { return 'posts'; }
  });
  const [feedMode, setFeedMode] = useState(() => {
    const saved = window.__feedState?.activeTab;
    if (saved === 'following' && !localStorage.currentUser) return 'foryou';
    return saved || 'foryou';
  });
  const [snapsRefreshKey, setSnapsRefreshKey] = useState(0);
  const [createSnapRequest, setCreateSnapRequest] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const currentUser = localStorage.getItem('currentUser');
  const isLoggedIn = !!currentUser && currentUser !== 'undefined';

  useEffect(() => {
    if (initialView === 'snaps' || initialView === 'posts') {
      setActiveView(initialView);
    }
  }, [initialView]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('createSnap') !== '1') return;
    params.delete('createSnap');
    const query = params.toString();
    const cleanUrl = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
    window.history.replaceState(window.history.state, '', cleanUrl);
    setActiveView('snaps');
    setCreateSnapRequest((current) => current + 1);
  }, []);

  useEffect(() => {
    const onSwitchView = (e) => {
      const next = e?.detail;
      if (next === 'posts' || next === 'snaps') setActiveView(next);
    };
    window.addEventListener('textmob-switch-view', onSwitchView);
    return () => window.removeEventListener('textmob-switch-view', onSwitchView);
  }, []);

  useEffect(() => {
    if (!isLoggedIn) return;
    async function pollNotifications() {
      try {
        const res = await apiFetch(`/get-notifications?username=${encodeURIComponent(currentUser)}`);
        if (!res.ok) return;
        const list = await res.json();
        const unreadCount = Array.isArray(list) ? list.filter(n => !n.read).length : 0;
        setUnreadNotifications(unreadCount);
        document.title = unreadCount > 0 ? `(${unreadCount}) Textmob` : 'Textmob';
      } catch {}
    }
    pollNotifications();
    const interval = setInterval(pollNotifications, 12000);
    return () => clearInterval(interval);
  }, [currentUser, isLoggedIn]);

  const feedModes = [
    { key: 'foryou', label: 'For You', Icon: Compass },
    ...(isLoggedIn ? [{ key: 'following', label: 'Following', Icon: UserCheck }] : []),
    { key: 'trending', label: 'Trending', Icon: Flame },
  ];

  const handleModeClick = (modeKey) => {
    if (feedMode === modeKey) {
      if (activeView === 'posts') {
        window.dispatchEvent(new Event('textmob-feed-refresh'));
      } else {
        setSnapsRefreshKey(k => k + 1);
      }
      return;
    }
    setFeedMode(modeKey);
  };

  return (
    <div className="flex h-screen tm-canvas relative overflow-hidden">
      <NotificationBanner />

      {/* 1. Main Left Sidebar (defaults to closed, holds textmob logo) */}
      <Sidebar />

      {/* 2. Backgroundless Secondary Icon Rail (Circular, Zero Shadows, Reactive) */}
      <aside className="hidden md:flex flex-col items-center justify-between w-[72px] flex-shrink-0 py-6 bg-transparent border-0 z-20 select-none">
        <div className="flex flex-col items-center gap-3.5 mt-14">
          {feedModes.map(({ key, label, Icon }) => {
            const focused = feedMode === key;
            return (
              <button
                key={key}
                onClick={() => handleModeClick(key)}
                title={focused ? `Reload ${label}` : label}
                className="group flex flex-col items-center gap-1 tm-no-shadow active:scale-90 transition-transform duration-150"
              >
                <div
                  className={cn(
                    'w-12 h-12 rounded-full flex items-center justify-center transition-all duration-200 border',
                    focused
                      ? 'bg-brand-600 text-white border-brand-600 scale-105'
                      : 'bg-white/65 dark:bg-white/10 backdrop-blur-md text-gray-600 dark:text-slate-300 border-gray-200/70 dark:border-white/10 hover:bg-white dark:hover:bg-white/20 hover:text-gray-900 dark:hover:text-white'
                  )}
                >
                  <Icon className="w-5 h-5" strokeWidth={focused ? 2.3 : 1.9} />
                </div>
                <span className={cn(
                  'text-[10px] font-bold tracking-tight transition-colors',
                  focused ? 'text-brand-600 dark:text-brand-400' : 'text-gray-500 dark:text-slate-400 group-hover:text-gray-800 dark:group-hover:text-slate-200'
                )}>
                  {label}
                </span>
              </button>
            );
          })}
        </div>

        {isLoggedIn && (
          <button
            onClick={() => window.dispatchEvent(new Event('textmob-feed-settings-open'))}
            title="Feed preferences"
            className="w-11 h-11 rounded-full flex items-center justify-center bg-white/60 dark:bg-white/10 backdrop-blur-md border border-gray-200/70 dark:border-white/10 text-gray-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/20 active:scale-90 transition-all tm-no-shadow"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        )}
      </aside>

      {/* 3. Center Feed / Snaps Column (greyish-white / dark frosted backdrop — never black) */}
      <div className="flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-rounded flex flex-col h-full backdrop-blur-xl bg-white/30 dark:bg-black/20">
        {/* Top Floating Switcher + In-place Action Icons (no redirects!) */}
        <div className="sticky top-0 z-30 flex items-center justify-between px-6 py-3 pointer-events-none">
          <div className="w-28 hidden lg:block" />

          {/* TikTok-style Posts | Snaps Pill Switcher (zero shadows) */}
          <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-full tm-glass border border-gray-200/70 dark:border-white/10">
            <button
              onClick={() => setActiveView('posts')}
              className={cn(
                'flex items-center gap-1.5 px-5 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 tm-no-shadow',
                activeView === 'posts'
                  ? 'bg-brand-600 text-white'
                  : 'text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white'
              )}
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span>Posts</span>
            </button>
            <button
              onClick={() => setActiveView('snaps')}
              className={cn(
                'flex items-center gap-1.5 px-5 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 tm-no-shadow',
                activeView === 'snaps'
                  ? 'bg-brand-600 text-white'
                  : 'text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white'
              )}
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Snaps</span>
            </button>
          </div>

          {/* Minimal Top-Right Actions — open in-place overlays instead of redirecting */}
          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('open-search-modal'))}
              title="Search (Ctrl+K)"
              className="w-9 h-9 rounded-full tm-glass border border-gray-200/70 dark:border-white/10 flex items-center justify-center text-gray-700 dark:text-slate-200 hover:text-brand-600 active:scale-90 transition tm-no-shadow"
            >
              <Search className="w-4 h-4" />
            </button>
            {isLoggedIn ? (
              <>
                <button
                  onClick={() => window.dispatchEvent(new CustomEvent('open-activity-drawer'))}
                  title="Notifications"
                  className="relative w-9 h-9 rounded-full tm-glass border border-gray-200/70 dark:border-white/10 flex items-center justify-center text-gray-700 dark:text-slate-200 hover:text-brand-600 active:scale-90 transition tm-no-shadow"
                >
                  <Bell className="w-4 h-4" />
                  {unreadNotifications > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 bg-red-500 text-white text-[10px] font-black rounded-full flex items-center justify-center px-1">
                      {unreadNotifications > 99 ? '99+' : unreadNotifications}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => window.dispatchEvent(new CustomEvent('open-quick-compose'))}
                  title="Create Post"
                  className="w-9 h-9 rounded-full tm-glass border border-gray-200/70 dark:border-white/10 flex items-center justify-center text-gray-700 dark:text-slate-200 hover:text-brand-600 active:scale-90 transition tm-no-shadow"
                >
                  <SquarePen className="w-4 h-4" />
                </button>
              </>
            ) : (
              <button
                onClick={() => window.Lexum?.navigate('/auth')}
                className="px-4 py-1.5 rounded-full bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold active:scale-95 transition tm-no-shadow"
              >
                Log in
              </button>
            )}
          </div>
        </div>

        {/* Main Content: Posts Feed or Existing SnapsContent In-Component */}
        <div className="flex-1 w-full">
          {activeView === 'posts' ? (
            <HomeFeed feedMode={feedMode} hideDesktopTabs desktopLayout />
          ) : (
            <SnapsContent embedded feedMode={feedMode} refreshKey={snapsRefreshKey} startSnapId={startSnapId} createSnapRequest={createSnapRequest} />
          )}
        </div>
      </div>

      {/* 4. Right Column: Shown ONLY on Posts view; absent when rendering Snaps */}
      {activeView === 'posts' && (
        <aside className="hidden xl:block w-[328px] tm-glass overflow-y-auto scrollbar-thin scrollbar-thumb-rounded border-l border-gray-200/60 dark:border-white/10">
          <RightSidebar />
        </aside>
      )}
    </div>
  );
}
