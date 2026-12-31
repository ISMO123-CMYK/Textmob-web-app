import VerifyEmail from './VerifyEmail';
import AgeCheck from './AgeCheck';
import { DEFAULT_AVATAR } from '../utils/defaultAvatar.js';
import { useState, useEffect, useRef } from 'react';
import { apiFetch, getCurrentUser } from '../config/api';
import { cn } from '../utils/classNames';
import BottomSheet from '../components/ui/BottomSheet';
import SkeletonRow from '../components/ui/SkeletonRow';
import Toggle from '../components/ui/Toggle';
import RichText from '../components/ui/RichText';
import AutocompleteDropdown from '../components/layout/AutocompleteDropdown';
import MobileNav from '../components/layout/MobileNav';
import NavIcons from '../utils/navIcons';
import MakePostContent from './posts/steps/MakePostContent.jsx';
import { LIVE_STREAMING_ENABLED } from '../config/live';
import { reportContent } from '../utils/reportContent.js';

// ─── Icons ───────────────────────────────────────────────────────────────────
const K = {
  Home: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></svg>,
  Profile: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" /></svg>,
  Posts: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg>,
  Chart: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>,
  Grow: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18" /><polyline points="17 6 23 6 23 12" /></svg>,
  Prefs: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" /></svg>,
  Logout: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>,
  Coin: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M12 7v1m0 8v1m-3-5h6" /></svg>,
  Crown: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor"><path d="M2 20h20v2H2v-2zM4 18l3-10 5 6 5-6 3 10H4z" /></svg>,
  Edit: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>,
  Trash: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14H6L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4h6v2" /></svg>,
  Link: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>,
  Star: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>,
  Check: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>,
  Bolt: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>,
  Plus: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>,
  Snaps: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="2" width="20" height="20" rx="5" ry="5" /><polygon points="10 8 16 12 10 16 10 8" /></svg>,
  Eye: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>,
  EyeOff: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>,
  Heart: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" /></svg>,
  Chat: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" /></svg>,
  Fire: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8.08 2.26a1 1 0 011.08 1.45L8.5 5c-.18.4-.33.82-.44 1.25-.66 2.6.48 5.44 2.8 6.94a.5.5 0 00.67-.1l.5-.7c.33-.46.73-.85 1.18-1.16 1.1-.75 2.5-.83 3.68-.2.72.39 1.28 1.02 1.6 1.77.33.75.4 1.57.2 2.37a7 7 0 11-10.61-9.06 1 1 0 011.01-.85z" /></svg>,
  Users: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 00-3-3.87" /><path d="M16 3.13a4 4 0 010 7.75" /></svg>,
  Camera: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z" /><circle cx="12" cy="13" r="4" /></svg>,
  Lock: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0110 0v4" /></svg>,
  Phone: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 8.63 19.79 19.79 0 01.022 2 2 2 0 012 .018h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L6.09 7.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 14.92z" /></svg>,
  Mail: <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></svg>,
  Trophy: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 9H4a2 2 0 01-2-2V5h4" /><path d="M18 9h2a2 2 0 002-2V5h-4" /><path d="M12 17v4" /><path d="M8 21h8" /><path d="M6 5h12v7a6 6 0 01-12 0V5z" /></svg>,
  Target: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" /></svg>,
  TrendUp: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18" /><polyline points="17 6 23 6 23 12" /></svg>,
  Danger: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>,
  Video: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="23 7 16 12 23 17 23 7" /><rect x="1" y="5" width="15" height="14" rx="2" ry="2" /></svg>,
  CheckCircle: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 11-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>,
  Image: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>,
  Wallet: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M16 12h2" /><path d="M2 10h20" /></svg>,
};

// ─── Nav items ────────────────────────────────────────────────────────────────
const NAV = [
  {
    section: 'Dashboard', items: [
      { key: 'home', label: 'Overview', icon: K.Home },
      { key: 'wallet', label: 'Wallet & Earnings', icon: K.Wallet },
      { key: 'analytics', label: 'Analytics', icon: K.Chart },
    ]
  },
  {
    section: 'Content', items: [
      { key: 'composer', label: 'Create', icon: K.Plus },
      { key: 'posts', label: 'My Posts', icon: K.Posts },
    ]
  },
  {
    section: 'Growth', items: [
      { key: 'grow', label: 'Milestones', icon: K.Grow },
      { key: 'leaderboard', label: 'Leaderboard', icon: K.Crown },
    ]
  },
  {
    section: 'Settings', items: [
      { key: 'verification', label: 'Verification', icon: K.Crown },
      { key: 'profile', label: 'Edit Profile', icon: K.Profile },
      { key: 'prefs', label: 'Preferences', icon: K.Prefs },
      { key: 'reportbug', label: 'Report a bug', icon: K.Danger },
      { key: 'danger', label: 'Account & logout', icon: K.Logout },
    ]
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
function Accordion({ title, children, icon, description, isOrg }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden mb-2">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-gray-50 transition-colors">
        <div className="flex items-center gap-3">
          <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center", isOrg ? "bg-brand-50 text-brand-600" : "bg-brand-50 text-brand-600")}>{icon}</div>
          <div>
            <p className="text-sm font-semibold text-gray-900">{title}</p>
            {description && <p className="text-xs text-gray-400">{description}</p>}
          </div>
        </div>
        <svg viewBox="0 0 24 24" className={cn("w-4 h-4 text-gray-400 transition-transform flex-shrink-0", open ? "rotate-180" : "")} fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M19 9l-7 7-7-7" /></svg>
      </button>
      <div className={cn("border-t border-gray-100", open ? "block" : "hidden")}>
        <div className="px-4 pb-4">{children}</div>
      </div>
    </div>
  );
}

function StatusMsg({ msg }) {
  if (!msg) return null;
  return (
    <div className={cn('flex items-center gap-2 text-xs px-3 py-2 rounded-lg', msg.ok ? 'bg-green-50 border border-green-200 text-green-700' : 'bg-red-50 border border-red-200 text-red-700')}>
      {msg.ok
        ? <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
        : <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>}
      {msg.text}
    </div>
  );
}

function CloseBtn({ onClick }) {
  return (
    <button type="button" onClick={onClick} aria-label="Close" className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors">
      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
    </button>
  );
}

function Overlay({ onClose }) {
  return <div className="fixed inset-0 bg-black/40 z-40" onClick={onClose} aria-hidden="true" />;
}

function SkeletonBlock() {
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100">
      <div className="w-9 h-9 rounded-full bg-gray-100 flex-shrink-0" />
      <div className="flex-1 space-y-2">
        <div className="h-3 bg-gray-100 rounded-full w-3/5" />
        <div className="h-2 bg-gray-100 rounded-full w-2/5" />
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
export default function AccountsCenter({ initialTab }) {
  useEffect(() => { if (!window.textmobUser) { window.Lexum ? window.Lexum.navigate('/auth') : window.location.href = '/auth'; } }, []);
  const [activeTab, setActiveTab] = useState(() => {
    if (initialTab) return initialTab === 'monetize' ? 'wallet' : initialTab;
    if (typeof window !== 'undefined') {
      const p = window.location.pathname;
      const h = window.location.hash;
      if (h === '#verification') return 'verification';
      if (h === '#check-password') return 'profile';
      if (p === '/wallet' || h.includes('wallet') || h.includes('monetize')) return 'wallet';
    }
    return 'home';
  });
  const [profile, setProfile] = useState(null);
  const [posts, setPosts] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [alertModal, setAlertModal] = useState({ open: false, title: '', message: '' });
  const username = getCurrentUser();

  const showAlert = (title, message) => setAlertModal({ open: true, title, message });

  useEffect(() => {
    async function load() {
      const [p, t, s] = await Promise.allSettled([
        apiFetch(`/profile/${username}`),
        apiFetch(`/get-user-posts?username=${encodeURIComponent(username)}&viewer=${encodeURIComponent(username)}`),
        apiFetch(`/account-stats?username=${encodeURIComponent(username)}`),
      ]);
      if (p.status === 'fulfilled' && p.value.ok) setProfile(await p.value.json().catch(() => null));
      if (t.status === 'fulfilled' && t.value.ok) setPosts(await t.value.json().catch(() => []));
      if (s.status === 'fulfilled' && s.value.ok) setStats(await s.value.json().catch(() => null));
      setLoading(false);
    }
    load();
  }, [username]);

  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') setSidebarOpen(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    document.body.style.overflow = sidebarOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [sidebarOpen]);

  const isOrg = (profile?.profile_type || '').toLowerCase() === 'organisation';
  const accent = 'bg-brand-600';
  const accentText = 'text-brand-600';
  const accentLight = isOrg ? 'bg-brand-50 text-brand-600' : 'bg-brand-50 text-brand-600';
  const defaultPic = DEFAULT_AVATAR;

  if (loading) {
    return (
      <div className="min-h-screen tm-canvas">
        {[...Array(6)].map((_, i) => <SkeletonBlock key={i} />)}
      </div>
    );
  }

  const renderNav = (onItemClick) => NAV.map((section, si) => (
    <div key={si} className="mb-5">
      <p className="px-4 mb-2 text-[10px] font-extrabold text-slate-400 uppercase tracking-[0.18em]">{section.section}</p>
      <div className="space-y-1">
        {section.items.map(tab => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => { setActiveTab(tab.key); onItemClick?.(); }}
              className={cn(
                'w-full flex items-center gap-3 px-4 py-2.5 rounded-full text-sm font-semibold transition-all active:scale-95 tm-no-shadow',
                active
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white'
              )}
            >
              <span className={active ? 'text-white' : 'text-gray-400 dark:text-slate-400'}>{tab.icon}</span>
              {tab.label}
            </button>
          );
        })}
      </div>
    </div>
  ));

  return (
    <>
    <div className="accounts-center-page min-h-screen tm-canvas flex text-slate-900 dark:text-slate-100">
      {alertModal.open && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4" onClick={() => setAlertModal({ ...alertModal, open: false })}>
          <div className="tm-glass-card p-6 rounded-3xl w-full max-w-sm border border-gray-200/80 dark:border-white/10" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-2">{alertModal.title}</h3>
            <p className="text-sm text-gray-600 dark:text-slate-300 mb-6">{alertModal.message}</p>
            <button onClick={() => setAlertModal({ ...alertModal, open: false })} className="w-full h-11 bg-brand-600 text-white rounded-full font-bold active:scale-95 transition tm-no-shadow">OK</button>
          </div>
        </div>
      )}
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex flex-col w-[264px] flex-shrink-0 tm-glass border-r border-gray-200/60 dark:border-white/10 sticky top-0 h-screen overflow-y-auto z-30">
        <div className="px-5 pt-6 pb-5 border-b border-gray-200/60 dark:border-white/10">
          <div className="flex items-center gap-3">
            <div className="min-w-0">
              <a
                href="/"
                data-lexum
                className="text-2xl font-black tracking-tight select-none leading-none block text-brand-600 dark:text-brand-400"
              >
                textmob
              </a>
              <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-brand-600 dark:text-brand-400 mt-1.5">Account Center</p>
            </div>
          </div>
        </div>
        <div className="mx-4 mt-4 mb-2 flex items-center gap-3 rounded-2xl border border-gray-200/70 dark:border-white/10 bg-white/70 dark:bg-white/5 p-3">
          <img src={profile?.profile_pic || defaultPic} alt="" className="w-9 h-9 rounded-full object-cover border border-gray-200/80 dark:border-white/15 flex-shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-sm font-semibold text-gray-900 dark:text-slate-100 truncate">{profile?.fullname || username}</p>
              {isOrg && <span className="text-[9px] font-bold text-white bg-brand-600 rounded-full px-1.5 py-px flex-shrink-0">ORG</span>}
            </div>
            <p className="text-xs text-gray-400 dark:text-slate-400 truncate">@{username}</p>
          </div>
        </div>
        <nav className="flex-1 py-5 px-3">{renderNav()}</nav>
        <div className="px-4 py-4 border-t border-gray-200/60 dark:border-white/10">
          <a href="/" data-lexum className="flex items-center gap-2.5 rounded-full px-3 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-white/10 hover:text-brand-600 transition-colors">
            <span className="text-brand-600">{K.Home}</span>
            Back to TextMob
          </a>
          <p className="px-3 mt-2 text-[10px] text-slate-400">Your space to manage and grow.</p>
        </div>
      </aside>

      {/* Mobile sidebar */}
      {sidebarOpen && (
        <>
          <Overlay onClose={() => setSidebarOpen(false)} />
          <div className="fixed inset-y-0 left-0 w-64 tm-glass-card z-50 flex flex-col lg:hidden">
            <div className="flex items-center justify-between px-3 py-3 border-b border-gray-200/60 dark:border-white/10">
              <div className="flex items-center gap-2.5">
                <img src={profile?.profile_pic || defaultPic} alt="" className="w-9 h-9 rounded-full object-cover border border-gray-200/70 dark:border-white/15" />
                <div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-sm font-semibold text-gray-900 dark:text-slate-100">{profile?.fullname || username}</p>
                    {isOrg && <span className="text-[9px] font-bold text-white bg-brand-600 rounded-full px-1.5 py-px">ORG</span>}
                  </div>
                  <p className="text-xs text-gray-400">@{username}</p>
                </div>
              </div>
              <CloseBtn onClick={() => setSidebarOpen(false)} />
            </div>
            <nav className="flex-1 overflow-y-auto py-3 px-2">{renderNav(() => setSidebarOpen(false))}</nav>
            <div className="px-4 py-3 border-t border-gray-200/60 dark:border-white/10">
              <a href="/" data-lexum className="flex items-center gap-2.5 rounded-full px-3 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-white/10 hover:text-brand-600 transition-colors">
                <span className="text-brand-600">{K.Home}</span>
                Back to TextMob
              </a>
            </div>
          </div>
        </>
      )}

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0 backdrop-blur-xl bg-white/30 dark:bg-black/20">
        <header className="lg:hidden sticky top-0 z-30 h-14 px-3 flex items-center gap-2.5 border-b border-gray-200/60 dark:border-white/10 tm-glass">
          <button onClick={() => setSidebarOpen(true)} aria-label="Open account sections" className="w-9 h-9 -ml-0.5 rounded-full flex items-center justify-center text-gray-700 dark:text-slate-200 hover:bg-gray-200/60 dark:hover:bg-white/10 active:scale-90 transition-all tm-no-shadow flex-shrink-0">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" /></svg>
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-extrabold tracking-tight text-gray-900 dark:text-slate-100 truncate leading-tight">{NAV.flatMap(s => s.items).find(t => t.key === activeTab)?.label}</p>
            <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-brand-600 dark:text-brand-400 leading-tight mt-0.5">Account Center</p>
          </div>
          <button onClick={() => username && window.Lexum?.navigate(`/@${username}`)} aria-label="Your profile" className="w-8 h-8 rounded-full overflow-hidden border border-gray-200/70 dark:border-white/15 active:scale-90 transition-transform flex-shrink-0">
            <img src={profile?.profile_pic || defaultPic} alt="" className="w-full h-full object-cover" />
          </button>
        </header>

        <header className="hidden lg:flex sticky top-0 z-20 h-[72px] items-center justify-between gap-6 px-8 xl:px-10 border-b border-gray-200/60 dark:border-white/10 tm-glass">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-brand-600 dark:text-brand-400">Creator workspace</p>
            <p className="text-sm font-semibold text-slate-500 dark:text-slate-400 mt-0.5">Manage your identity, content and growth in one place.</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden xl:block text-right">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{profile?.fullname || username}</p>
              <p className="text-[11px] text-slate-400">@{username}</p>
            </div>
            <img src={profile?.profile_pic || defaultPic} alt="" className="w-9 h-9 rounded-full object-cover border border-gray-200/70 dark:border-white/15" />
            <a href={username ? `/@${encodeURIComponent(username)}` : '/'} data-lexum className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold active:scale-95 transition-all tm-no-shadow">View profile</a>
          </div>
        </header>

        <main className="flex-1 min-w-0 overflow-y-auto w-full px-4 py-5 sm:px-6 lg:px-8 xl:px-10">
          <div className="mx-auto w-full max-w-[1160px] pb-28 lg:pb-12">
          {activeTab === 'home' && <OverviewTab profile={profile} stats={stats} posts={posts} setTab={setActiveTab} isOrg={isOrg} accent={accent} accentText={accentText} />}
          {(activeTab === 'wallet' || activeTab === 'monetize') && <WalletTab username={username} stats={stats} posts={posts} isOrg={isOrg} accent={accent} verified={!!profile?.verified} setTab={setActiveTab} showAlert={showAlert} />}
          {activeTab === 'analytics' && <AnalyticsTab posts={posts} stats={stats} profile={profile} isOrg={isOrg} accentText={accentText} />}
          {activeTab === 'composer' && <CreateWorkspaceTab username={username} posts={posts} setPosts={setPosts} setTab={setActiveTab} isOrg={isOrg} isPlus={!!profile?.verified} />}
          {activeTab === 'profile' && <EditProfileTab profile={profile} setProfile={setProfile} username={username} isOrg={isOrg} accent={accent} accentText={accentText} />}
          {activeTab === 'verification' && <VerificationTab username={username} profile={profile} accent={accent} setTab={setActiveTab} />}
          {activeTab === 'posts' && <PostsTab posts={posts} setPosts={setPosts} username={username} setTab={setActiveTab} profile={profile} setProfile={setProfile} />}
          {activeTab === 'snaps' && <CreateWorkspaceTab initialTab='snaps' username={username} posts={posts} setPosts={setPosts} setTab={setActiveTab} isOrg={isOrg} isPlus={!!profile?.verified} />}
          {activeTab === 'grow' && <GrowTab stats={stats} profile={profile} username={username} isOrg={isOrg} setTab={setActiveTab} accent={accent} />}
          {activeTab === 'prefs' && <PrefsTab user={profile} setProfile={setProfile} accent={accent} accentText={accentText} />}
          {activeTab === 'reportbug' && <ReportBugTab username={username} />}
          {activeTab === 'danger' && <DangerTab username={username} />}
          {activeTab === 'leaderboard' && (
            <div className="py-16 text-center">
              <div className="w-12 h-12 rounded-lg bg-gray-100 flex items-center justify-center text-gray-300 mx-auto mb-3">{K.Crown}</div>
              <p className="text-sm font-semibold text-gray-400">Leaderboard coming soon</p>
            </div>
          )}
          </div>
        </main>
      </div>
    </div>
    <MobileNav />
    </>
  );
}

// ─── Verification ─────────────────────────────────────────────────────────────
function VerificationTab({ username, profile, accent, setTab }) {
  const [opening, setOpening] = useState(false);
  const [revision,reloadReview] = useState(0);
  const refreshReview = () => {setReview(null);reloadReview(v=>v+1);};
  const [review, setReview] = useState(null);
  useEffect(() => {
    if (opening || !username) return;
    let active = true;
    async function refresh() {
      try {
        const result = await apiFetch('/api/age/status');
        if (!result.ok) throw Error();
        const data = await result.json();
        if (active) setReview(data);
      } catch {
        if (active) setReview({status:'unavailable'});
      }
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => { active=false; clearInterval(timer); };
  }, [username, opening, revision]);

  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const isOrg = String(profile && profile.profile_type || "").toLowerCase() === "organisation";

  useEffect(() => {
    let active = true;
    async function load() {
      if (!username) { setLoading(false); return; }
      try {
        const response = await apiFetch("/api/textmob-plus/status?username=" + encodeURIComponent(username));
        if (response.ok) {
          const data = await response.json();
          if (active) setStatus(data);
        }
      } catch (error) {
        console.error("Verification status:", error);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [username]);

  const isVerified = !!(status && status.verified);
  const daysLeft = status && status.verified_until
    ? Math.max(0, Math.ceil((new Date(status.verified_until).getTime() - Date.now()) / 86400000))
    : 0;
  const beginAgeCheck = () => setOpening(true);

  if (loading) {
    return <div className="rounded-lg border border-gray-200 bg-white p-5 text-xs text-gray-500">Checking verification status…</div>;
  }

  if (!isOrg) {
    return (
      <section className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
        <div>
          <h2 className="text-base font-bold text-gray-900">Account Verification</h2>
          <p className="mt-1 text-xs text-gray-500">Verification is available to Organisation accounts.</p>
        </div>
        <p className="text-xs leading-relaxed text-gray-600">Switch this profile to an Organisation account before getting verified. Your existing content remains on your account.</p>
        <button onClick={() => setTab("profile")} className="h-9 rounded-lg bg-brand-600 px-4 text-xs font-bold text-white">Set up Organisation account</button>
      </section>
    );
  }

  if (opening) return <AgeCheck onClose={() => {setReview(null);setOpening(false);}} />;
  if (!review) return <p className="p-4 text-sm text-gray-600">Checking verification…</p>;
  if (review.status==='unavailable') return <button type="button" onClick={refreshReview} className="p-4 text-sm text-brand-700">Couldn’t load verification. Retry</button>;
  if (review.status==='email') return (
    <section className="max-w-lg space-y-3">
      <h2 className="text-lg font-bold text-gray-900">1 of 3 · Email</h2>
      <p className="text-sm text-gray-600">{isVerified?'Your badge is active. Verify your email before renewing.':'Next, a reviewer checks your face photos. Pay ₦1,000 only after approval.'}</p>
      <VerifyEmail edit={()=>setTab('profile')} onVerified={refreshReview}/>
    </section>
  );
  if (review?.status === 'pending' || review?.status === 'approved') return (
    <section className="max-w-lg space-y-4 rounded-2xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
      <p className="font-bold text-brand-700">{review.status==='pending'?'2 of 3 · Face review':'3 of 3 · Payment'}</p>
      <h2 className="text-xl font-bold text-gray-900">{review.status==='pending'?'Photos under review':'You’re eligible to pay'}</h2>
      {review.status==='pending' ? <p>A reviewer will check your photos. We’ll notify you when you’re eligible to pay.</p> : <>
        <p>Pay ₦1,000 by {new Date(review.payUntil).toLocaleString()} for 30 days of verification.</p>
        <a className="block rounded-xl bg-brand-600 p-3 text-center font-bold text-white" href={review.link} target="_blank" rel="noreferrer">Continue on WhatsApp</a>
      </>}
    </section>
  );
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-gray-900">{isVerified?'Verification active':'2 of 3 · Face verification'}</h2>
          {review.status==='declined' && <p className="text-sm text-gray-600">Your last check was declined. You can submit new photos.</p>}
          <p className="text-xs text-gray-500">Build trust and unlock creator earnings and premium tools on Textmob.</p>
        </div>
        {isVerified && <span className="rounded-full border border-brand-100 bg-brand-50 px-2.5 py-1 text-[10px] font-bold text-brand-700">Verified account</span>}
      </div>

      <div className="rounded-lg border border-gray-200 bg-white p-4">
        {isVerified ? (
          <div className="space-y-3">
            <div>
              <p className="text-sm font-bold text-brand-700">Your account is Verified</p>
              <p className="mt-1 text-xs text-gray-600">{daysLeft > 0 ? daysLeft + " days remaining." : "Your verification is nearing expiry."} Your blue tick, creator earnings, and verified tools are active.</p>
            </div>
            <button type="button" disabled={opening} onClick={beginAgeCheck} className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-600 px-4 text-xs font-bold text-white hover:bg-brand-700">{opening ? 'Opening…' : 'Check age to renew'}</button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-bold text-gray-900">Get Verified</p>
              <p className="mt-1 text-[11px] text-gray-500">14+ only · A reviewer checks your photos before payment.</p>
              <p className="mt-1 text-lg font-black text-brand-600">₦1,000 <span className="text-[10px] font-medium text-gray-400">/ month</span></p>
            </div>
            <button type="button" disabled={opening} onClick={beginAgeCheck} className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-brand-600 px-4 text-xs font-bold text-white hover:bg-brand-700">{opening ? 'Opening…' : 'Start age check'}</button>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 text-[10px] text-gray-500">
          <span className="w-full text-gray-400">We’ll notify you when you can pay on WhatsApp. Our team confirms payment manually and activates your verification and blue tick for 30 days.</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[
          ["Verified badge", "A verified blue tick on your profile and posts."],
          ["Creator earnings", "Eligible to earn Mobcoin rewards and withdraw to your bank or airtime."],
          ["AI writing helper", "Turn a plain-language prompt into a complete post or interactive experience."],
          ["Enhanced discovery", "A modest feed-discovery weight, not a promise of reach."]
        ].map(function(item) {
          return <div key={item[0]} className="rounded-lg border border-gray-200 bg-white p-3">
            <p className="text-xs font-semibold text-gray-900">{item[0]}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-gray-500">{item[1]}</p>
          </div>;
        })}
      </div>
      <p className="text-[11px] text-gray-400">Verification does not exempt an account from reports, moderation or account restrictions. All members follow the same Textmob rules.</p>
    </div>
  );
}

function OverviewTab({ profile, stats, posts, setTab, isOrg, accent, accentText }) {
  const followers = (Array.isArray(profile?.followers) ? profile.followers : []).length;
  const likesCount = posts.reduce((acc, p) => acc + (p.likes?.length || 0), 0);
  const commentsCount = posts.reduce((acc, p) => acc + (p.comments?.length || 0), 0);
  const votesCount = posts.reduce((acc, p) => acc + (p.options || []).reduce((sum, o) => sum + (o.votes?.length || 0), 0), 0);
  const totalInteractions = likesCount + commentsCount + votesCount;
  const avgInteractions = posts.length ? parseFloat((totalInteractions / posts.length).toFixed(1)) : 0;
  const mobcoins = stats?.mobcoins ?? 0;
  const ngnValue = (mobcoins * 0.1).toLocaleString();
  const rank = stats?.rank ?? null;

  return (
    <div className="space-y-4">
      {!profile?.verified && (
        <div
          onClick={() => setTab('verification')}
          className="bg-white border border-gray-200 rounded-2xl p-5 md:p-6 flex items-center gap-4 hover:border-brand-200 transition-all cursor-pointer"
        >
          <div className="w-12 h-12 rounded-full bg-brand-50 text-brand-600 flex items-center justify-center text-xl flex-shrink-0">
            {K.CheckCircle || K.Check}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-gray-900">Unlock your creator potential</p>
            <p className="text-xs text-gray-500">Get verified to unlock creator earnings and build credibility.</p>
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); setTab('verification'); }}
            className="h-9 px-4 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-xs font-bold inline-flex items-center flex-shrink-0"
          >
            Get Verified
          </button>
        </div>
      )}
      {!isOrg && (
        <div className="bg-white border border-gray-200 rounded-2xl p-5 md:p-6 flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-brand-50 text-brand-600 flex items-center justify-center text-xl">{K.Bolt}</div>
          <div className="flex-1">
            <p className="text-sm font-bold text-gray-900">Switch to Organisation</p>
            <p className="text-xs text-gray-500">Unlock creator tools, advanced analytics, and more.</p>
          </div>
          <button onClick={() => setTab('profile')} className="h-10 px-6 bg-brand-600 text-white rounded-lg text-xs font-bold hover:bg-brand-700 transition-all">Switch Now</button>
        </div>
      )}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl md:text-3xl font-extrabold tracking-tight text-gray-900">Dashboard</h2>
          <p className="text-xs text-gray-400 mt-0.5">Your performance at a glance</p>
        </div>
        <button
          onClick={() => window.Lexum?.navigate('/')}
          className="px-4 py-2 rounded-lg bg-white border border-gray-200 text-xs font-medium text-gray-600 hover:text-gray-900 transition-colors"
        >
          Home Feed
        </button>
      </div>

      {/* Hero card */}
      <div className='rounded-xl md:rounded-2xl p-4 md:p-5 text-white bg-brand-600 border border-brand-700/20'>
        <div className="flex items-center gap-3 mb-5">
          <img
            src={profile?.profile_pic || DEFAULT_AVATAR}
            alt=""
            className="w-12 h-12 md:w-14 md:h-14 rounded-2xl object-cover border-2 border-white/25 flex-shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <p className="font-bold text-base leading-tight truncate">{profile?.fullname || '-'}</p>
              {isOrg && <span className="text-[9px] font-bold bg-white/20 rounded px-1.5 py-px border border-white/10 flex-shrink-0">ORG</span>}
            </div>
            <p className="text-brand-100 text-xs opacity-80">@{profile?.username || 'user'}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            { label: 'Followers', value: followers.toLocaleString() },
            { label: 'Wallet Balance', value: `₦${ngnValue}` },
            { label: 'Interactions', value: totalInteractions.toLocaleString() },
          ].map(stat => (
            <div key={stat.label} className="bg-white/10 rounded-2xl p-4 border border-white/15 backdrop-blur-sm">
              <p className="text-[10px] text-brand-100 mb-1">{stat.label}</p>
              <p className="text-lg font-bold">{stat.value}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
      {/* Quick actions */}
      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-2 gap-3">
        {[
          { label: 'New Post', icon: K.Plus, tab: 'composer', color: 'bg-brand-50 text-brand-600' },
          { label: 'Wallet & Earnings', icon: K.Wallet || K.Coin, tab: 'wallet', color: 'bg-brand-50 text-brand-700' },
          { label: 'Analytics', icon: K.Chart, tab: 'analytics', color: 'bg-brand-50 text-brand-600' },
          { label: 'Profile', icon: K.Profile, tab: 'profile', color: 'bg-orange-50 text-orange-600' },
        ].map(a => (
          <button key={a.tab} onClick={() => setTab(a.tab)} className="flex flex-col items-center gap-2.5 p-4 md:p-5 rounded-2xl bg-white border border-gray-200 hover:border-brand-200 transition-all">
            <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center", a.color)}>{a.icon}</div>
            <p className="text-[10px] font-medium text-gray-700">{a.label}</p>
          </button>
        ))}
      </div>

      <div className="space-y-4">
      {/* Engagement bar */}
      <div className="bg-white border border-gray-200 rounded-2xl p-5 md:p-6">
        <div className="flex items-center justify-between mb-2">
          <p className="text-sm font-medium text-gray-700">Avg. interactions per post</p>
          <span className={cn('text-base font-bold', accentText)}>{avgInteractions}</span>
        </div>
        <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div className={cn('h-full rounded-full transition-all', accent)} style={{ width: `${Math.min(100, (avgInteractions / 5) * 100)}%` }} />
        </div>
        <p className="text-xs text-gray-400 mt-1.5">{totalInteractions} total across {posts.length} posts</p>
      </div>

      {/* Rank */}
      {rank && (
        <div className="flex items-center gap-3 bg-white border border-gray-200 rounded-2xl px-4 py-4">
          <div className="w-9 h-9 rounded-lg bg-yellow-50 flex items-center justify-center text-yellow-500 flex-shrink-0">{K.Crown}</div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-gray-900">#{rank} on the leaderboard</p>
            <p className="text-xs text-gray-400">Keep posting to climb higher</p>
          </div>
          <button onClick={() => window.Lexum?.navigate('/halloffame')} className={cn('text-xs font-semibold', accentText)}>View</button>
        </div>
      )}
      </div>
      </div>
    </div>
  );
}

// ─── 2. Wallet & Earnings (Unified) ──────────────────────────────────────────
function WalletTab({ username, stats, posts = [], isOrg, accent, verified, setTab, showAlert }) {
  const [balance, setBalance] = useState(stats?.mobcoins || 0);
  const [payouts, setPayouts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showBalance, setShowBalance] = useState(true);
  const [currencyMode, setCurrencyMode] = useState('mobcoin'); // 'mobcoin' or 'naira'
  const [subTab, setSubTab] = useState('wallet'); // 'wallet' or 'earnings'
  const [showSendModal, setShowSendModal] = useState(false);
  const [showGiftModal, setShowGiftModal] = useState(false);
  const [showRedeem, setShowRedeem] = useState(false);
  const [redeemType, setRedeemType] = useState('CASH'); // 'CASH' or 'AIRTIME'
  const [redeemAmount, setRedeemAmount] = useState('');
  const [details, setDetails] = useState({ bank: '', account_no: '', name: '', network: 'MTN', phone: '' });
  const [status, setStatus] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [earningsView, setEarningsView] = useState('overview'); // 'overview', 'milestones', 'history'
  const [isVerifiedUser, setIsVerifiedUser] = useState(!!verified);

  // Send modal state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [selectedUsers, setSelectedUsers] = useState([]);
  const [sendAmount, setSendAmount] = useState('');
  const [sendMsg, setSendMsg] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let current = true;
    async function checkVerification() {
      try {
        const response = await apiFetch(`/api/textmob-plus/status?username=${encodeURIComponent(username)}`);
        const data = response.ok ? await response.json() : null;
        if (current) setIsVerifiedUser(!!(data && (data.verified || data.plus)));
      } catch (e) {
        if (current) setIsVerifiedUser(!!verified);
      }
    }
    if (username) checkVerification();
    return () => { current = false; };
  }, [username, verified]);

  useEffect(() => {
    let active = true;
    async function loadData() {
      try {
        const [statsRes, payoutsRes] = await Promise.allSettled([
          apiFetch(`/api/user/stats?username=${encodeURIComponent(username)}`),
          apiFetch(`/api/user/payouts?userId=${encodeURIComponent(username)}`)
        ]);
        if (active && statsRes.status === 'fulfilled' && statsRes.value.ok) {
          const res = await statsRes.value.json();
          setBalance(Number(res.mobcoins) || 0);
        }
        if (active && payoutsRes.status === 'fulfilled' && payoutsRes.value.ok) {
          const p = await payoutsRes.value.json();
          setPayouts(Array.isArray(p) ? p : []);
        }
      } catch (err) {
        console.error('Wallet load error:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    if (username) loadData();
    else setLoading(false);
    return () => { active = false; };
  }, [username]);

  async function handleSearch(q) {
    if (!q?.trim()) { setSearchResults([]); return; }
    try {
      const res = await apiFetch(`/search?query=${encodeURIComponent(q)}&currentUsername=${encodeURIComponent(username)}`);
      if (res.ok) setSearchResults(await res.json());
      else setSearchResults([]);
    } catch {
      setSearchResults([]);
    }
  }

  async function handleSend() {
    if (!selectedUsers.length || !sendAmount) {
      setSendMsg('Please select a recipient and enter an amount');
      return;
    }
    const num = Number(sendAmount);
    if (num <= 0) {
      setSendMsg('Amount must be greater than 0');
      return;
    }
    if (num > balance) {
      setSendMsg('Insufficient Mobcoins');
      return;
    }
    setSending(true);
    setSendMsg('Sending…');
    try {
      const res = await apiFetch('/t/send-mobcoins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromId: username,
          toIds: selectedUsers.map(u => u.username),
          amount: num
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Transfer failed');
      setSendMsg(data.message || 'Sent successfully!');
      setBalance(prev => Math.max(0, prev - num));
      setTimeout(() => {
        setShowSendModal(false);
        setSendMsg('');
        setSelectedUsers([]);
        setSendAmount('');
        setSearchQuery('');
      }, 1300);
    } catch (e) {
      setSendMsg(e.message || 'Error sending coins');
    } finally {
      setSending(false);
    }
  }

  async function handleRedeem() {
    const amount = Number(redeemAmount);
    if (!amount || amount < 2000) {
      setStatus({ ok: false, text: 'Minimum 2,000 Mobcoins required.' });
      return;
    }
    if (amount > balance) {
      setStatus({ ok: false, text: 'Insufficient Mobcoins balance.' });
      return;
    }
    if (redeemType === 'CASH' && (!details.bank || !details.account_no || !details.name)) {
      setStatus({ ok: false, text: 'Please fill in all bank details.' });
      return;
    }
    if (redeemType === 'AIRTIME' && (!details.network || !details.phone)) {
      setStatus({ ok: false, text: 'Please enter your network and phone number.' });
      return;
    }

    setSubmitting(true);
    setStatus(null);
    try {
      const res = await apiFetch('/api/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: username,
          amount,
          type: redeemType,
          details: redeemType === 'CASH'
            ? { bank: details.bank, account_no: details.account_no, name: details.name }
            : { network: details.network, phone: details.phone }
        })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || result.message || 'Withdrawal request failed.');
      setStatus({ ok: true, text: 'Withdrawal request submitted! Payouts process weekly.' });
      setBalance(prev => Math.max(0, prev - amount));
      const latest = await apiFetch(`/api/user/payouts?userId=${encodeURIComponent(username)}`);
      if (latest.ok) setPayouts(await latest.json());
      setTimeout(() => {
        setShowRedeem(false);
        setStatus(null);
        setRedeemAmount('');
      }, 1600);
    } catch (err) {
      setStatus({ ok: false, text: err.message || 'Withdrawal request failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  const mine = (posts || []).filter(p => !p.disabled_for_now && !p.disabled);
  const likes = mine.reduce((sum, p) => sum + (Array.isArray(p.likes) ? p.likes.length : 0), 0);
  const milestones = mine.reduce((sum, p) => sum + Math.floor((p.likes?.length || 0) / 5), 0);
  const postMilestones = mine.filter(p => p.type !== 'snap').reduce((sum, p) => sum + Math.floor((p.likes?.length || 0) / 5), 0);
  const snapMilestones = mine.filter(p => p.type === 'snap').reduce((sum, p) => sum + Math.floor((p.likes?.length || 0) / 5), 0);

  function beginWithdrawal() {
    if (!isVerifiedUser) {
      showAlert('Verification required', 'You are not yet eligible to earn or withdraw because your account is not verified. Get verified to unlock withdrawals.');
      return;
    }
    if (balance < 2000) {
      showAlert('Minimum balance', 'You need at least 2,000 Mobcoins (₦200) before requesting a withdrawal.');
      return;
    }
    setStatus(null);
    setShowRedeem(true);
  }

  const nairaValue = (balance * 0.1).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-gray-900">Wallet & Earnings</h2>
          <p className="text-xs text-gray-500">Track your Mobcoins, milestone progress, transfers and cash withdrawals.</p>
        </div>
        <div className="flex items-center gap-2">
          {isVerifiedUser ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 px-3 py-1 text-[11px] font-bold text-brand-700">
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
              Verified Creator
            </span>
          ) : (
            <button
              onClick={() => setTab('verification')}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100 transition-colors"
            >
              Get Verified to Earn
            </button>
          )}
        </div>
      </div>

      {/* Main Dual-Currency Balance Card */}
      <div className="relative rounded-2xl bg-brand-600 text-white p-5 sm:p-6 border border-brand-700/30">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-blue-100">
                {currencyMode === 'naira' ? 'Estimated Naira Value' : 'Mobcoins Balance'}
              </span>
              <button
                type="button"
                onClick={() => setCurrencyMode(prev => prev === 'mobcoin' ? 'naira' : 'mobcoin')}
                className="text-[10px] font-semibold underline text-blue-200 hover:text-white"
              >
                Switch to {currencyMode === 'mobcoin' ? '₦ Naira' : 'Mobcoins'}
              </button>
            </div>

            <div className="mt-2 flex items-baseline gap-3">
              <span className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-none">
                {!showBalance ? '••••••' : (currencyMode === 'naira' ? `₦${nairaValue}` : `${balance.toLocaleString()} MC`)}
              </span>
            </div>

            {/* Sub-currency preview */}
            <p className="mt-2 text-xs font-medium text-blue-100">
              {!showBalance ? '••••••' : (currencyMode === 'mobcoin' ? `≈ ₦${nairaValue} NGN` : `≈ ${balance.toLocaleString()} Mobcoins`)}
              <span className="mx-2 opacity-60">·</span>
              <span className="text-[11px] opacity-90">1 Mobcoin = ₦0.10</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowBalance(prev => !prev)}
            aria-label={showBalance ? 'Hide balance' : 'Show balance'}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors flex-shrink-0"
          >
            {showBalance ? K.Eye : K.EyeOff}
          </button>
        </div>

        {/* Quick action bar inside hero */}
        <div className="mt-5 pt-4 border-t border-white/15 flex flex-wrap items-center gap-2">
          <button
            onClick={() => { setShowSendModal(true); setSendMsg(''); }}
            className="h-9 px-4 rounded-lg bg-white text-brand-700 hover:bg-blue-50 text-xs font-bold transition-colors inline-flex items-center gap-1.5"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>
            Send Coins
          </button>
          <button
            onClick={() => setShowGiftModal(true)}
            className="h-9 px-4 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M3 12h18M12 8a3 3 0 10-3-3 3 3 0 003 3zm0 0a3 3 0 113-3 3 3 0 01-3 3z"/></svg>
            Gift
          </button>
          <button
            onClick={beginWithdrawal}
            className="h-9 px-4 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 ml-auto"
          >
            Withdraw Cash
          </button>
        </div>
      </div>

      {/* Verification Guard Notice */}
      {!isVerifiedUser && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-0.5">
            <p className="font-bold text-amber-950">You are not yet eligible to earn because your account is not verified.</p>
            <p className="text-amber-800 text-[11px]">Get verified to unlock Mobcoin payouts, cash withdrawals to your bank or airtime, and creator bonuses.</p>
          </div>
          <button
            onClick={() => setTab('verification')}
            className="h-9 px-4 bg-brand-600 hover:bg-brand-700 text-white rounded-lg font-bold text-xs shrink-0 self-start sm:self-auto transition-colors"
          >
            Get Verified
          </button>
        </div>
      )}

      {/* Sub-tab Navigation (Progressive UI) */}
      <div className="flex border-b border-gray-200 gap-6">
        <button
          onClick={() => setSubTab('wallet')}
          className={cn(
            'pb-3 text-sm font-bold border-b-2 transition-all flex items-center gap-2',
            subTab === 'wallet' ? 'border-brand-600 text-brand-600' : 'border-transparent text-gray-500 hover:text-gray-900'
          )}
        >
          <span>Wallet</span>
        </button>
        <button
          onClick={() => setSubTab('earnings')}
          className={cn(
            'pb-3 text-sm font-bold border-b-2 transition-all flex items-center gap-2',
            subTab === 'earnings' ? 'border-brand-600 text-brand-600' : 'border-transparent text-gray-500 hover:text-gray-900'
          )}
        >
          <span>Earnings & Withdraw</span>
        </button>
      </div>

      {/* ── Sub-Tab 1: Wallet ── */}
      {subTab === 'wallet' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Mobcoin Rate</p>
              <p className="text-base font-extrabold text-gray-900 mt-1">1 MC = ₦0.10</p>
              <p className="text-[11px] text-gray-500 mt-0.5">Fixed creator conversion rate</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Minimum Payout</p>
              <p className="text-base font-extrabold text-gray-900 mt-1">2,000 MC (₦200)</p>
              <p className="text-[11px] text-gray-500 mt-0.5">Airtime or Bank transfer</p>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-gray-900">How Mobcoins Work</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
              <div className="rounded-lg bg-gray-50 border border-gray-100 p-3">
                <p className="font-bold text-gray-800">Earn from Engagement</p>
                <p className="text-gray-600 mt-1 leading-relaxed">
                  Every 5 likes on your posts or snaps earns you 100 Mobcoins once your account is verified.
                </p>
              </div>
              <div className="rounded-lg bg-gray-50 border border-gray-100 p-3">
                <p className="font-bold text-gray-800">Send & Transfer</p>
                <p className="text-gray-600 mt-1 leading-relaxed">
                  Tip your favorite creators or transfer coins instantly to any friend by their username.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Sub-Tab 2: Earnings & Withdraw ── */}
      {subTab === 'earnings' && (
        <div className="space-y-4">
          {/* Sub-view switcher */}
          <div className="inline-flex gap-1 rounded-lg bg-gray-100 p-1">
            {[
              ['overview', 'Summary'],
              ['milestones', 'Post Milestones'],
              ['history', 'Payout History'],
            ].map(([id, label]) => (
              <button
                key={id}
                onClick={() => setEarningsView(id)}
                className={cn(
                  'h-8 rounded-md px-3 text-xs font-semibold transition-all',
                  earningsView === id ? 'bg-white text-brand-700' : 'text-gray-500 hover:text-gray-900'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {earningsView === 'overview' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 sm:gap-3 text-center">
                <div className="rounded-xl border border-gray-200 bg-white p-3">
                  <p className="text-xl sm:text-2xl font-black text-gray-900">{likes.toLocaleString()}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mt-1">Total Likes</p>
                </div>
                <div className="rounded-xl border border-gray-200 bg-white p-3">
                  <p className="text-xl sm:text-2xl font-black text-gray-900">{milestones.toLocaleString()}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mt-1">Milestones</p>
                </div>
                <div className="rounded-xl border border-gray-200 bg-white p-3">
                  <p className="text-xl sm:text-2xl font-black text-brand-700">{balance.toLocaleString()}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mt-1">Mobcoins</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-gray-200 bg-white p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-800">Post Like Milestones</span>
                    <span className="font-extrabold text-brand-700">{postMilestones} milestones</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1">Total coins earned: {(postMilestones * 100).toLocaleString()} MC</p>
                </div>
                <div className="rounded-xl border border-gray-200 bg-white p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-800">Snap Like Milestones</span>
                    <span className="font-extrabold text-brand-700">{snapMilestones} milestones</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1">Total coins earned: {(snapMilestones * 100).toLocaleString()} MC</p>
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-gray-900">Ready to cash out?</p>
                  <p className="text-xs text-gray-500 mt-0.5">Withdraw your earnings directly to your Nigerian bank account or as mobile airtime.</p>
                </div>
                <button
                  onClick={beginWithdrawal}
                  className="h-10 px-5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs transition-colors shrink-0"
                >
                  Request Withdrawal
                </button>
              </div>
            </div>
          )}

          {earningsView === 'milestones' && (
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-sm font-bold text-gray-900 mb-3">Post Milestone Progress</p>
              {mine.length === 0 ? (
                <p className="py-8 text-center text-xs text-gray-400">Create posts and snaps to begin racking up like milestones.</p>
              ) : (
                <div className="divide-y divide-gray-100">
                  {mine.slice(0, 20).map(post => {
                    const count = post.likes?.length || 0;
                    const progress = count % 5;
                    const completed = Math.floor(count / 5);
                    return (
                      <div key={post.id} className="py-3 flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-gray-800">
                            {String(post.text || 'Media post').replace(/<[^>]*>/g, '').slice(0, 70)}
                          </p>
                          <div className="mt-1 flex items-center justify-between text-[10px] text-gray-500">
                            <span>{count} likes · {progress}/5 toward next 100 MC</span>
                            <span className="font-bold text-brand-700">{completed} milestones completed</span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-100">
                            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(progress / 5) * 100}%` }} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {earningsView === 'history' && (
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-sm font-bold text-gray-900 mb-3">Withdrawal & Payout History</p>
              {loading ? (
                <SkeletonRow />
              ) : payouts.length === 0 ? (
                <p className="py-8 text-center text-xs text-gray-400">No withdrawal requests yet.</p>
              ) : (
                <div className="divide-y divide-gray-100">
                  {payouts.map(payout => (
                    <div key={payout.id} className="py-3 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold text-gray-800">
                          {payout.type === 'CASH' ? 'Bank Transfer' : 'Airtime Top-up'}
                        </p>
                        <p className="text-[10px] text-gray-400">
                          {new Date(payout.created_at).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-extrabold text-gray-900">₦{Number(payout.naira_value || 0).toLocaleString()}</p>
                        <span className="inline-block text-[10px] font-semibold text-brand-700 uppercase">{payout.status || 'Pending'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Send Coins Modal ── */}
      {showSendModal && (
        <>
          <div className="fixed inset-0 bg-black/40 z-[100]" onClick={() => setShowSendModal(false)} />
          <div className="fixed bottom-0 left-0 right-0 md:inset-0 md:flex md:items-center md:justify-center z-[110] pointer-events-none">
            <div className="pointer-events-auto w-full md:max-w-md bg-white rounded-t-2xl md:rounded-2xl border-t md:border border-gray-200 max-h-[90vh] overflow-y-auto p-5">
              <div className="flex items-center justify-between mb-4">
                <p className="text-base font-bold text-gray-900">Send Mobcoins</p>
                <button onClick={() => setShowSendModal(false)} className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100">
                  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5"><path d="M6 18L18 6M6 6l12 12"/></svg>
                </button>
              </div>

              <div className="rounded-lg bg-blue-50 border border-blue-100 px-3 py-2 text-xs text-brand-800 mb-4">
                Available balance: <span className="font-bold">{balance.toLocaleString()} Mobcoins</span>
              </div>

              <label className="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Recipient</label>
              <input
                type="text"
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); handleSearch(e.target.value); }}
                placeholder="Search username…"
                className="w-full h-10 px-3 rounded-lg border border-gray-200 bg-gray-50 text-xs outline-none focus:border-brand-500 mb-2"
              />

              {searchResults.length > 0 && (
                <div className="rounded-lg border border-gray-200 overflow-hidden mb-3 max-h-40 overflow-y-auto">
                  {searchResults.slice(0, 5).map(u => (
                    <button
                      key={u.username}
                      onClick={() => {
                        if (!selectedUsers.some(x => x.username === u.username)) setSelectedUsers([u]);
                        setSearchResults([]);
                        setSearchQuery('');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-gray-50 text-left border-b border-gray-100 last:border-0"
                    >
                      <img src={u.profile_pic || DEFAULT_AVATAR} className="w-7 h-7 rounded-full object-cover" alt="" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-gray-900 truncate">{u.fullname || u.username}</p>
                        <p className="text-[10px] text-gray-400">@{u.username}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {selectedUsers.length > 0 && (
                <div className="flex items-center gap-2 mb-3 bg-brand-50 border border-brand-100 text-brand-800 px-3 py-1.5 rounded-lg text-xs">
                  <span className="font-bold">Sending to:</span>
                  <span>@{selectedUsers[0].username}</span>
                  <button onClick={() => setSelectedUsers([])} className="ml-auto text-brand-600 hover:underline text-[11px] font-bold">Change</button>
                </div>
              )}

              <label className="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Amount in Mobcoins</label>
              <input
                type="number"
                min="1"
                value={sendAmount}
                onChange={e => setSendAmount(e.target.value)}
                placeholder="e.g. 50"
                className="w-full h-10 px-3 rounded-lg border border-gray-200 bg-gray-50 text-xs outline-none focus:border-brand-500 mb-3"
              />

              {sendMsg && (
                <p className={cn("text-xs text-center mb-3 font-semibold", sendMsg.toLowerCase().includes('fail') || sendMsg.toLowerCase().includes('insufficient') ? 'text-red-500' : 'text-green-600')}>
                  {sendMsg}
                </p>
              )}

              <div className="flex gap-2">
                <button onClick={() => setShowSendModal(false)} className="flex-1 h-10 rounded-lg bg-gray-100 text-xs font-bold text-gray-600 hover:bg-gray-200">
                  Cancel
                </button>
                <button
                  onClick={handleSend}
                  disabled={sending || !selectedUsers.length || !sendAmount}
                  className="flex-1 h-10 rounded-lg bg-brand-600 hover:bg-brand-700 text-xs font-bold text-white disabled:opacity-40"
                >
                  {sending ? 'Sending…' : 'Confirm Transfer'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── Gift Modal ── */}
      {showGiftModal && (
        <>
          <div className="fixed inset-0 bg-black/40 z-[100]" onClick={() => setShowGiftModal(false)} />
          <div className="fixed bottom-0 left-0 right-0 md:inset-0 md:flex md:items-center md:justify-center z-[110] pointer-events-none">
            <div className="pointer-events-auto w-full md:max-w-sm bg-white rounded-t-2xl md:rounded-2xl border border-gray-200 p-5 text-center">
              <div className="w-12 h-12 rounded-xl bg-pink-50 text-pink-600 flex items-center justify-center mx-auto mb-3">
                <svg viewBox="0 0 24 24" className="w-6 h-6 fill-none stroke-current" strokeWidth="2"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M3 12h18M12 8a3 3 0 10-3-3 3 3 0 003 3zm0 0a3 3 0 113-3 3 3 0 01-3 3z"/></svg>
              </div>
              <h3 className="text-base font-bold text-gray-900">Coin Gifting</h3>
              <p className="text-xs text-gray-500 mt-1 mb-5 leading-relaxed">
                Send Mobcoins seamlessly using the Transfer tool to share with any creator!
              </p>
              <button
                onClick={() => { setShowGiftModal(false); setShowSendModal(true); }}
                className="w-full h-10 rounded-lg bg-brand-600 hover:bg-brand-700 text-xs font-bold text-white"
              >
                Open Transfer Window
              </button>
            </div>
          </div>
        </>
      )}

      {/* ── Withdrawal BottomSheet ── */}
      <BottomSheet open={showRedeem} onClose={() => setShowRedeem(false)} title="Request Cash Withdrawal" wide>
        <div className="space-y-3 p-4 pb-8">
          <div className="flex gap-1 rounded-lg bg-gray-100 p-1">
            <button
              onClick={() => setRedeemType('CASH')}
              className={cn('h-8 flex-1 rounded-md text-xs font-semibold', redeemType === 'CASH' ? 'bg-white text-brand-700' : 'text-gray-500')}
            >
              Bank Transfer
            </button>
            <button
              onClick={() => setRedeemType('AIRTIME')}
              className={cn('h-8 flex-1 rounded-md text-xs font-semibold', redeemType === 'AIRTIME' ? 'bg-white text-brand-700' : 'text-gray-500')}
            >
              Airtime
            </button>
          </div>

          <label className="block text-xs font-semibold text-gray-600">
            Amount in Mobcoins
            <input
              type="number"
              min="2000"
              value={redeemAmount}
              onChange={e => setRedeemAmount(e.target.value)}
              placeholder="Minimum 2,000"
              className="mt-1 h-10 w-full rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm outline-none focus:border-brand-400"
            />
          </label>
          <p className="text-xs text-gray-500">
            Estimated payout: <strong className="text-gray-900">₦{(Number(redeemAmount || 0) * 0.1).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
          </p>

          {redeemType === 'CASH' ? (
            <div className="space-y-2">
              <input
                value={details.bank}
                onChange={e => setDetails(Object.assign({}, details, { bank: e.target.value }))}
                placeholder="Bank Name (e.g. GTBank, Zenith)"
                className="h-10 w-full rounded-lg border border-gray-200 bg-gray-50 px-3 text-xs"
              />
              <input
                value={details.account_no}
                onChange={e => setDetails(Object.assign({}, details, { account_no: e.target.value }))}
                placeholder="Account Number (10 digits)"
                className="h-10 w-full rounded-lg border border-gray-200 bg-gray-50 px-3 text-xs"
              />
              <input
                value={details.name}
                onChange={e => setDetails(Object.assign({}, details, { name: e.target.value }))}
                placeholder="Account Name"
                className="h-10 w-full rounded-lg border border-gray-200 bg-gray-50 px-3 text-xs"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <select
                value={details.network}
                onChange={e => setDetails(Object.assign({}, details, { network: e.target.value }))}
                className="h-10 w-full rounded-lg border border-gray-200 bg-gray-50 px-3 text-xs"
              >
                <option>MTN</option>
                <option>Airtel</option>
                <option>Glo</option>
                <option>9Mobile</option>
              </select>
              <input
                value={details.phone}
                onChange={e => setDetails(Object.assign({}, details, { phone: e.target.value }))}
                placeholder="Phone number (e.g. 080...)"
                className="h-10 w-full rounded-lg border border-gray-200 bg-gray-50 px-3 text-xs"
              />
            </div>
          )}

          <StatusMsg msg={status} />

          <button
            onClick={handleRedeem}
            disabled={submitting || !redeemAmount}
            className="h-10 w-full rounded-lg bg-brand-600 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-40 transition-colors"
          >
            {submitting ? 'Submitting…' : 'Submit Withdrawal Request'}
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}

// ─── 3. Composer ─────────────────────────────────────────────────────────────
function ComposerTab({ username, setTab, isOrg, accent, isPlus }) {
  return <div className="rounded-lg border border-gray-200 bg-white p-3"><MakePostContent username={username} isPlus={isPlus} onPlusClick={() => setTab("verification")} onToggle={() => { }} /></div>;
}

function CreateWorkspaceTab({ username, posts, setPosts, setTab, isOrg, isPlus, initialTab }) {
  const [active, setActive] = useState(initialTab === "snaps" ? "snaps" : "post");
  const [plusActive, setPlusActive] = useState(false);
  useEffect(() => {
    let current = true;
    async function checkMembership() {
      try {
        const response = await apiFetch("/api/textmob-plus/status?username=" + encodeURIComponent(username));
        const data = response.ok ? await response.json() : null;
        if (current) setPlusActive(!!(isOrg && data && String(data.profile_type || "").toLowerCase() === "organisation" && (data.plus || data.verified)));
      } catch (error) { if (current) setPlusActive(false); }
    }
    if (username) checkMembership(); else setPlusActive(false);
    return () => { current = false; };
  }, [username, isOrg]);
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-bold text-gray-900">Create</h2><p className="text-xs text-gray-500">Write a post or manage your Snaps.</p></div>{plusActive && <span className="rounded-full border border-brand-100 bg-brand-50 px-2 py-1 text-[10px] font-bold text-brand-700">PLUS TOOLS</span>}</div>
    <div className="inline-flex gap-1 rounded-lg bg-gray-100 p-1"><button onClick={() => setActive("post")} className={cn("h-8 rounded-md px-4 text-xs font-semibold",active==="post"?"bg-white text-brand-700":"text-gray-500")}>Write post</button><button onClick={() => setActive("snaps")} className={cn("h-8 rounded-md px-4 text-xs font-semibold",active==="snaps"?"bg-white text-brand-700":"text-gray-500")}>Snap Studio</button></div>
    {active === "post" ? <ComposerTab username={username} setTab={setTab} isOrg={isOrg} isPlus={plusActive}/> : <SnapsTab posts={posts} setPosts={setPosts} username={username} setTab={setTab} isOrg={isOrg} accent="bg-brand-600" accentText="text-brand-600"/>}
  </div>;
}

// ─── 4. Edit Profile ─────────────────────────────────────────────────────────
function EditProfileTab({ profile, setProfile, username, isOrg, accent, accentText }) {
  const [fields, setFields] = useState({
    fullName: profile?.fullname || '',
    username: profile?.username || username || '',
    phone: profile?.phone || '',
    email: profile?.email || '',
    biography: profile?.biography || '',
    website: profile?.website || '',
    location: profile?.location || '',
    contactEmail: profile?.contact_email || '',
    contactPhone: profile?.contact_phone || '',
    orgDescription: profile?.org_description || '',
    interests: Array.isArray(profile?.interests) ? profile.interests.join(', ') : (profile?.interests || ''),
  });
  const [prefs, setPrefs] = useState({
    private_account: profile?.private_account === true || String(profile?.private_account) === 'true',
    show_activity_status: profile?.show_activity_status === undefined ? true : profile?.show_activity_status === true || String(profile?.show_activity_status) === 'true',
    allow_message_requests: profile?.allow_message_requests === undefined ? true : profile?.allow_message_requests === true || String(profile?.allow_message_requests) === 'true',
    email_notifications: profile?.email_notifications === undefined ? true : profile?.email_notifications === true || String(profile?.email_notifications) === 'true',
    push_notifications: profile?.push_notifications === undefined ? true : profile?.push_notifications === true || String(profile?.push_notifications) === 'true',
  });
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [usernameMsg, setUsernameMsg] = useState(null);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(profile?.profile_pic || DEFAULT_AVATAR);
  const [coverPreview, setCoverPreview] = useState(profile?.cover_photo || '');
  const [coverSaving, setCoverSaving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(window.location.hash === '#check-password');
  const [passwordFields, setPasswordFields] = useState({ current: '', newPw: '', confirm: '' });
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordStatusMsg, setPasswordStatusMsg] = useState(null);
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [modeModalOpen, setModeModalOpen] = useState(false);
  const [migrationModalOpen, setMigrationModalOpen] = useState(false);
  const [modeSaving, setModeSaving] = useState(false);

  useEffect(() => {
    if (profile?.cover_photo !== undefined) {
      setCoverPreview(profile.cover_photo || '');
    }
  }, [profile?.cover_photo]);

  function handlePhotoChange(e) {
    const file = e.target.files[0];
    if (file) { setPhotoFile(file); setPhotoPreview(URL.createObjectURL(file)); }
  }

  async function handleCoverChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCoverPreview(URL.createObjectURL(file));
    setCoverSaving(true);
    try {
      const formData = new FormData();
      formData.append('coverPhoto', file);
      const res = await apiFetch(`/profile/${username}/cover-photo`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to upload cover photo');
      if (data.cover_photo) {
        setCoverPreview(data.cover_photo);
        setProfile(prev => ({ ...prev, cover_photo: data.cover_photo }));
      }
      setStatusMsg({ text: 'Cover photo updated!', ok: true });
    } catch (err) {
      setStatusMsg({ text: err.message || 'Failed to upload cover photo', ok: false });
    } finally {
      setCoverSaving(false);
    }
  }

  async function handleCoverRemove() {
    if (!confirm('Remove cover photo?')) return;
    setCoverSaving(true);
    try {
      const res = await apiFetch(`/profile/${username}/cover-photo/remove`, {
        method: 'POST',
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Failed to remove cover photo');
      }
      setCoverPreview('');
      setProfile(prev => ({ ...prev, cover_photo: '' }));
      setStatusMsg({ text: 'Cover photo removed', ok: true });
    } catch (err) {
      setStatusMsg({ text: err.message || 'Failed to remove cover photo', ok: false });
    } finally {
      setCoverSaving(false);
    }
  }

  async function handleProfileUpdate(e) {
    e.preventDefault();
    setSaving(true); setStatusMsg(null);
    try {
      const formData = new FormData();
      if (fields.fullName) formData.append('fullName', fields.fullName);
      formData.append('phone', fields.phone || '');
      if (fields.email) formData.append('email', fields.email);
      formData.append('biography', fields.biography || '');
      formData.append('website', fields.website || '');
      formData.append('location', fields.location || '');
      formData.append('contactEmail', fields.contactEmail || '');
      formData.append('contactPhone', fields.contactPhone || '');
      formData.append('orgDescription', fields.orgDescription || '');
      formData.append('interests', JSON.stringify((fields.interests || '').split(',').map(i => i.trim()).filter(Boolean)));
      Object.entries(prefs).forEach(([key, value]) => formData.append(key, value ? 'true' : 'false'));
      if (photoFile) formData.append('profilePicture', photoFile);
      const res = await apiFetch(`/profile/${username}/update`, { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed');
      setProfile(prev => ({ ...prev, ...data.updatedFields }));
      if (data.updatedFields?.profile_pic) {
        setPhotoPreview(data.updatedFields.profile_pic);
        localStorage.setItem('cached_profile_pic', data.updatedFields.profile_pic);
      }
      setStatusMsg({ text: 'Profile updated!', ok: true });
    } catch (err) { setStatusMsg({ text: err.message, ok: false }); }
    finally { setSaving(false); }
  }

  async function handleUsernameChange() {
    const next = (fields.username || '').trim().replace(/^@/, '').toLowerCase();
    if (!/^[A-Za-z0-9_]{3,30}$/.test(next)) {
      setUsernameMsg({ text: 'Use 3–30 letters, numbers or underscores.', ok: false });
      return;
    }
    if (next === username) {
      setUsernameMsg({ text: 'That is already your username.', ok: false });
      return;
    }
    setUsernameSaving(true);
    setUsernameMsg(null);
    try {
      const res = await apiFetch(`/profile/${encodeURIComponent(username)}/change-username`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newUsername: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to change username');

      const applied = data.username || next;

      try {
        const saved = JSON.parse(localStorage.getItem('textmobSavedAccounts') || '[]');
        if (Array.isArray(saved)) {
          localStorage.setItem('textmobSavedAccounts', JSON.stringify(saved.map(account =>
            account && String(account.username).toLowerCase() === String(username).toLowerCase()
              ? { ...account, username: applied }
              : account
          )));
        }
        Object.keys(localStorage)
          .filter(key => key.startsWith('tmob_cache_'))
          .forEach(key => localStorage.removeItem(key));
      } catch (_) { }
      setProfile(prev => ({ ...prev, username: applied }));
      setFields(prev => ({ ...prev, username: applied }));
      window.dispatchEvent(new CustomEvent('textmob-username-changed', { detail: { oldUsername: username, newUsername: applied } }));
      setUsernameMsg({ text: `Username changed to @${applied}. Reloading…`, ok: true });
      setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      setUsernameMsg({ text: err.message, ok: false });
    } finally {
      setUsernameSaving(false);
    }
  }

  async function checkMyPassword() {
    if (!passwordFields.current || passwordSaving) return;
    setPasswordSaving(true);
    setPasswordStatusMsg(null);
    try {
      const response = await apiFetch('/api/asilfcismail/check-password', {
        method: 'POST', credentials:'include',
        body: JSON.stringify({ password: passwordFields.current }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not verify your password.');
      setPasswordStatusMsg({ ok: result.matches, text: result.matches ? 'Password confirmed. No changes made.' : 'That password does not match.' });
    } catch (error) {
      setPasswordStatusMsg({ ok: false, text: error.message });
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handlePasswordChange(e) {
    e.preventDefault();
    if (!passwordFields.current) return setPasswordStatusMsg({ text: 'Enter your current password', ok: false });
    if (passwordFields.newPw.length < 8) return setPasswordStatusMsg({ text: 'New password needs at least 8 characters', ok: false });
    if (!/[A-Z]/.test(passwordFields.newPw)) return setPasswordStatusMsg({ text: 'Add at least one uppercase letter', ok: false });
    if (!/\d/.test(passwordFields.newPw)) return setPasswordStatusMsg({ text: 'Add at least one number', ok: false });
    if (passwordFields.newPw !== passwordFields.confirm) return setPasswordStatusMsg({ text: "Passwords don't match", ok: false });
    setPasswordSaving(true); setPasswordStatusMsg(null);
    try {
      const res = await apiFetch(`/profile/${username}/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: passwordFields.current, newPassword: passwordFields.newPw }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to change password');
      setPasswordStatusMsg({ text: 'Password updated!', ok: true });
      setPasswordFields({ current: '', newPw: '', confirm: '' });
      setTimeout(() => setPasswordModalOpen(false), 1200);
    } catch (err) { setPasswordStatusMsg({ text: err.message, ok: false }); }
    finally { setPasswordSaving(false); }
  }
  async function handleModeSwitch(newType, migrate = false) {
    setModeSaving(true);
    try {
      // Migrate friends if requested
      if (migrate) {
        await apiFetch('/api/migrate-friends', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username })
        });
      }

      // 2. Send the correct backend value ('Organisation' or 'Individual')
      const res = await apiFetch(`/profile/${username}/update-type`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile_type: newType }), 
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to switch mode');

      // 3. Update local state with the exact value returned by the server
      const updatedType = data.profile_type;
      setProfile(prev => ({ ...prev, profile_type: updatedType }));

      // 4. Show the clean display text to the user
      const uiDisplayText = updatedType === 'Organisation' ? 'Organisation' : 'Personal';
      setStatusMsg({ text: `Switched to ${uiDisplayText}!`, ok: true });

    } catch (err) {
      setStatusMsg({ text: err.message, ok: false });
    } finally {
      setModeSaving(false);
      setModeModalOpen(false);
    }
  }

  return (
    <>
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Edit Profile</h2>
        <p className="text-xs text-gray-400 mt-0.5">Photos, personal details and account settings</p>
      </div>

      {/* Photo */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 flex items-center gap-4">
        <img src={photoPreview} alt="" className="w-16 h-16 rounded-lg object-cover border border-gray-200 flex-shrink-0" />
        <div>
          <p className="text-sm font-medium text-gray-900 mb-2">Profile photo</p>
          <label className={cn("h-9 px-4 rounded-lg border text-xs font-medium flex items-center justify-center cursor-pointer transition-colors", isOrg ? "border-brand-600 text-brand-600 hover:bg-brand-50" : "border-brand-600 text-brand-600 hover:bg-brand-50")}>
            Change photo
            <input type="file" accept="image/*" className="hidden" onChange={handlePhotoChange} />
          </label>
        </div>
      </div>

      {/* Cover Photo */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="relative h-28 md:h-36 bg-gray-100">
          {coverPreview ? (
            <img src={coverPreview} alt="Cover" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-gray-400 bg-gray-50">
              <span className="mb-1">{K.Image || K.Camera}</span>
              <span className="text-xs font-medium">No cover photo</span>
            </div>
          )}
          {coverSaving && (
            <div className="absolute inset-0 bg-black/40 flex items-center justify-center text-white text-xs font-semibold">
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
              Uploading...
            </div>
          )}
        </div>
        <div className="p-3.5 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-gray-900">Cover photo</p>
            <p className="text-xs text-gray-400">Recommended 1200 × 400px</p>
          </div>
          <div className="flex items-center gap-2">
            <label className={cn("h-8 px-3.5 rounded-lg border text-xs font-semibold flex items-center justify-center cursor-pointer transition-colors", isOrg ? "border-brand-600 text-brand-600 hover:bg-brand-50" : "border-brand-600 text-brand-600 hover:bg-brand-50")}>
              {coverPreview ? 'Change' : 'Add'}
              <input type="file" accept="image/*" className="hidden" onChange={handleCoverChange} disabled={coverSaving} />
            </label>
            {coverPreview && (
              <button
                type="button"
                onClick={handleCoverRemove}
                disabled={coverSaving}
                className="h-8 px-3 rounded-lg border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors"
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Account type */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <p className="text-sm font-medium text-gray-900">Account type</p>
            {isOrg && <span className="text-[9px] font-bold text-white bg-brand-600 rounded px-1 py-px">ORG</span>}
          </div>
          <p className="text-xs text-gray-400">{isOrg ? 'Organisation account' : 'Personal account'}</p>
        </div>
        <button onClick={() => setModeModalOpen(true)} className="h-9 px-4 rounded-lg bg-gray-100 text-xs font-medium text-gray-700 hover:bg-gray-200 transition-colors">Switch</button>
      </div>

      {/* Username */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
        <div>
          <p className="text-sm font-medium text-gray-900">Username</p>
          <p className="text-xs text-gray-400 mt-0.5">Your profile link stays the same; this changes your @handle.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">@</span>
            <input
              type="text"
              value={fields.username}
              onChange={e => setFields(prev => ({ ...prev, username: e.target.value.replace(/\s/g, '') }))}
              className="w-full h-11 pl-7 pr-3 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors"
              placeholder="username"
            />
          </div>
          <button
            type="button"
            onClick={handleUsernameChange}
            disabled={usernameSaving || (fields.username || '').trim().replace(/^@/, '') === username}
            className="h-11 px-4 rounded-lg bg-brand-600 text-white text-xs font-bold disabled:opacity-40 transition-colors hover:bg-brand-700"
          >
            {usernameSaving ? 'Saving…' : 'Change'}
          </button>
        </div>
        <StatusMsg msg={usernameMsg} />
      </div>

      {/* Profile form */}
      <form onSubmit={handleProfileUpdate} className="bg-white border border-gray-200 rounded-lg p-4 space-y-4">
        <p className="text-xs font-semibold text-gray-500">Personal details</p>
        <div>
          <label className="text-xs font-medium text-gray-600 block mb-1">Display name</label>
          <input type="text" placeholder="Your display name" value={fields.fullName} onChange={e => setFields(prev => ({ ...prev, fullName: e.target.value }))} className="w-full h-11 px-4 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Login phone</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">{K.Phone}</span>
              <input type="tel" placeholder="+234..." value={fields.phone} onChange={e => setFields(prev => ({ ...prev, phone: e.target.value }))} className="w-full pl-9 pr-3 h-11 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Login email</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">{K.Mail}</span>
              <input type="email" placeholder="email@example.com" value={fields.email} onChange={e => setFields(prev => ({ ...prev, email: e.target.value }))} className="w-full pl-9 pr-3 h-11 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
            </div>
          </div>
        </div>
        {fields.email.trim().toLowerCase()===(profile?.email||'').trim().toLowerCase()
          ? <VerifyEmail key={profile?.email || username}/> : <p className="text-sm text-gray-600">Save your email before verifying it.</p>}
        <div>
          <label className="text-xs font-medium text-gray-600 block mb-1">Bio</label>
          <textarea placeholder="Tell people about yourself…" rows={3} value={fields.biography} onChange={e => setFields(prev => ({ ...prev, biography: e.target.value }))} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors resize-none leading-relaxed" />
        </div>

        <p className="text-xs font-semibold text-gray-500 pt-1">Links & contact</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Website</label>
            <input type="url" placeholder="https://example.com" value={fields.website} onChange={e => setFields(prev => ({ ...prev, website: e.target.value }))} className="w-full h-11 px-4 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Location <span className="text-gray-300">(optional)</span></label>
            <input type="text" placeholder="City, Country" value={fields.location} onChange={e => setFields(prev => ({ ...prev, location: e.target.value }))} className="w-full h-11 px-4 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Public contact email</label>
            <input type="email" placeholder="hello@example.com" value={fields.contactEmail} onChange={e => setFields(prev => ({ ...prev, contactEmail: e.target.value }))} className="w-full h-11 px-4 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Public contact phone</label>
            <input type="tel" placeholder="+234..." value={fields.contactPhone} onChange={e => setFields(prev => ({ ...prev, contactPhone: e.target.value }))} className="w-full h-11 px-4 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
          </div>
        </div>

        <p className="text-xs font-semibold text-gray-500 pt-1">About you</p>
        <div>
          <label className="text-xs font-medium text-gray-600 block mb-1">Description</label>
          <textarea placeholder="A longer description for your about section…" rows={3} value={fields.orgDescription} onChange={e => setFields(prev => ({ ...prev, orgDescription: e.target.value }))} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors resize-none leading-relaxed" />
        </div>
        <div>
          <label className="text-xs font-medium text-gray-600 block mb-1">Interests / categories</label>
          <input type="text" placeholder="Technology, Design, Music" value={fields.interests} onChange={e => setFields(prev => ({ ...prev, interests: e.target.value }))} className="w-full h-11 px-4 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-colors" />
          <p className="mt-1 text-[11px] text-gray-400">Separate with commas. These show as chips on your profile.</p>
        </div>

        <StatusMsg msg={statusMsg} />
        <button type="submit" disabled={saving} className={cn('w-full h-11 rounded-lg text-white text-sm font-semibold disabled:opacity-50 transition-all', accent)}>
          {saving ? 'Saving...' : 'Save changes'}
        </button>
      </form>

      {/* Privacy & notifications */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-4">
        <div>
          <p className="text-sm font-medium text-gray-900">Privacy & notifications</p>
          <p className="text-xs text-gray-400 mt-0.5">Saved with your profile settings.</p>
        </div>
        {[
          { key: 'private_account', title: 'Private account', desc: 'Only approved connections can see your posts.' },
          { key: 'show_activity_status', title: 'Activity status', desc: 'Let connections see when you are active.' },
          { key: 'allow_message_requests', title: 'Message requests', desc: 'Allow people you do not follow to request a chat.' },
          { key: 'email_notifications', title: 'Email notifications', desc: 'Send important activity summaries by email.' },
          { key: 'push_notifications', title: 'Push notifications', desc: 'Notify you about likes, comments and messages.' },
        ].map(item => (
          <div key={item.key} className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-gray-900">{item.title}</p>
              <p className="text-xs text-gray-400 mt-0.5">{item.desc}</p>
            </div>
            <Toggle
              checked={!!prefs[item.key]}
              onChange={value => setPrefs(prev => ({ ...prev, [item.key]: value }))}
              label={item.title}
            />
          </div>
        ))}
        <p className="text-[11px] text-gray-400">Tap Save changes above to persist these preferences.</p>
      </div>

      {/* Password */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center text-gray-400">{K.Lock}</div>
          <div>
            <p className="text-sm font-medium text-gray-900">Password</p>
            <p className="text-xs text-gray-400">Change your login password</p>
          </div>
        </div>
        <button onClick={() => { setPasswordModalOpen(true); setPasswordStatusMsg(null); setPasswordFields({ current: '', newPw: '', confirm: '' }); }} className="h-9 px-4 rounded-lg border border-gray-200 text-xs font-medium text-gray-600 hover:bg-gray-50 transition-colors">Change</button>
      </div>

      {/* Password modal */}
      <BottomSheet open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} title="Change password" wide>
        <form onSubmit={handlePasswordChange} className="px-5 py-4 space-y-4 pb-10">
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Current password</label>
            <div className="relative">
              <input type={showCurrentPw ? 'text' : 'password'} placeholder="Your current password" autoComplete="current-password" disabled={passwordSaving} value={passwordFields.current} onChange={e => { setPasswordStatusMsg(null); setPasswordFields(prev => ({ ...prev, current: e.target.value })); }} className="w-full px-4 h-11 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-all pr-11" />
              <button type="button" onClick={() => setShowCurrentPw(p => !p)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">{showCurrentPw ? K.EyeOff : K.Eye}</button>
            </div>
            <button type="button" disabled={!passwordFields.current || passwordSaving} onClick={checkMyPassword}
              className="min-h-11 text-sm font-semibold text-brand-600 disabled:opacity-50">Check my password</button>
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">New password</label>
            <div className="relative">
              <input type={showNewPw ? 'text' : 'password'} placeholder="At least 8 characters" value={passwordFields.newPw} onChange={e => setPasswordFields(prev => ({ ...prev, newPw: e.target.value }))} className="w-full px-4 h-11 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-all pr-11" />
              <button type="button" onClick={() => setShowNewPw(p => !p)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">{showNewPw ? K.EyeOff : K.Eye}</button>
            </div>
            {passwordFields.newPw.length > 0 && (
              <div className="flex gap-1.5 mt-2 flex-wrap">
                {[{ label: '8+ chars', ok: passwordFields.newPw.length >= 8 }, { label: 'Uppercase', ok: /[A-Z]/.test(passwordFields.newPw) }, { label: 'Number', ok: /\d/.test(passwordFields.newPw) }].map(item => (
                  <span key={item.label} className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full border', item.ok ? 'bg-green-50 border-green-200 text-green-600' : 'bg-gray-50 border-gray-200 text-gray-400')}>
                    {item.ok ? '✓ ' : '○ '}{item.label}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Confirm new password</label>
            <input type="password" placeholder="Repeat new password" value={passwordFields.confirm} onChange={e => setPasswordFields(prev => ({ ...prev, confirm: e.target.value }))} className="w-full px-4 h-11 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-brand-400 focus:bg-white transition-all" />
          </div>
          <StatusMsg msg={passwordStatusMsg} />
          <div className="flex gap-3">
            <button type="button" onClick={() => setPasswordModalOpen(false)} className="flex-1 h-11 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-all">Cancel</button>
            <button type="submit" disabled={passwordSaving} className={cn('flex-1 h-11 rounded-lg text-white text-sm font-semibold disabled:opacity-50 transition-all', accent)}>{passwordSaving ? 'Saving...' : 'Update password'}</button>
          </div>
        </form>
      </BottomSheet>

      {/* Switch mode modal */}
      <BottomSheet open={modeModalOpen} onClose={() => setModeModalOpen(false)} title="Switch account type">
        <div className="px-5 py-4 space-y-3 pb-10">
          {/* Personal */}
          <div className={cn('border-2 rounded-lg p-4 transition-all', !isOrg ? 'bg-brand-50 border-brand-200' : 'bg-white border-gray-200')}>
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-brand-100 flex items-center justify-center text-brand-600 flex-shrink-0">{K.Profile}</div>
              <div className="flex-1">
                <p className="text-sm font-semibold text-gray-900">Personal</p>
                <p className="text-xs text-gray-500 mt-0.5">Standard access for social discovery and connection.</p>
              </div>
              {!isOrg && <span className="text-brand-600 flex-shrink-0">{K.Check}</span>}
            </div>
            {isOrg && <button onClick={() => handleModeSwitch('Individual')} disabled={modeSaving} className="w-full mt-3 h-9 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 disabled:opacity-50 bg-white hover:bg-gray-50 transition-all">{modeSaving ? 'Switching...' : 'Switch to Personal'}</button>}
          </div>
          {/* Organisation */}
          <div className={cn('border-2 rounded-lg p-4 transition-all', isOrg ? 'bg-brand-50 border-brand-100' : 'bg-white border-gray-200')}>
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-brand-100 flex items-center justify-center text-brand-600 flex-shrink-0">{K.Bolt}</div>
              <div className="flex-1">
                <div className="flex items-center gap-1.5 mb-0.5">
                  <p className="text-sm font-semibold text-gray-900">Organisation</p>
                  <span className="text-[9px] font-bold text-white bg-brand-600 rounded px-1 py-px">ORG</span>
                </div>
                <p className="text-xs text-gray-500">Unlocks earnings, detailed analytics and creator tools.</p>
              </div>
              {isOrg && <span className="text-brand-600 flex-shrink-0">{K.Check}</span>}
            </div>
            {!isOrg && <button onClick={() => { setMigrationModalOpen(true); }} disabled={modeSaving} className="w-full mt-3 h-9 rounded-lg bg-brand-600 text-white text-xs font-medium disabled:opacity-50 transition-all">Switch to Organisation</button>}
          </div>

          {/* Migration Confirmation Modal */}
          {migrationModalOpen && (
            <div className="fixed inset-0 bg-black/40 z-[200] flex items-center justify-center p-4" onClick={() => setMigrationModalOpen(false)}>
              <div className="bg-white p-6 rounded-lg w-full max-w-sm border border-gray-200" onClick={e => e.stopPropagation()}>
                <h3 className="text-lg font-bold mb-2">Migrate Friends?</h3>
                <p className="text-sm text-gray-600 mb-6">Do you want to migrate your friends to followers for your new Organisation account?</p>
                <div className="flex gap-3">
                  <button onClick={() => { setMigrationModalOpen(false); handleModeSwitch('Organisation', true); }} className="flex-1 h-11 bg-brand-600 text-white rounded-lg font-bold">Yes, migrate</button>
                  <button onClick={() => { setMigrationModalOpen(false); handleModeSwitch('Organisation', false); }} className="flex-1 h-11 bg-gray-100 text-gray-700 rounded-lg font-bold">No, skip</button>
                </div>
              </div>
            </div>
          )}
          <p className="text-xs text-gray-400 text-center">You can switch back at any time.</p>
        </div>
      </BottomSheet>
    </div>
    </>
  );
}

// ─── 5. Posts ─────────────────────────────────────────────────────────────────
function PostsTab({ posts, setPosts, username, setTab, profile, setProfile }) {
  const [editingPost, setEditingPost] = useState(null);
  const [editText, setEditText] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [boostingPost, setBoostingPost] = useState(null);
  const [boostAmount, setBoostAmount] = useState(1);
  const [boosting, setBoosting] = useState(false);
  const [balance, setBalance] = useState(0);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('newest');
  const [view, setView] = useState('list');
  const [viewersPost, setViewersPost] = useState(null);
  const [viewers, setViewers] = useState([]);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [pinnedId, setPinnedId] = useState(profile?.pinned_post_id || null);
  const [pinSaving, setPinSaving] = useState(false);

  useEffect(() => {
    setPinnedId(profile?.pinned_post_id || null);
  }, [profile?.pinned_post_id]);
  // Mirror the feed: hidden/moderated posts never surface in the manager either.
  const visible = posts.filter(p => p.type !== 'snap' && p.disabled_for_now !== true && p.disabled !== true);
  const likeCount = p => p.likes?.length || 0;
  const earnedOf = p => Math.floor(likeCount(p) / 5) * 100;
  const progressOf = p => likeCount(p) % 5;
  const filtered = visible
    .filter(p => {
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (p.text?.replace(/<[^>]*>/g, '').toLowerCase().includes(q) || (p.type || '').toLowerCase().includes(q));
    })
    .sort((a, b) => {
      if (sort === 'liked') return likeCount(b) - likeCount(a);
      if (sort === 'closest') return (5 - progressOf(b)) - (5 - progressOf(a));
      if (sort === 'earned') return earnedOf(b) - earnedOf(a);
      return new Date(b.created_at) - new Date(a.created_at);
    });
  const totalEarned = visible.reduce((s, p) => s + earnedOf(p), 0);

  useEffect(() => {
    apiFetch(`/api/user/stats?username=${encodeURIComponent(username)}`).then(r => r.ok ? r.json() : { mobcoins: 0 }).then(d => setBalance(d.mobcoins || 0)).catch(() => {});
  }, [username]);

  async function saveEdit() {
    setSaving(true);
    try {
      const res = await apiFetch('/edit-post', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: editingPost.id, username: username, content: editText, content_format: editingPost.content_format === "legacy" ? "legacy" : "markdown" }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      setPosts(prev => prev.map(p => p.id === editingPost.id ? { ...p, text: editText, content_format: editingPost.content_format === "legacy" ? "legacy" : "markdown" } : p));
      setEditingPost(null);
    } catch (err) { alert(err.message); }
    finally { setSaving(false); }
  }

  async function deletePost(postId) {
    if (!confirm('Delete this post permanently?')) return;
    setDeletingId(postId);
    try {
      const res = await apiFetch(`/delete-post?postId=${encodeURIComponent(postId)}`, { method: 'DELETE' });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      setPosts(prev => prev.filter(p => p.id !== postId));
    } catch (err) { alert(err.message); }
    finally { setDeletingId(null); }
  }

  async function handleBoost() {
    if (!boostingPost || boostAmount < 1) return;
    const cost = boostAmount * 100;
    if (balance < cost) { alert(`Insufficient balance. You need ${cost.toLocaleString()} mobcoins but have ${balance.toLocaleString()}.`); return; }
    setBoosting(true);
    try {
      const res = await apiFetch('/api/boost-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: boostingPost.id, username, boostAmount }),
      });
      const d = await res.json();
      if (d.error) throw new Error(d.error);
      setBalance(prev => prev - cost);
      const fresh = await apiFetch(`/get-user-posts?username=${encodeURIComponent(username)}&viewer=${encodeURIComponent(username)}`);
      if (fresh.ok) setPosts(await fresh.json());
      setBoostingPost(null);
      setBoostAmount(1);
      alert(`Boosted! +${boostAmount} pts (cost: ${cost.toLocaleString()} mobcoins).`);
    } catch (err) { alert(err.message); }
    finally { setBoosting(false); }
  }

  async function openViewers(post) {
    setViewersPost(post);
    setViewers([]);
    setViewersLoading(true);
    try {
      const res = await apiFetch(`/post-viewers?postId=${encodeURIComponent(post.id)}&username=${encodeURIComponent(username)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load viewers');
      setViewers(Array.isArray(data.viewers) ? data.viewers : []);
    } catch (err) {
      setViewers([]);
    } finally {
      setViewersLoading(false);
    }
  }

  async function togglePin(post) {
    if (pinSaving) return;
    setPinSaving(true);
    const next = pinnedId === post.id ? null : post.id;
    try {
      const res = await apiFetch('/pin-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, postId: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update pinned post');
      setPinnedId(next);
      setProfile(prev => ({ ...prev, pinned_post_id: next }));
    } catch (err) {
      alert(err.message);
    } finally {
      setPinSaving(false);
    }
  }

  if (!visible.length) {
    return (
      <div className="flex flex-col items-center py-16 gap-3 text-center">
        <div className="w-12 h-12 rounded-lg bg-gray-100 flex items-center justify-center text-gray-300">{K.Posts}</div>
        <p className="text-sm font-semibold text-gray-500">No posts yet</p>
        <p className="text-xs text-gray-400 max-w-[180px] leading-relaxed">Create your first post to get started.</p>
        <button onClick={() => setTab('composer')} className="mt-1 h-10 px-6 bg-brand-600 text-white rounded-lg text-sm font-medium transition-all">New post</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">My Posts</h2>
          <p className="text-xs text-gray-400 mt-0.5">{visible.length} posts · {totalEarned.toLocaleString()} coins earned from likes</p>
        </div>
        <button onClick={() => setTab('composer')} className="h-9 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold flex-shrink-0 transition-colors">New post</button>
      </div>

      {/* Milestone explainer */}
      <div className="bg-brand-50 border border-brand-100 rounded-lg px-4 py-3 flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-brand-100 text-brand-600 flex items-center justify-center flex-shrink-0">{K.Coin}</div>
        <p className="text-xs text-brand-800 leading-relaxed"><strong>Every 5 likes = 100 Mobcoins.</strong> Each post earns at every five-like milestone (5, 10, 15, 20…).</p>
      </div>

      {/* Toolbar: search + sort + view toggle */}
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search your posts…"
          className="flex-1 h-10 px-4 bg-white border border-gray-200 rounded-lg text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 transition-all"
        />
        <div className="flex gap-2">
          <select
            value={sort}
            onChange={e => setSort(e.target.value)}
            className="flex-1 sm:flex-none h-10 px-3 bg-white border border-gray-200 rounded-lg text-xs font-medium text-gray-700 outline-none focus:border-brand-400 transition-all"
          >
            <option value="newest">Newest</option>
            <option value="liked">Most liked</option>
            <option value="closest">Closest to payout</option>
            <option value="earned">Top earning</option>
          </select>
          <div className="flex p-1 bg-gray-100 rounded-lg">
            <button onClick={() => setView('list')} className={cn('h-8 px-3 rounded-lg text-xs font-semibold transition-all', view === 'list' ? 'bg-white text-gray-900' : 'text-gray-500')}>List</button>
            <button onClick={() => setView('grid')} className={cn('h-8 px-3 rounded-lg text-xs font-semibold transition-all', view === 'grid' ? 'bg-white text-gray-900' : 'text-gray-500')}>Grid</button>
          </div>
        </div>
      </div>

      {filtered.length === 0 && (
        <div className="py-12 text-center text-xs text-gray-400">No posts match “{query}”. <button onClick={() => setQuery('')} className="text-brand-600 font-semibold">Clear search</button></div>
      )}

      <div className={cn(view === 'grid' && 'grid grid-cols-1 sm:grid-cols-2 gap-4', view === 'list' && 'space-y-4')}>
      {filtered.map(post => (
        <div key={post.id} className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          <div className="flex justify-between items-start">
            <div>
              <p className="flex items-center gap-1.5 text-sm font-medium text-gray-900 capitalize">
                {post.type || 'Post'}
                {pinnedId === post.id && <span className="rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-600">Pinned</span>}
              </p>
              <p className="text-xs text-gray-400 mt-0.5">{new Date(post.created_at).toLocaleDateString()} · {new Date(post.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
            </div>
            <div className="flex items-center gap-1.5">
              <button onClick={() => togglePin(post)} disabled={pinSaving} title={pinnedId === post.id ? 'Unpin post' : 'Pin post'} className={cn('w-8 h-8 rounded-lg flex items-center justify-center transition-all disabled:opacity-40', pinnedId === post.id ? 'bg-brand-600 text-white' : 'text-gray-400 bg-gray-100 hover:bg-brand-600 hover:text-white')}>{K.Star}</button>
              <button onClick={() => window.Lexum ? window.Lexum.navigate(`/post/${post.id}`) : (window.location.href = `/post/${post.id}`)} className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 bg-gray-100 hover:bg-brand-600 hover:text-white transition-all">{K.Link}</button>
              <button onClick={() => { setEditingPost(post); setEditText(post.text?.replace(/<[^>]*>/g, '') || ''); }} className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 bg-gray-100 hover:bg-gray-700 hover:text-white transition-all">{K.Edit}</button>
              <button onClick={() => deletePost(post.id)} disabled={deletingId === post.id} className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 bg-gray-100 hover:bg-red-600 hover:text-white transition-all disabled:opacity-40">{K.Trash}</button>
            </div>
          </div>

          <div className="text-sm text-gray-700 leading-relaxed bg-gray-50 p-3 rounded-lg border border-gray-100">
            <RichText html={post.text} />
          </div>

          {post.media?.[0] && (
            <div className="rounded-lg overflow-hidden aspect-video bg-gray-100">
              {/\.(mp4|webm|ogg)/i.test(post.media[0])
                ? <video src={post.media[0]} className="w-full h-full object-cover" muted />
                : <img src={post.media[0]} alt="" className="w-full h-full object-cover" />}
            </div>
          )}

          <div className="flex items-center gap-4 text-xs text-gray-400">
            <span className="flex items-center gap-1"><span className="text-red-500">{K.Heart}</span>{post.likes?.length || 0} likes</span>
            <span className="flex items-center gap-1"><span className="text-brand-500">{K.Chat}</span>{post.comments?.length || 0} comments</span>
            <button type="button" onClick={() => openViewers(post)} className="flex items-center gap-1 rounded-full px-1.5 py-0.5 -mx-1.5 transition-colors hover:bg-gray-100 hover:text-brand-600">
              <span className="text-gray-500">
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current inline" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" /><circle cx="12" cy="12" r="3" /></svg>
              </span>
              {post.view_count ?? (Array.isArray(post.views) ? post.views.length : 0)} views
            </button>
            {post.type === 'poll' && <span className="bg-brand-100 text-brand-700 text-[10px] font-medium px-2 py-0.5 rounded-full">Poll</span>}
          </div>

          {/* Milestone progress */}
          {(() => {
            const likes = post.likes?.length || 0;
            const earned = Math.floor(likes / 5) * 100;
            const into = likes % 5;
            const away = into === 0 && likes > 0 ? 0 : 5 - into;
            return (
              <div className="bg-gray-50 border border-gray-100 rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-700">
                    {away === 0 ? `🎉 Milestone hit: +100 Mobcoins earned` : `${away} like${away !== 1 ? 's' : ''} to +100 Mobcoins`}
                  </span>
                  <span className="font-bold text-brand-700">{earned > 0 ? `+${earned} earned` : `${into}/5`}</span>
                </div>
                <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                  <div className="h-full bg-brand-600 rounded-full transition-all" style={{ width: `${(into / 5) * 100}%` }} />
                </div>
              </div>
            );
          })()}

          {username && (
            <div className="flex items-center gap-3 pt-1">
              {post.boost_score > 0 && (
                <span className="text-xs font-bold text-orange-500 bg-orange-50 px-2 py-0.5 rounded-full flex items-center gap-1">{K.Bolt}Score: {post.boost_score}</span>
              )}
              <button onClick={() => { setBoostingPost(post); setBoostAmount(1); }} className="flex-1 h-10 rounded-lg border border-orange-200 bg-orange-50 text-orange-600 text-sm font-semibold hover:bg-orange-100 transition-all flex items-center justify-center gap-2">
                {K.Bolt}Boost Post
              </button>
            </div>
          )}
        </div>
      ))}
      </div>

      <BottomSheet open={!!boostingPost} onClose={() => setBoostingPost(null)} title="Boost Post">
        <div className="px-5 py-4 pb-10 space-y-5">
          {boostingPost && (
            <>
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-4 space-y-1">
                <p className="text-xs text-gray-500">Current boost score</p>
                <p className="text-xl font-bold text-orange-600">{boostingPost.boost_score || 0} pts</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">Boost amount</label>
                <div className="flex items-center gap-3">
                  <button onClick={() => setBoostAmount(Math.max(1, boostAmount - 1))} className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center text-gray-600 font-bold text-lg hover:bg-gray-200 transition-all">−</button>
                  <input type="number" min="1" max="100" value={boostAmount} onChange={e => setBoostAmount(Math.min(100, Math.max(1, parseInt(e.target.value) || 1)))} className="flex-1 h-10 text-center bg-gray-50 border border-gray-200 rounded-lg text-sm font-bold outline-none focus:ring-2 focus:ring-orange-200" />
                  <button onClick={() => setBoostAmount(Math.min(100, boostAmount + 1))} className="w-10 h-10 rounded-lg bg-gray-100 flex items-center justify-center text-gray-600 font-bold text-lg hover:bg-gray-200 transition-all">+</button>
                </div>
              </div>

              <div className="bg-gray-50 rounded-lg p-4 space-y-1.5">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">Cost</span>
                  <span className="font-bold text-gray-900">{(boostAmount * 100).toLocaleString()} mobcoins</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">Your balance</span>
                  <span className={`font-bold ${balance >= boostAmount * 100 ? 'text-green-600' : 'text-red-500'}`}>{balance.toLocaleString()} mobcoins</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">New boost score</span>
                  <span className="font-bold text-orange-600">{(boostingPost.boost_score || 0) + boostAmount} pts</span>
                </div>
              </div>

              <div className="flex gap-3">
                <button onClick={() => setBoostingPost(null)} className="flex-1 h-11 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-all">Cancel</button>
                <button onClick={handleBoost} disabled={boosting || balance < boostAmount * 100} className="flex-1 h-11 bg-orange-500 text-white rounded-lg text-sm font-semibold disabled:opacity-40 hover:bg-orange-600 transition-all flex items-center justify-center gap-2">
                  {boosting ? 'Processing...' : <>{K.Bolt}Boost {boostAmount} pt{boostAmount > 1 ? 's' : ''}</>}
                </button>
              </div>
            </>
          )}
        </div>
      </BottomSheet>

      <BottomSheet open={!!viewersPost} onClose={() => setViewersPost(null)} title={`Viewers${viewers.length ? ` · ${viewers.length}` : ''}`} wide>
        <div className="px-5 py-4 pb-10">
          {viewersLoading ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map(i => (
                <div key={i} className="flex items-center gap-3 animate-pulse">
                  <div className="w-10 h-10 rounded-full bg-gray-100" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-1/3 rounded-full bg-gray-100" />
                    <div className="h-2.5 w-1/4 rounded-full bg-gray-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : viewers.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm font-semibold text-gray-600">No viewers yet</p>
              <p className="mt-1 text-xs text-gray-400">Views show up as people see this post.</p>
            </div>
          ) : (
            <div className="-mx-5 divide-y divide-gray-100">
              {viewers.map(viewer => (
                <a
                  key={viewer.username}
                  href={`/@${encodeURIComponent(viewer.username)}`}
                  data-lexum={true}
                  onClick={() => setViewersPost(null)}
                  className="flex items-center gap-3 px-5 py-2.5 transition-colors hover:bg-gray-50"
                >
                  <img src={viewer.profile_pic || DEFAULT_AVATAR} alt="" className="w-10 h-10 rounded-full object-cover border border-gray-200" loading="lazy" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">{viewer.fullname || viewer.username}</p>
                    <p className="truncate text-xs text-gray-400">@{viewer.username}</p>
                  </div>
                  {viewer.viewed_at && <span className="flex-shrink-0 text-[10px] text-gray-400">{new Date(viewer.viewed_at).toLocaleDateString()}</span>}
                </a>
              ))}
            </div>
          )}
        </div>
      </BottomSheet>

      <BottomSheet open={!!editingPost} onClose={() => setEditingPost(null)} title="Edit post" wide>
        <div className="px-5 py-4 pb-10 space-y-4">
          <textarea value={editText} onChange={e => setEditText(e.target.value)} rows={7} className="w-full p-4 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:bg-white focus:ring-2 focus:ring-brand-100 outline-none transition-all resize-none leading-relaxed" />
          <div className="flex gap-3">
            <button onClick={() => setEditingPost(null)} className="flex-1 h-11 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-all">Cancel</button>
            <button onClick={saveEdit} disabled={saving} className="flex-1 h-11 bg-brand-600 text-white rounded-lg text-sm font-semibold disabled:opacity-50 transition-all">{saving ? 'Saving...' : 'Save'}</button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}

// ─── 6. Snaps Studio ─────────────────────────────────────────────────────────
function SnapsTab({ posts, setPosts, username, setTab, isOrg, accent, accentText }) {
  const [preview, setPreview] = useState(null);
  const [sort, setSort] = useState('newest');
  // Mirror the feed: hidden/moderated snaps never surface in the studio either.
  const visible = posts.filter(p => p.type === 'snap' && p.disabled_for_now !== true && p.disabled !== true);
  const likeCount = s => s.likes?.length || 0;
  const viewCount = s => (Array.isArray(s.views) ? s.views.length : 0);
  const earnedOf = s => Math.floor(likeCount(s) / 5) * 100;
  const snaps = [...visible].sort((a, b) => {
    if (sort === 'liked') return likeCount(b) - likeCount(a);
    if (sort === 'viewed') return viewCount(b) - viewCount(a);
    if (sort === 'earned') return earnedOf(b) - earnedOf(a);
    return new Date(b.created_at) - new Date(a.created_at);
  });
  const totalViews = visible.reduce((s, p) => s + viewCount(p), 0);
  const totalEarned = visible.reduce((s, p) => s + earnedOf(p), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Snaps Studio</h2>
          <p className="text-xs text-gray-400 mt-0.5">{snaps.length} clips · {totalViews.toLocaleString()} views · {totalEarned.toLocaleString()} coins earned</p>
        </div>
        <button
          onClick={() => window.Lexum ? window.Lexum.navigate('/?view=snaps&createSnap=1') : (window.location.href = '/?view=snaps&createSnap=1')}
          className={cn("h-9 px-4 rounded-lg text-white text-xs font-bold flex-shrink-0", accent)}
        >
          New snap
        </button>
      </div>

      {/* Milestone explainer */}
      <div className="bg-brand-50 border border-brand-100 rounded-lg px-4 py-3 flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-brand-100 text-brand-600 flex items-center justify-center flex-shrink-0">{K.Coin}</div>
        <p className="text-xs text-brand-800 leading-relaxed"><strong>Every 5 likes = 100 Mobcoins</strong>. Each snap earns at every five-like milestone (5, 10, 15, 20…).</p>
      </div>

      {snaps.length > 0 && (
        <div className="flex justify-end">
          <select
            value={sort}
            onChange={e => setSort(e.target.value)}
            className="h-9 px-3 bg-white border border-gray-200 rounded-lg text-xs font-medium text-gray-700 outline-none focus:border-brand-400 transition-all"
          >
            <option value="newest">Newest</option>
            <option value="liked">Most liked</option>
            <option value="viewed">Most viewed</option>
            <option value="earned">Top earning</option>
          </select>
        </div>
      )}

      {snaps.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {snaps.map(snap => {
            const likes = likeCount(snap);
            const views = viewCount(snap);
            const earned = earnedOf(snap);
            const into = likes % 5;
            const away = into === 0 && likes > 0 ? 0 : 5 - into;
            const comments = snap.comments?.length || 0;
            return (
              <div key={snap.id} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
                <div className="flex gap-3 p-3">
                  <div
                    className="w-20 aspect-[9/16] bg-gray-900 rounded-lg overflow-hidden relative cursor-pointer flex-shrink-0 group"
                    onClick={() => setPreview(snap)}
                  >
                    <video src={snap.media?.[0]} className="w-full h-full object-cover opacity-80 group-hover:opacity-100 transition-opacity" muted preload="metadata" />
                    <div className="absolute bottom-1 left-1 bg-black/50 text-white text-[10px] font-bold px-1.5 py-0.5 rounded flex items-center gap-1">{K.Heart}{likes}</div>
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    <p className="text-xs text-gray-700 leading-relaxed line-clamp-2">{snap.text?.replace(/<[^>]*>/g, '') || 'Untitled snap'}</p>
                    <p className="text-[10px] text-gray-400">{new Date(snap.created_at).toLocaleDateString()}</p>
                    <div className="flex items-center gap-3 text-[11px] font-semibold text-gray-600">
                      <span className="flex items-center gap-1"><span className="text-red-500">{K.Heart}</span>{likes}</span>
                      <span className="flex items-center gap-1"><span className="text-brand-500">{K.Chat}</span>{comments}</span>
                      <span className="flex items-center gap-1 text-gray-500">👁 {views.toLocaleString()}</span>
                      {earned > 0 && <span className="text-brand-700 font-bold">+{earned} 🪙</span>}
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[10px] mb-1">
                        <span className="font-semibold text-gray-500">{away === 0 ? '🎉 Milestone hit!' : `${away} to +100 Mobcoins`}</span>
                        <span className="font-bold text-brand-700">{into}/5</span>
                      </div>
                      <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div className="h-full bg-brand-600 rounded-full transition-all" style={{ width: `${(into / 5) * 100}%` }} />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => window.Lexum ? window.Lexum.navigate(`/snaps`) : (window.location.href = '/snaps')}
                        className="flex-1 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-[11px] font-bold transition-colors"
                      >
                        View
                      </button>
                      <button
                        onClick={() => setPreview(snap)}
                        className="flex-1 h-8 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-600 text-[11px] font-bold transition-colors"
                      >
                        Manage
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center py-16 gap-3 text-center">
          <div className="w-12 h-12 rounded-lg bg-gray-100 flex items-center justify-center text-gray-300">{K.Camera}</div>
          <p className="text-sm font-semibold text-gray-500">No snaps yet</p>
          <p className="text-xs text-gray-400 max-w-[180px] leading-relaxed">Share short video clips with your audience.</p>
        </div>
      )}

      <BottomSheet open={!!preview} onClose={() => setPreview(null)} title="Manage snap">
        <div className="p-5 flex flex-col items-center gap-4 pb-10">
          <div className="w-full max-w-[260px] aspect-[9/16] bg-black rounded-lg overflow-hidden">
            <video src={preview?.media?.[0]} className="w-full h-full object-cover" controls autoPlay loop />
          </div>
          {preview && (
            <div className="w-full max-w-[260px] grid grid-cols-4 gap-2 text-center">
              {[
                { label: 'Likes', value: (preview.likes?.length || 0).toLocaleString() },
                { label: 'Comments', value: (preview.comments?.length || 0).toLocaleString() },
                { label: 'Views', value: (Array.isArray(preview.views) ? preview.views.length : 0).toLocaleString() },
                { label: 'Earned', value: `+${Math.floor((preview.likes?.length || 0) / 5) * 100}` },
              ].map(s => (
                <div key={s.label} className="bg-gray-50 border border-gray-100 rounded-lg py-2">
                  <p className="text-sm font-bold text-gray-900">{s.value}</p>
                  <p className="text-[9px] font-medium text-gray-400">{s.label}</p>
                </div>
              ))}
            </div>
          )}
          <button
            onClick={() => {
              if (confirm('Delete this snap?')) {
                apiFetch(`/delete-post?postId=${preview.id}`, { method: 'DELETE' }).then(() => {
                  setPosts(prev => prev.filter(p => p.id !== preview.id));
                  setPreview(null);
                });
              }
            }}
            className="w-full max-w-[260px] h-11 bg-red-50 text-red-600 rounded-lg text-sm font-medium border border-red-200 hover:bg-red-100 transition-all"
          >
            Delete snap
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}

// ─── 7. Analytics ────────────────────────────────────────────────────────────
function AnalyticsTab({ posts, stats, profile, isOrg, accentText }) {
  const chartRef1 = useRef(null);
  const chartRef2 = useRef(null);
  const chartRef3 = useRef(null);
  const chartRef4 = useRef(null);
  const chartRef5 = useRef(null);
  const chartRef6 = useRef(null);

  const likesCount = posts.reduce((acc, p) => acc + (p.likes?.length || 0), 0);
  const commentsCount = posts.reduce((acc, p) => acc + (p.comments?.length || 0), 0);
  const votesCount = posts.reduce((acc, p) => acc + (p.options || []).reduce((sum, o) => sum + (o.votes?.length || 0), 0), 0);
  const totalInteractions = likesCount + commentsCount + votesCount;
  const followersList = Array.isArray(profile?.followers) ? profile.followers : [];
  const followersCount = followersList.length;
  const avgInteractions = posts.length ? parseFloat((totalInteractions / posts.length).toFixed(2)) : 0;

  const followerUsernames = new Set(followersList.map(u => String(u).toLowerCase().trim()));
  const allLikers = new Set();
  const followerLikers = new Set();
  const nonFollowerLikers = new Set();
  posts.forEach(post => {
    (post.likes || []).forEach(liker => {
      const u = String(liker).toLowerCase().trim();
      allLikers.add(u);
      if (followerUsernames.has(u)) followerLikers.add(u);
      else nonFollowerLikers.add(u);
    });
  });
  const totalUniqueLikers = allLikers.size;
  const followerUniqueLikers = followerLikers.size;
  const nonFollowerUniqueLikers = nonFollowerLikers.size;

  const monthlyData = {};
  posts.forEach(post => {
    const d = new Date(post.created_at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthlyData[key] ||= { posts: 0, likes: 0, comments: 0 };
    monthlyData[key].posts++;
    monthlyData[key].likes += post.likes?.length || 0;
    monthlyData[key].comments += post.comments?.length || 0;
  });
  const sortedMonths = Object.keys(monthlyData).sort().slice(-6);
  const monthLabels = sortedMonths.map(key => {
    const [year, month] = key.split('-');
    return new Date(year, month - 1).toLocaleString('default', { month: 'short' });
  });
  const postsTrend = sortedMonths.map(key => monthlyData[key].posts);
  const likesTrend = sortedMonths.map(key => monthlyData[key].likes);
  const commentsTrend = sortedMonths.map(key => monthlyData[key].comments);

  const contentMix = posts.reduce((acc, p) => { const type = p.type || 'post'; acc[type] = (acc[type] || 0) + 1; return acc; }, {});

  useEffect(() => {
    if (!isOrg) return;

    // Load Chart.js dynamically if not already present
    function buildCharts() {
      const ChartClass = window.Chart;
      if (!ChartClass) return;

      function destroyChart(ref) {
        if (ref.current?._chartInst) {
          try { ref.current._chartInst.destroy(); } catch { }
          ref.current._chartInst = null;
        }
      }
      [chartRef1, chartRef2, chartRef3, chartRef4, chartRef5, chartRef6].forEach(destroyChart);

      const gridColor = '#f3f4f6';
      const blue = '#4555F2', blueDark = '#3545D6', blueMid = '#7180F4', blueLight = '#AEB8FC', bluePale = '#D9DEFF';
      const baseOpts = {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: '#111827', titleColor: '#f9fafb', bodyColor: '#d1d5db', padding: 10, cornerRadius: 8, displayColors: true },
        },
      };
      function makeScaleOpts(dataValues) {
        const mx = Math.max(50, Math.ceil(Math.max(...dataValues, 0) / 50) * 50);
        return {
          y: {
            beginAtZero: true,
            suggestedMax: mx,
            grid: { color: gridColor },
            border: { display: false },
            ticks: { color: '#9ca3af', callback: (value) => value >= 1000 ? (value / 1000) + 'k' : value }
          },
          x: { grid: { display: false }, ticks: { color: '#6b7280' } },
        };
      }

      if (chartRef1.current) {
        chartRef1.current._chartInst = new ChartClass(chartRef1.current, {
          type: 'bar',
          data: { labels: ['Likes', 'Comments', 'Poll Votes'], datasets: [{ data: [likesCount, commentsCount, votesCount], backgroundColor: [blueDark, blue, blueLight], borderRadius: 6, borderSkipped: false }] },
          options: { ...baseOpts, scales: makeScaleOpts([likesCount, commentsCount, votesCount]) },
        });
      }
      if (chartRef2.current) {
        const cur = Math.min(avgInteractions, 5);
        chartRef2.current._chartInst = new ChartClass(chartRef2.current, {
          type: 'doughnut',
          data: { labels: [`Your avg (${avgInteractions})`, 'Target (5)'], datasets: [{ data: [cur, Math.max(0, 5 - cur)], backgroundColor: [blue, '#e5e7eb'], borderWidth: 0, cutout: '78%' }] },
          options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: true, position: 'bottom', labels: { color: '#6b7280', font: { size: 11 }, padding: 12, boxWidth: 10 } } } },
        });
      }
      if (chartRef6.current && totalUniqueLikers > 0) {
        chartRef6.current._chartInst = new ChartClass(chartRef6.current, {
          type: 'doughnut',
          data: { labels: [`Followers (${followerUniqueLikers})`, `Others (${nonFollowerUniqueLikers})`], datasets: [{ data: [followerUniqueLikers, nonFollowerUniqueLikers], backgroundColor: [blue, blueLight], borderWidth: 0, cutout: '72%' }] },
          options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: true, position: 'bottom', labels: { color: '#6b7280', font: { size: 11 }, padding: 12, boxWidth: 10 } } } },
        });
      }
      if (chartRef3.current && sortedMonths.length) {
        chartRef3.current._chartInst = new ChartClass(chartRef3.current, {
          type: 'line',
          data: { labels: monthLabels, datasets: [{ label: 'Posts', data: postsTrend, borderColor: blue, backgroundColor: 'rgba(59,130,246,.05)', borderWidth: 2, tension: 0.4, fill: true, pointRadius: 3 }, { label: 'Likes', data: likesTrend, borderColor: blueMid, backgroundColor: 'rgba(69,85,242,.06)', borderWidth: 2, tension: 0.4, fill: true, pointRadius: 3 }] },
          options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: true, position: 'top', labels: { color: '#6b7280', font: { size: 11 }, padding: 12, boxWidth: 10 } } }, scales: makeScaleOpts([...postsTrend, ...likesTrend]) },
        });
      }
      if (chartRef4.current && sortedMonths.length) {
        chartRef4.current._chartInst = new ChartClass(chartRef4.current, {
          type: 'bar',
          data: { labels: monthLabels, datasets: [{ label: 'Posts', data: postsTrend, backgroundColor: blue, borderRadius: 4, borderSkipped: false }, { label: 'Comments', data: commentsTrend, backgroundColor: blueLight, borderRadius: 4, borderSkipped: false }] },
          options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: true, position: 'top', labels: { color: '#6b7280', font: { size: 11 }, padding: 12, boxWidth: 10 } } }, scales: makeScaleOpts([...postsTrend, ...commentsTrend]) },
        });
      }
      if (chartRef5.current && Object.keys(contentMix).length > 1) {
        const labels = Object.keys(contentMix);
        chartRef5.current._chartInst = new ChartClass(chartRef5.current, {
          type: 'doughnut',
          data: { labels: labels.map(l => l.charAt(0).toUpperCase() + l.slice(1)), datasets: [{ data: labels.map(l => contentMix[l]), backgroundColor: [blueDark, blue, blueMid, blueLight, bluePale].slice(0, labels.length), borderWidth: 0, cutout: '70%' }] },
          options: { ...baseOpts, plugins: { ...baseOpts.plugins, legend: { display: true, position: 'bottom', labels: { color: '#6b7280', font: { size: 11 }, padding: 10, boxWidth: 10 } } } },
        });
      }
    }

    if (window.Chart) {
      buildCharts();
    } else {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/chart.js';
      script.onload = buildCharts;
      document.head.appendChild(script);
    }
    console.log(
      chartRef1.current &&
      chartRef1.current.parentElement.offsetWidth
    );
    return () => {
      [chartRef1, chartRef2, chartRef3, chartRef4, chartRef5, chartRef6].forEach(ref => {
        if (ref.current?._chartInst) { try { ref.current._chartInst.destroy(); } catch { } ref.current._chartInst = null; }
      });
    };
  }, [posts, stats, profile, isOrg]);

  if (!isOrg) {
    return (
      <div className="flex flex-col items-center py-16 gap-3 text-center px-6">
        <div className="w-12 h-12 rounded-lg bg-brand-50 flex items-center justify-center text-brand-500">{K.Chart}</div>
        <p className="text-sm font-semibold text-gray-900">Analytics is for Organisation accounts</p>
        <p className="text-xs text-gray-400 max-w-xs leading-relaxed">Switch to an Organisation account in Profile settings to unlock detailed analytics and charts.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Analytics</h2>
        <p className="text-xs text-gray-400 mt-0.5">Your performance data</p>
      </div>

      <Accordion title="Interactions" icon={K.Chat} isOrg={isOrg}>
        <div className="space-y-3 pt-3">
          <p className="text-xs text-gray-500">Likes, comments, and poll votes on your posts.</p>
          <div className="relative w-full" style={{ height: 250 }}><canvas ref={chartRef1} /></div>
          <div className="grid grid-cols-2 gap-2">
            <div className="p-3 rounded-lg bg-brand-50 text-center"><p className="text-lg font-bold text-brand-700">{likesCount}</p><p className="text-[10px] text-brand-400">Likes</p></div>
            <div className="p-3 rounded-lg bg-brand-50 text-center"><p className="text-lg font-bold text-brand-800">{commentsCount}</p><p className="text-[10px] text-brand-500">Comments</p></div>
          </div>
        </div>
      </Accordion>

      <Accordion title="Growth over time" icon={K.Bolt} isOrg={isOrg}>
        <div className="pt-3 relative w-full" style={{ height: 250 }}>
          <p className="text-xs text-gray-500 mb-2">Trend of your posts and likes over the last 6 months.</p>
          <canvas ref={chartRef3} />
        </div>
      </Accordion>

      <Accordion title="Monthly breakdown" icon={K.Chart} isOrg={isOrg}>
        <div className="pt-3 relative w-full" style={{ height: 250 }}>
          <p className="text-xs text-gray-500 mb-2">Comparison of post frequency versus engagement (comments) monthly.</p>
          <canvas ref={chartRef4} />
        </div>
      </Accordion>

      {totalUniqueLikers > 0 && (
        <Accordion title="Who's engaging" icon={K.Users} isOrg={isOrg}>
          <div className="pt-3 text-center">
            <p className="text-xs text-gray-500 mb-3">Breakdown of unique likers: followers vs. non-followers.</p>
            <p className="text-xs text-gray-400 mb-3">{totalUniqueLikers} unique people liked your posts.</p>
            <div className="relative w-full" style={{ height: 250 }}><canvas ref={chartRef6} /></div>
          </div>
        </Accordion>
      )}
    </div>
  );
}

// ─── 8. Milestones ───────────────────────────────────────────────────────────
function GrowTab({ stats, profile, username, isOrg, setTab, accent }) {
  const mobcoins = stats?.mobcoins ?? 0;
  const rank = stats?.rank ?? null;
  const streak = stats?.streak ?? 0;
  const followers = (profile?.followers || []).length;
  const postCount = stats?.post_count ?? 0;

  const milestones = [
    { label: '5 posts', desc: 'Publish 5 posts', done: postCount >= 5, icon: K.Posts },
    { label: '10 followers', desc: 'Reach 10 followers', done: followers >= 10, icon: K.Users },
    { label: '2,000 coins', desc: 'Earn 2,000 coins', done: mobcoins >= 2000, icon: K.Coin, tab: 'monetize' },
    { label: '20 posts', desc: 'Publish 20 posts', done: postCount >= 20, icon: K.Posts },
    { label: '50 followers', desc: 'Reach 50 followers', done: followers >= 50, icon: K.Users },
    { label: '50 posts', desc: 'Reach 50 posts', done: postCount >= 50, icon: K.Check },
    { label: '5,000 coins', desc: 'Earn 5,000 coins', done: mobcoins >= 5000, icon: K.Coin },
    { label: '100 followers', desc: 'Reach 100 followers', done: followers >= 100, icon: K.Users },
    { label: '10,000 coins', desc: 'Earn 10,000 coins', done: mobcoins >= 10000, icon: K.Coin },
    { label: '100 posts', desc: 'Publish 100 posts', done: postCount >= 100, icon: K.Posts },
    { label: '250 followers', desc: 'Reach 250 followers', done: followers >= 250, icon: K.Users },
    { label: '25,000 coins', desc: 'Earn 25,000 coins', done: mobcoins >= 25000, icon: K.Coin },
    { label: '200 posts', desc: 'Publish 200 posts', done: postCount >= 200, icon: K.Posts },
    { label: '500 followers', desc: 'Reach 500 followers', done: followers >= 500, icon: K.Users },
    { label: '50,000 coins', desc: 'Earn 50,000 coins', done: mobcoins >= 50000, icon: K.Coin },
    { label: '500 posts', desc: 'Publish 500 posts', done: postCount >= 500, icon: K.Posts },
    { label: '1,000 followers', desc: 'Reach 1,000 followers', done: followers >= 1000, icon: K.Users },
    { label: '100,000 coins', desc: 'Earn 100,000 coins', done: mobcoins >= 100000, icon: K.Coin },
    { label: '1,000 posts', desc: 'Publish 1,000 posts', done: postCount >= 1000, icon: K.Posts },
    { label: '5,000 followers', desc: 'Reach 5,000 followers', done: followers >= 5000, icon: K.Users },
  ];

  const tips = [
    { icon: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18" /><polyline points="17 6 23 6 23 12" /></svg>, title: 'Post every day', body: 'Accounts that post daily grow 3× faster. Even a short thought counts.' },
    { icon: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" /></svg>, title: 'Reply to comments', body: 'Every reply pushes your post higher in other people\'s feeds.' },
    { icon: <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>, title: 'Create polls', body: 'Poll posts get 2× more engagement on average.' },
    { icon: K.Video, title: 'Go live', body: 'Live streams push you to the top of feeds. Even 10 minutes helps.' },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Milestones</h2>
        <p className="text-xs text-gray-400 mt-0.5">Track your progress</p>
      </div>

      <div className="space-y-2">
        {milestones.map(m => (
          <button
            key={m.label}
            onClick={() => m.done && m.tab ? setTab(m.tab) : null}
            className={cn("w-full flex items-center justify-between p-4 rounded-lg border-2 transition-all text-left", m.done ? "bg-brand-50 border-brand-100" : "bg-white border-gray-200 opacity-60")}
          >
            <div className="flex items-center gap-3">
              <div className={cn("w-11 h-11 rounded-lg flex items-center justify-center", m.done ? "bg-brand-100 text-brand-600" : "bg-gray-100 text-gray-300")}>{m.icon}</div>
              <div>
                <p className="text-sm font-semibold text-gray-900">{m.label}</p>
                <p className="text-xs text-gray-400 mt-0.5">{m.desc}</p>
              </div>
            </div>
            {m.done && (
              <svg viewBox="0 0 24 24" className="w-6 h-6 text-brand-500 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
            )}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white border border-gray-200 rounded-lg p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-orange-50 flex items-center justify-center text-orange-500">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8.08 2.26a1 1 0 011.08 1.45L8.5 5c-.18.4-.33.82-.44 1.25-.66 2.6.48 5.44 2.8 6.94a.5.5 0 00.67-.1l.5-.7c.33-.46.73-.85 1.18-1.16 1.1-.75 2.5-.83 3.68-.2.72.39 1.28 1.02 1.6 1.77.33.75.4 1.57.2 2.37a7 7 0 11-10.61-9.06 1 1 0 011.01-.85z" /></svg>
          </div>
          <div>
            <p className="text-xs text-gray-400">Posting streak</p>
            <p className="text-base font-bold text-gray-900">{streak} day{streak === 1 ? '' : 's'}</p>
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-yellow-50 flex items-center justify-center text-yellow-500">{K.Crown}</div>
          <div>
            <p className="text-xs text-gray-400">Global rank</p>
            <p className="text-base font-bold text-gray-900">{rank ? `#${rank}` : 'Unranked'}</p>
          </div>
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-gray-500 mb-2">Tips to grow faster</p>
        <div className="grid md:grid-cols-2 gap-2">
          {tips.map((tip, idx) => (
            <div key={idx} className="flex items-start gap-3 bg-white border border-gray-200 rounded-lg px-3 py-3">
              <span className="text-gray-400 flex-shrink-0 mt-0.5">{tip.icon}</span>
              <div>
                <p className="text-sm font-medium text-gray-900">{tip.title}</p>
                <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{tip.body}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button onClick={() => setTab('composer')} className={cn('h-11 rounded-lg text-white text-sm font-medium transition-all', accent)}>New post</button>
        {LIVE_STREAMING_ENABLED && (
          <button onClick={() => window.Lexum ? window.Lexum.navigate('/create-live') : (window.location.href = '/create-live')} className="h-11 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-all">Go live</button>
        )}
      </div>
    </div>
  );
}

// ─── 9. Preferences ──────────────────────────────────────────────────────────
function PrefsTab({ user, setProfile, accent, accentText }) {
  const [darkMode, setDarkMode] = useState(localStorage.getItem('darkMode') || 'system');
  const [offlineMode, setOfflineMode] = useState(localStorage.getItem('tmob_offline_mode') === 'true');
  const [dataSaver, setDataSaver] = useState(localStorage.getItem('tmob_data_saver') === 'true');
  const [notifs, setNotifs] = useState(user?.notification_prefs || {
    likes: { inApp: true, email: true },
    comments: { inApp: true, email: true },
    mentions: { inApp: true, email: true },
    followers: { inApp: true, email: true },
    newPost: { inApp: true, email: false },
    messages: { inApp: true, email: true },
    discussions: { inApp: true, email: false },
    mobcoins: { inApp: true, email: true },
    events: { inApp: true, email: true },
  });
  const [autoSaving, setAutoSaving] = useState(false);

  useEffect(() => { if (user?.notification_prefs) setNotifs(user.notification_prefs); }, [user?.notification_prefs]);

  useEffect(() => {
    localStorage.setItem('darkMode', darkMode);
    window.dispatchEvent(new CustomEvent('app:preferences:update', { detail: { darkMode } }));
  }, [darkMode]);

  async function handleNotifPrefChange(key, channel) {
    if (!user) return;
    const prefVal = notifs[key] || { inApp: true, email: true };
    const updated = { ...notifs, [key]: { ...prefVal, [channel]: !prefVal[channel] } };
    setNotifs(updated);
    setAutoSaving(true);
    try {
      const res = await apiFetch(`/profile/${user.username}/notification-prefs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notification_prefs: updated }),
      });
      if (res.ok && setProfile) setProfile(prev => ({ ...prev, notification_prefs: updated }));
    } catch { setNotifs(user?.notification_prefs || notifs); }
    setTimeout(() => setAutoSaving(false), 600);
  }

  const themes = [
    { value: 'system', label: 'Follow system', sub: 'Matches your device setting' },
    { value: 'light', label: 'Light mode', sub: 'Always use light theme' },
    { value: 'dark', label: 'Dark mode', sub: 'Always use dark theme' },
  ];

  const notifSections = [
    {
      title: 'Activity',
      items: [
        { id: 'likes', label: 'Likes', sub: 'When someone likes your post', icon: K.Heart },
        { id: 'comments', label: 'Comments', sub: 'When someone comments on your post', icon: K.Chat },
        { id: 'mentions', label: 'Mentions', sub: `When someone tags @${user?.username}`, icon: K.Tag },
      ],
    },
    {
      title: 'Network',
      items: [
        { id: 'followers', label: 'New followers', sub: 'When someone follows you', icon: K.Users },
        { id: 'newPost', label: 'New posts', sub: 'Updates from people you follow', icon: K.Posts },
        { id: 'messages', label: 'Messages', sub: 'Direct messages', icon: K.Chat },
        { id: 'discussions', label: 'Discussions', sub: 'New rooms and discussion messages', icon: K.Chat },
      ],
    },
  ];

  return (
    <div className="space-y-4 pb-16">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold text-gray-900">Preferences</h2>
        {autoSaving && <span className="text-xs text-brand-600 animate-pulse">Saving...</span>}
      </div>

      {/* Appearance */}
      <p className="text-sm font-semibold text-gray-700">Appearance</p>
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100">
          <p className="text-sm font-medium text-gray-900">Theme</p>
          <p className="text-xs text-gray-400">Choose how Textmob looks for you</p>
        </div>
        {themes.map((theme, idx) => (
          <button key={theme.value} onClick={() => setDarkMode(theme.value)} className={cn('w-full flex items-center gap-3 px-4 py-3 transition-colors text-left hover:bg-gray-50', idx < themes.length - 1 ? 'border-b border-gray-100' : '')}>
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900">{theme.label}</p>
              <p className="text-xs text-gray-400">{theme.sub}</p>
            </div>
            {darkMode === theme.value && (
              <div className={cn("w-5 h-5 rounded-full flex items-center justify-center text-white", accent)}>
                <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12" /></svg>
              </div>
            )}
          </button>
        ))}
      </div>

      {/* Offline Mode */}
      <p className="text-sm font-semibold text-gray-700">Data & Offline</p>
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="p-4">
          <div className="flex items-center justify-between mb-1">
            <div>
              <p className="text-sm font-medium text-gray-900">Offline Mode</p>
              <p className="text-xs text-gray-400">Browse cached posts and snaps when offline</p>
            </div>
            <Toggle
              checked={offlineMode}
              onChange={(next) => {
                setOfflineMode(next);
                localStorage.setItem('tmob_offline_mode', next ? 'true' : 'false');
              }}
              label="Offline Mode"
            />
          </div>
          <p className="text-[11px] text-gray-400 mt-2 leading-relaxed">
            {offlineMode
              ? 'Content you load will be cached. When offline, you can browse cached posts and snaps. Like, comment, and other actions will be disabled until you reconnect.'
              : 'Disabled by default. Turn on to cache content for offline browsing.'}
          </p>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="p-4">
          <div className="flex items-center justify-between mb-1">
            <div>
              <p className="text-sm font-medium text-gray-900">Data Saver</p>
              <p className="text-xs text-gray-400">Load lower-quality images to save mobile data</p>
            </div>
            <Toggle
              checked={dataSaver}
              onChange={(next) => {
                setDataSaver(next);
                localStorage.setItem('tmob_data_saver', next ? 'true' : 'false');
              }}
              label="Data Saver"
            />
          </div>
          <p className="text-[11px] text-gray-400 mt-2 leading-relaxed">
            {dataSaver
              ? 'Images will use Cloudinary low-quality compression (f_auto,q_auto:low).'
              : 'Images load at original quality. Turn on to reduce bandwidth usage.'}
          </p>
        </div>
      </div>

      <p className="text-sm font-semibold text-gray-700">Notifications</p>
      {notifSections.map((section, sIdx) => (
        <div key={sIdx} className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <p className="text-xs font-semibold text-gray-500">{section.title}</p>
          </div>
          <div className="divide-y divide-gray-100">
            {section.items.map(item => {
              const prefVal = notifs[item.id] || { inApp: true, email: true };
return (
                <div key={item.id} className="p-4">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-8 h-8 rounded-lg bg-gray-100 flex items-center justify-center text-gray-400">{item.icon}</div>
                    <div>
                      <p className="text-sm font-medium text-gray-900">{item.label}</p>
                      <p className="text-xs text-gray-400">{item.sub}</p>
                    </div>
                  </div>
                  <div className="flex gap-2 ml-11">
                    <ToggleBtn active={prefVal.inApp} label="In-app" onClick={() => handleNotifPrefChange(item.id, 'inApp')} accent={accent} />
                    <ToggleBtn active={prefVal.email} label="Email" onClick={() => handleNotifPrefChange(item.id, 'email')} accent={accent} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function ToggleBtn({ active, label, onClick, accent }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      className={cn('flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-all cursor-pointer select-none', active ? 'bg-brand-50 border-brand-200 text-brand-700' : 'bg-gray-50 border-gray-200 text-gray-400 hover:border-gray-300')}
    >
      <Toggle checked={active} onChange={onClick} size="sm" label={label} />
      {label}
    </div>
  );
}

// ─── 10. Log Out / Danger ─────────────────────────────────────────────────────
function ReportBugTab({ username }) {
  const [kind, setKind] = useState('Bug');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!message.trim()) { setStatus('Tell us what happened first.'); return; }
    setSending(true);
    setStatus('');
    try {
      await reportContent({
        reporter: username || 'unknown',
        target: 'textmob-app',
        type: 'bug',
        reason: kind,
        details: message.trim(),
      });
      setMessage('');
      setStatus('Report sent. Thanks for helping improve Textmob.');
    } catch (err) {
      setStatus(err.message || 'Could not send the report.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="max-w-xl space-y-3">
      <h2 className="text-xl font-bold text-gray-900">Report a bug</h2>
      <p className="text-sm text-gray-500">
        Found something broken? Describe it below. Your report goes straight to the Textmob team.
      </p>
      <form onSubmit={submit} className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wide text-gray-500">Type</span>
          <select
            value={kind}
            onChange={e => setKind(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"
          >
            <option>Bug</option>
            <option>Crash</option>
            <option>Performance</option>
            <option>Visual issue</option>
            <option>Something else</option>
          </select>
        </label>
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wide text-gray-500">What happened?</span>
          <textarea
            value={message}
            onChange={e => setMessage(e.target.value)}
            rows={6}
            maxLength={1000}
            placeholder="What did you do, what did you expect, and what happened instead?"
            className="mt-1 w-full resize-none rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500"
          />
          <span className="mt-1 block text-right text-[11px] text-gray-400">{message.length}/1000</span>
        </label>
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={sending}
            className="h-9 rounded-lg bg-brand-600 px-5 text-sm font-bold text-white transition-colors hover:bg-brand-700 disabled:cursor-wait disabled:opacity-60"
          >
            {sending ? 'Sending…' : 'Send report'}
          </button>
          {status && <span className="text-xs text-gray-500">{status}</span>}
        </div>
      </form>
    </div>
  );
}

function DangerTab() {
  function handleLogout() {
    if (!confirm('Are you sure you want to log out?')) return;
    window.signOutTextmob();
  }

  return (
    <div className="space-y-3">
      <h2 className="text-xl font-bold text-gray-900">Account</h2>
      <div className="bg-white border border-gray-200 rounded-lg p-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center text-gray-500">{K.Logout}</div>
          <div>
            <p className="text-sm font-medium text-gray-900">Log out</p>
            <p className="text-xs text-gray-400">Sign out of your account</p>
          </div>
        </div>
        <button onClick={handleLogout} className="h-9 px-4 rounded-lg bg-gray-100 text-sm font-medium text-gray-700 hover:bg-gray-200 transition-colors">Log out</button>
      </div>
      <a href="/delete" data-no-lexum="true" className="block rounded-lg border border-red-200 bg-white p-4 font-semibold text-red-700">Delete account</a>
    </div>
  );
}
