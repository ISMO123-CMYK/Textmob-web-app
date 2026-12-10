import { useState, useEffect } from 'react';
import { apiFetch } from '../../config/api';
import NavIcons from '../../utils/navIcons';
import TrendingTopics from './TrendingTopics';

export default function MobileHeader() {
  const [profileOpen, setProfileOpen] = useState(false);
  const [exploreOpen, setExploreOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const currentUser = localStorage.getItem('currentUser');
  const isLoggedIn = !!currentUser && currentUser !== 'undefined';

  useEffect(() => {
    if (!currentUser) return;
    apiFetch(`/profile/${currentUser}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data) {
          setProfile(data);
          if (data.profile_pic) {
            localStorage.setItem('cached_profile_pic', data.profile_pic);
          }
        }
      })
      .catch(() => { });
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) return;

    async function pollNotifications() {
      if (currentUser && currentUser !== 'undefined') {
        try {
          const res = await apiFetch(`/get-notifications?username=${encodeURIComponent(currentUser)}`);
          if (!res.ok) return;
          const list = await res.json();
          const unreadCount = list.filter(n => !n.read).length;
          setUnreadNotifications(unreadCount);
          document.title = unreadCount > 0 ? `(${unreadCount}) Textmob` : 'Textmob';
        } catch (err) {
          console.error('Notification poll error:', err);
        }
      }
    }

    pollNotifications();
    const interval = setInterval(pollNotifications, 6000);
    return () => clearInterval(interval);
  }, [currentUser]);

  const profilePic = profile?.profile_pic || localStorage.getItem('cached_profile_pic') || 'https://res.cloudinary.com/dtln8gnxh/image/upload/v1789326672/profile-pictures/hjpbzboieesk1jfb6jrh.png';
  const name = profile?.fullname || 'User';
  const username = profile?.username || currentUser || 'user';

  const exploreItems = [
    { label: 'Hall of Fame', icon: NavIcons.Leaderboard, to: '/halloffame', isNew: false },
    { label: 'Wallet', icon: NavIcons.Wallet, to: '/wallet', isNew: true },
    { label: 'Discover', icon: NavIcons.Search, to: '/topsearch', isNew: false },
  ];

  if (!isLoggedIn) {
    return (
      <header className="fixed top-0 left-0 right-0 z-40 tm-glass border-b border-gray-200/60 dark:border-white/10 h-14 flex items-center justify-between px-4">
        <button onClick={() => window.Lexum?.navigate('/')} className="text-xl font-black tracking-tighter select-none active:scale-95 transition-transform text-brand-600 dark:text-brand-400">textmob</button>
        <div className="flex items-center gap-2">
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('open-search-modal'))}
            className="p-2 rounded-full hover:bg-gray-200/60 dark:hover:bg-white/10 text-gray-700 dark:text-slate-200 active:scale-95 transition-all"
            aria-label="Search"
          >
            <NavIcons.Search className="w-5 h-5" />
          </button>
          <button
            onClick={() => { window.Lexum?.navigate('/auth'); }}
            className="px-4 py-1.5 rounded-full bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-all active:scale-[0.97]"
          >
            Log in
          </button>
        </div>
      </header>
    );
  }

  return (
    <>
      <header className="fixed top-0 left-0 right-0 z-40 tm-glass border-b border-gray-200/60 dark:border-white/10 h-14 flex items-center justify-between px-4">
        {/* Left: Profile avatar button */}
        <button
          onClick={() => window.Lexum?.navigate(`/@${username}`)}
          className="w-9 h-9 rounded-full overflow-hidden border border-gray-200/80 dark:border-white/15 active:scale-95 transition-all"
          aria-label="Your profile"
        >
          <img src={profilePic} alt="Profile" className="w-full h-full object-cover" />
        </button>

        {/* Center: Branding Logo */}
        <button onClick={() => { window.Lexum?.navigate('/'); window.dispatchEvent(new CustomEvent('textmob-switch-view', { detail: 'posts' })); }} className="text-xl font-black tracking-tighter select-none active:scale-95 transition-transform text-brand-600 dark:text-brand-400">
          textmob
        </button>

        {/* Right: In-place Overlay Actions */}
        <div className="flex items-center gap-1">
          {/* Search Button (in-place modal) */}
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('open-search-modal'))}
            className="p-2 rounded-full hover:bg-gray-200/60 dark:hover:bg-white/10 text-gray-700 dark:text-slate-200 active:scale-95 transition-all"
            aria-label="Search"
          >
            <NavIcons.Search className="w-5 h-5" />
          </button>

          {/* Notification Button (in-place drawer) */}
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('open-activity-drawer'))}
            className="relative p-2 rounded-full hover:bg-gray-200/60 dark:hover:bg-white/10 text-gray-700 dark:text-slate-200 active:scale-95 transition-all"
            aria-label="Notifications"
          >
            <NavIcons.Bell className="w-5 h-5" />
            {unreadNotifications > 0 && (
              <span className="absolute top-1 right-1 min-w-[16px] h-4 bg-red-500 text-white text-[10px] font-black rounded-full flex items-center justify-center px-1">
                {unreadNotifications > 99 ? '99+' : unreadNotifications}
              </span>
            )}
          </button>

          {/* Menu button */}
          <button
            onClick={() => window.Lexum?.navigate('/menu')}
            className="p-2 rounded-full hover:bg-gray-200/60 dark:hover:bg-white/10 text-gray-700 dark:text-slate-200 active:scale-95 transition-all"
            aria-label="Menu"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h7" />
            </svg>
          </button>
        </div>
      </header>

    </>
  );
}
