import { useState, useEffect } from 'react';
import { LayoutList, Play, Compass, UserCheck, Flame } from 'lucide-react';
import MobileNav from '../../components/layout/MobileNav';
import LoudaStoriesBar from '../../components/layout/LoudaStoriesBar';
import HomeFeed from './HomeFeed';
import SnapsContent from '../snaps/SnapsContent';
import useScrollDirection from '../../utils/useScrollDirection';
import { cn } from '../../utils/classNames';

const FEED_MODES = [
  { key: 'foryou', label: 'For You', Icon: Compass },
  { key: 'following', label: 'Following', Icon: UserCheck },
  { key: 'trending', label: 'Trending', Icon: Flame },
];

export default function HomeMobile({ initialView, startSnapId = null }) {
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
  const { scrollDirection, isAtTop } = useScrollDirection();
  const isLoggedIn = !!localStorage.currentUser && localStorage.currentUser !== 'undefined';

  useEffect(() => {
    if (initialView === 'snaps' || initialView === 'posts') {
      setActiveView(initialView);
    }
  }, [initialView]);

  useEffect(() => {
    const onSwitchView = (e) => {
      const next = e?.detail;
      if (next === 'posts' || next === 'snaps') setActiveView(next);
    };
    const onFeedMode = (e) => {
      const next = e?.detail;
      if (next === 'foryou' || next === 'following' || next === 'trending') setFeedMode(next);
    };
    const onOpenCreateSnap = () => {
      setActiveView('snaps');
      setCreateSnapRequest((current) => current + 1);
    };
    const params = new URLSearchParams(window.location.search);
    if (params.get('createSnap') === '1') {
      params.delete('createSnap');
      const query = params.toString();
      const cleanUrl = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
      window.history.replaceState(window.history.state, '', cleanUrl);
      setActiveView('snaps');
      setCreateSnapRequest((current) => current + 1);
    }
    window.addEventListener('textmob-switch-view', onSwitchView);
    window.addEventListener('textmob-feed-mode', onFeedMode);
    window.addEventListener('textmob-open-create-snap', onOpenCreateSnap);
    return () => {
      window.removeEventListener('textmob-switch-view', onSwitchView);
      window.removeEventListener('textmob-feed-mode', onFeedMode);
      window.removeEventListener('textmob-open-create-snap', onOpenCreateSnap);
    };
  }, []);

  const switchView = (view) => {
    setActiveView(view);
    window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: view }));
  };

  const switchFeedMode = (mode) => {
    if (mode === 'following' && !isLoggedIn) {
      window.showAuthPrompt?.('Log in to follow people and see their posts');
      return;
    }
    setFeedMode(mode);
    if (window.__feedState) window.__feedState.activeTab = mode;
    window.dispatchEvent(new CustomEvent('textmob-feed-mode', { detail: mode }));
  };

  const goHome = () => {
    switchView('posts');
    const path = window.location.pathname;
    if (path === '/' || path === '/feed') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.dispatchEvent(new Event('textmob-feed-refresh'));
    } else {
      window.Lexum?.navigate('/');
    }
  };

  return (
    <div className={cn('relative min-h-screen pb-4 tm-canvas', activeView === 'posts' ? 'pt-[100px]' : 'pt-14')}>
      {/* Single slide-away top bar: logo left, view switcher + feed-mode rail right */}
      <div
        className="fixed top-0 left-0 right-0 z-40 transition-transform duration-300 ease-in-out"
        style={{
          transform: scrollDirection === 'down' && !isAtTop ? 'translateY(-100%)' : 'translateY(0)'
        }}
      >
        <header className="tm-glass border-b border-gray-200/60 dark:border-white/10">
          <div className="h-14 px-4 flex items-center justify-between gap-3">
            <button
              onClick={goHome}
              className="text-[22px] leading-none font-black tracking-tighter select-none active:scale-95 transition-transform text-brand-600 dark:text-brand-400"
              aria-label="Textmob home"
            >
              textmob
            </button>

            <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-gray-200/60 dark:bg-white/10">
              <button
                onClick={() => switchView('posts')}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold transition-all active:scale-95 tm-no-shadow',
                  activeView === 'posts' ? 'bg-brand-600 text-white' : 'text-gray-600 dark:text-slate-300'
                )}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>Posts</span>
              </button>
              <button
                onClick={() => switchView('snaps')}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold transition-all active:scale-95 tm-no-shadow',
                  activeView === 'snaps' ? 'bg-brand-600 text-white' : 'text-gray-600 dark:text-slate-300'
                )}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Snaps</span>
              </button>
            </div>
          </div>

          {/* Feed-mode rail: split out of the old tab bar and tucked under the brand row */}
          {activeView === 'posts' && (
            <div className="px-3 pb-2">
              <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-gray-200/55 dark:bg-white/10">
                {FEED_MODES.map(mode => {
                  if (mode.key === 'following' && !isLoggedIn) return null;
                  const active = feedMode === mode.key;
                  const Icon = mode.Icon;
                  return (
                    <button
                      key={mode.key}
                      onClick={() => switchFeedMode(mode.key)}
                      aria-pressed={active}
                      className={cn(
                        'flex-1 h-8 rounded-full flex items-center justify-center gap-1.5 text-[11px] font-bold transition-all active:scale-95 tm-no-shadow',
                        active
                          ? 'bg-brand-600 text-white shadow-[0_4px_14px_-5px_rgba(43,62,232,0.75)]'
                          : 'text-gray-500 dark:text-slate-400'
                      )}
                    >
                      <Icon className={cn('w-3.5 h-3.5 shrink-0', active ? '' : 'opacity-80')} />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </header>
      </div>

      {/* Louda Stories Strip (on Posts view) */}
      {activeView === 'posts' && <LoudaStoriesBar variant="mobile" />}

      {/* Main Content: Posts or Snaps */}
      {activeView === 'posts' ? (
        <HomeFeed feedMode={feedMode} hideDesktopTabs desktopLayout={false} />
      ) : (
        <div className="py-1">
          <SnapsContent embedded feedMode={feedMode} refreshKey={snapsRefreshKey} startSnapId={startSnapId} createSnapRequest={createSnapRequest} />
        </div>
      )}

      <MobileNav />
    </div>
  );
}
