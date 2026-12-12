import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_AVATAR } from '../../utils/defaultAvatar.js';
import { VerifiedBadge } from '../../components/ui/VerifiedBadge';
import { apiFetch } from '../../config/api';
import { openShare } from '../../components/ui/ShareModal';
import { reportContent } from '../../utils/reportContent.js';
import HomeFeed from '../home/HomeFeed';

const POST_PAGE_SIZE = 24;
const TABS = [
  { id: 'posts', label: 'Posts' },
  { id: 'gists', label: 'Gists' },
  { id: 'media', label: 'Media' },
  { id: 'about', label: 'About' },
];

function fmtCount(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}K`;
  return String(n);
}

function fmtDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function normalizePosts(data) {
  return (Array.isArray(data) ? data : []).map(post => (post?.type ? post : { ...post, type: 'post' }));
}

function stripHtml(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function coverFor(post) {
  if (Array.isArray(post?.media) && post.media.length) return post.media[0];
  return post?.link_preview?.image || post?.link_preview?.thumbnail || post?.thumbnail || '';
}

function readingTime(post) {
  const words = stripHtml(post?.text || post?.content).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

function isGist(post) {
  const format = String(post?.content_format || post?.format || '').toLowerCase();
  return format === 'longform' || format === 'gist' || format === 'article';
}

function Icon({ path, className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d={path} />
    </svg>
  );
}

function PersonRow({ person, currentUser }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/5">
      <a href={`/@${encodeURIComponent(person.username)}`} data-lexum={true} className="flex-shrink-0">
        <img
          src={person.profile_pic || DEFAULT_AVATAR}
          alt={person.fullname || person.username}
          className="h-10 w-10 rounded-full object-cover ring-1 ring-black/5"
          loading="lazy"
        />
      </a>
      <a href={`/@${encodeURIComponent(person.username)}`} data-lexum={true} className="min-w-0 flex-1 text-left">
        <p className="flex items-center gap-1 truncate text-sm font-semibold text-gray-900 dark:text-slate-100">
          {person.fullname || person.username}
          {person.verified && <VerifiedBadge className="h-3.5 w-3.5" />}
        </p>
        <p className="truncate text-xs text-gray-400">@{person.username}</p>
        {person.biography && <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-slate-400">{stripHtml(person.biography).slice(0, 70)}</p>}
      </a>
      {person.username !== currentUser && (
        <a
          href={`/chats?with=${encodeURIComponent(person.username)}`}
          data-lexum={true}
          className="rounded-full border border-black/10 px-3 py-1 text-xs font-semibold text-gray-700 transition-colors hover:bg-black/5 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10"
        >
          Message
        </a>
      )}
    </div>
  );
}

function PeoplePanel({ title, names, profiles, loading, currentUser, onBack }) {
  return (
    <div className="overflow-hidden rounded-3xl border border-black/[0.06] bg-white dark:border-white/10 dark:bg-slate-900/70">
      <div className="flex items-center gap-2 border-b border-black/[0.06] px-3 py-2.5 dark:border-white/10">
        <button
          type="button"
          onClick={onBack}
          className="rounded-full p-1.5 text-gray-500 transition-colors hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
          aria-label="Back to profile"
        >
          <Icon path="M15 19l-7-7 7-7" />
        </button>
        <h3 className="text-sm font-bold text-gray-900 dark:text-slate-100">{title}</h3>
      </div>
      {loading ? (
        <div className="divide-y divide-black/[0.05] dark:divide-white/5">
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i} className="flex animate-pulse items-center gap-3 px-4 py-3">
              <div className="h-10 w-10 rounded-full bg-gray-100 dark:bg-white/10" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-1/3 rounded-full bg-gray-100 dark:bg-white/10" />
                <div className="h-2.5 w-1/4 rounded-full bg-gray-100 dark:bg-white/10" />
              </div>
            </div>
          ))}
        </div>
      ) : names.length === 0 ? (
        <p className="py-16 text-center text-sm text-gray-400">No one here yet.</p>
      ) : (
        <div className="max-h-[32rem] divide-y divide-black/[0.05] overflow-y-auto dark:divide-white/5">
          {names.map(name => (
            <PersonRow
              key={name}
              person={profiles[name] || { username: name }}
              currentUser={currentUser}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function GistCard({ gist }) {
  const title = gist.title || 'Untitled gist';
  const excerpt = stripHtml(gist.description || '');
  const category = String(gist.category || 'General');
  return (
    <a
      href={`/discussions/${gist.id}`}
      data-lexum={true}
      className="group block overflow-hidden rounded-2xl border border-black/[0.07] bg-white transition-colors hover:border-brand-300 dark:border-white/10 dark:bg-slate-900/70 dark:hover:border-brand-400/40"
    >
      <div className="p-4">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-600 dark:text-brand-400">
          {category} · {readingTime({ text: gist.description })} min read
        </p>
        <h3 className="mt-1.5 line-clamp-2 text-lg font-bold leading-snug text-gray-900 dark:text-slate-100">{title}</h3>
        {excerpt && <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-gray-600 dark:text-slate-400">{excerpt}</p>}
        <div className="mt-3 flex items-center gap-4 text-xs font-semibold text-gray-400">
          <span className="inline-flex items-center gap-1">
            <Icon path="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" className="h-3.5 w-3.5" />
            {fmtCount(gist.message_count || 0)} {Number(gist.message_count) === 1 ? 'reply' : 'replies'}
          </span>
          {new Date(gist.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        </div>
      </div>
    </a>
  );
}

function MediaGrid({ posts }) {
  const items = [];
  posts.forEach(post => {
    (Array.isArray(post.media) ? post.media : []).forEach((src, index) => {
      if (src) items.push({ src, post, key: `${post.id}-${index}` });
    });
    if (!Array.isArray(post.media) || !post.media.length) {
      const cover = coverFor(post);
      if (cover) items.push({ src: cover, post, key: `${post.id}-cover` });
    }
  });

  if (!items.length) {
    return <p className="py-16 text-center text-sm text-gray-400">No media yet.</p>;
  }

  return (
    <div className="grid grid-cols-3 gap-1 p-1">
      {items.map(({ src, post, key }) => (
        <a
          key={key}
          href={`/post/${post.id}`}
          data-lexum={true}
          className="group relative aspect-square overflow-hidden rounded-lg bg-gray-100 dark:bg-white/5"
        >
          {/\.(mp4|webm|ogg)(\?|$)/i.test(src) ? (
            <video src={src} muted preload="metadata" className="h-full w-full object-cover" />
          ) : (
            <img src={src} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
          )}
          <span className="absolute inset-0 bg-black/35 opacity-0 transition-opacity group-hover:opacity-100" />
        </a>
      ))}
    </div>
  );
}

function AboutPanel({ profile }) {
  const joined = fmtDate(profile.created_at);
  const interests = Array.isArray(profile.interests) ? profile.interests : [];
  const rows = [
    profile.location && { icon: 'M15 10.5a3 3 0 11-6 0 3 3 0 016 0zM19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z', label: profile.location },
    profile.contact_email && { icon: 'M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z', label: profile.contact_email, href: `mailto:${profile.contact_email}` },
    profile.contact_phone && { icon: 'M3 5a2 2 0 012-2h2.28a1 1 0 01.95.68l1.2 3.6a1 1 0 01-.24 1L7.7 9.7a12 12 0 005.6 5.6l1.42-1.49a1 1 0 011-.24l3.6 1.2a1 1 0 01.68.95V18a2 2 0 01-2 2h-1C9.72 20 4 14.28 4 7V5z', label: profile.contact_phone, href: `tel:${profile.contact_phone}` },
    profile.website && { icon: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.1-1.1m.758-4.9a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1', label: profile.website.replace(/^https?:\/\//, ''), href: profile.website },
    joined && { icon: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z', label: `Joined ${joined}` },
  ].filter(Boolean);

  return (
    <div className="space-y-4 p-5">
      {profile.org_description && (
        <section className="rounded-2xl border border-black/[0.06] bg-white/70 p-4 dark:border-white/10 dark:bg-slate-900/60">
          <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-gray-400">About</h4>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-gray-700 dark:text-slate-300">{profile.org_description}</p>
        </section>
      )}
      {rows.length > 0 && (
        <section className="rounded-2xl border border-black/[0.06] bg-white/70 p-4 dark:border-white/10 dark:bg-slate-900/60">
          <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-gray-400">Details</h4>
          <ul className="mt-2 space-y-2.5">
            {rows.map((row, index) => (
              <li key={`${row.label}-${index}`} className="flex items-center gap-2.5 text-sm text-gray-600 dark:text-slate-300">
                <Icon path={row.icon} className="h-4 w-4 flex-shrink-0 text-gray-400" />
                {row.href ? (
                  <a href={row.href} target={row.href.startsWith('http') ? '_blank' : undefined} rel="noreferrer" className="truncate text-brand-600 hover:underline dark:text-brand-400">
                    {row.label}
                  </a>
                ) : (
                  <span className="truncate">{row.label}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {interests.length > 0 && (
        <section className="rounded-2xl border border-black/[0.06] bg-white/70 p-4 dark:border-white/10 dark:bg-slate-900/60">
          <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-gray-400">Interests</h4>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {interests.map((interest, index) => (
              <span key={`${interest}-${index}`} className="rounded-full border border-brand-200/70 bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 dark:border-brand-400/20 dark:bg-brand-500/10 dark:text-brand-300">
                {interest}
              </span>
            ))}
          </div>
        </section>
      )}
      {!profile.org_description && rows.length === 0 && interests.length === 0 && (
        <p className="py-12 text-center text-sm text-gray-400">Nothing in the about section yet.</p>
      )}
    </div>
  );
}

export default function ProfileContent() {
  const readTarget = () => {
    const currentUser = localStorage.getItem('currentUser') || localStorage.currentUser || '';
    let target = currentUser;
    const path = window.location.pathname;
    if (path.startsWith('/@')) {
      const raw = path.slice(2);
      try {
        target = decodeURIComponent(raw);
      } catch {
        target = raw;
      }
    }
    return { target, currentUser };
  };

  const [{ target }, setTarget] = useState(readTarget);
  const [profile, setProfile] = useState(null);
  const [posts, setPosts] = useState([]);
  const [gists, setGists] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('posts');
  const [people, setPeople] = useState(null);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const [postPage, setPostPage] = useState(1);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const moreRef = useRef(null);

  const currentUser = localStorage.getItem('currentUser') || localStorage.currentUser || '';

  useEffect(() => {
    const onPop = () => setTarget(readTarget());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const close = event => {
      if (moreRef.current && !moreRef.current.contains(event.target)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [moreOpen]);

  useEffect(() => {
    if (!target) {
      setLoading(false);
      setError('No profile selected.');
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    setProfile(null);
    setPosts([]);
    setGists([]);
    setPostsPageReset();
    setTab('posts');
    setPeople(null);
    setProfiles({});
    setProfilesLoaded(false);

    async function load() {
      try {
        const viewerQuery = currentUser ? `?viewer=${encodeURIComponent(currentUser)}` : '';
        const [profileRes, postsRes] = await Promise.all([
          apiFetch(`/profile/${encodeURIComponent(target)}${viewerQuery}`),
          apiFetch(`/get-user-posts?username=${encodeURIComponent(target)}&page=1&limit=${POST_PAGE_SIZE}${currentUser ? `&viewer=${encodeURIComponent(currentUser)}` : ''}`),
        ]);
        const profileData = await profileRes.json().catch(() => ({}));
        if (!profileRes.ok || !profileData || profileData.error) {
          throw new Error(profileData?.error || 'Profile not found');
        }
        const postsData = postsRes.ok ? await postsRes.json() : [];
        if (!active) return;

        const list = normalizePosts(postsData);
        setProfile(profileData);
        setPosts(list.slice(0, POST_PAGE_SIZE));
        setHasMorePosts(list.length > POST_PAGE_SIZE);

        apiFetch(`/api/discussions/my-rooms?username=${encodeURIComponent(target)}`)
          .then(res => (res.ok ? res.json() : []))
          .then(rows => { if (active && Array.isArray(rows)) setGists(rows); })
          .catch(() => { if (active) setGists([]); });

        const names = new Set([
          ...(Array.isArray(profileData.followers) ? profileData.followers : []),
          ...(Array.isArray(profileData.friends) ? profileData.friends : []),
          ...(Array.isArray(profileData.following) ? profileData.following : []),
        ]);
        const wanted = [...names].filter(Boolean).slice(0, 100);
        if (wanted.length) {
          apiFetch(`/get-profiles?usernames=${encodeURIComponent(wanted.join(','))}`)
            .then(res => (res.ok ? res.json() : []))
            .then(rows => {
              if (!active) return;
              const map = {};
              (Array.isArray(rows) ? rows : []).forEach(row => {
                if (row?.username) map[row.username] = row;
              });
              setProfiles(map);
              setProfilesLoaded(true);
            })
            .catch(() => {
              if (active) setProfilesLoaded(true);
            });
        } else {
          setProfilesLoaded(true);
        }
      } catch (err) {
        if (active) setError(err.message || 'Failed to load profile');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  function setPostsPageReset() {
    setPostPage(1);
    setHasMorePosts(false);
  }

  async function loadMorePosts() {
    if (loadingMore || !hasMorePosts) return;
    setLoadingMore(true);
    try {
      const nextPage = postPage + 1;
      const res = await apiFetch(`/get-user-posts?username=${encodeURIComponent(target)}&page=${nextPage}&limit=${POST_PAGE_SIZE}${currentUser ? `&viewer=${encodeURIComponent(currentUser)}` : ''}`);
      if (!res.ok) throw new Error('Failed to load more posts');
      const batch = normalizePosts(await res.json());
      setPosts(prev => [...prev, ...batch.slice(0, POST_PAGE_SIZE)]);
      setPostPage(nextPage);
      setHasMorePosts(batch.length > POST_PAGE_SIZE);
    } catch (err) {
      console.error('Profile posts:', err);
    } finally {
      setLoadingMore(false);
    }
  }

  const connectionNames = useMemo(() => {
    if (!profile) return [];
    const set = new Set([
      ...(Array.isArray(profile.followers) ? profile.followers : []),
      ...(Array.isArray(profile.friends) ? profile.friends : []),
    ]);
    return [...set].filter(Boolean);
  }, [profile]);

  const followingNames = useMemo(
    () => (Array.isArray(profile?.following) ? profile.following.filter(Boolean) : []),
    [profile]
  );

  const isOwner = !!currentUser && !!profile && currentUser === profile.username;
  const pinnedPost = profile?.pinned_post || null;
  const feedPosts = useMemo(() => {
    const pinnedId = pinnedPost?.id;
    if (!pinnedId) return posts;
    return posts.filter(post => post.id !== pinnedId);
  }, [posts, pinnedPost]);

  const mutuals = useMemo(() => {
    const fromServer = Array.isArray(profile?.mutual_profiles) ? profile.mutual_profiles : [];
    return fromServer.filter(person => person?.username).slice(0, 12);
  }, [profile]);

  function openPeople(kind) {
    setPeople(kind);
    setPeopleLoading(!profilesLoaded);
  }

  function shareProfile() {
    setMoreOpen(false);
    openShare({
      type: 'profile',
      title: profile.fullname || profile.username,
      text: `Check out @${profile.username} on Textmob`,
      url: `${window.location.origin}/@${encodeURIComponent(profile.username)}`,
    });
  }

  async function reportProfile() {
    setMoreOpen(false);
    if (!currentUser) {
      window.showAuthPrompt?.('Log in to report a profile');
      return;
    }
    const details = window.prompt('What is wrong with this account?') || '';
    try {
      await reportContent({ reporter: currentUser, target: profile.username, type: 'profile', reason: 'user_report', details });
      setActionNotice('Report sent to the safety team');
    } catch (_) {
      setActionNotice('Could not submit report');
    }
    setTimeout(() => setActionNotice(''), 2200);
  }

  async function toggleBlock() {
    setMoreOpen(false);
    if (!currentUser) {
      window.showAuthPrompt?.('Log in to block a profile');
      return;
    }
    try {
      await apiFetch('/block', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: currentUser, targetUsername: profile.username, action: 'block' }),
      });
      setActionNotice('Profile blocked');
    } catch (_) {
      setActionNotice('Could not block profile');
    }
    setTimeout(() => setActionNotice(''), 2200);
  }

  if (loading) {
    return (
      <div className="min-h-screen tm-canvas pb-24 md:pb-8">
        <div className="mx-auto max-w-3xl px-3 pt-4 md:px-6">
          <div className="h-32 animate-pulse rounded-3xl bg-black/[0.06] dark:bg-white/10 md:h-48" />
          <div className="relative -mt-10 px-4">
            <div className="h-20 w-20 animate-pulse rounded-full border-4 border-white bg-gray-200 dark:border-slate-900 dark:bg-white/10 md:h-24 md:w-24" />
          </div>
          <div className="mt-4 space-y-3 px-4">
            <div className="h-4 w-40 animate-pulse rounded-full bg-black/[0.06] dark:bg-white/10" />
            <div className="h-3 w-24 animate-pulse rounded-full bg-black/[0.06] dark:bg-white/10" />
            <div className="h-3 w-2/3 animate-pulse rounded-full bg-black/[0.06] dark:bg-white/10" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="flex min-h-screen items-center justify-center tm-canvas">
        <div className="px-6 text-center">
          <p className="mb-2 text-sm text-red-500">{error || 'Profile not found'}</p>
          <button type="button" onClick={() => window.history.back()} className="text-xs font-semibold text-brand-600 hover:underline">
            Go back
          </button>
        </div>
      </div>
    );
  }

  const bio = profile.biography || '';
  const bioLines = bio.split('\n');
  const bioTruncatable = bio.length > 180 || bioLines.length > 4;
  const bioText = bioExpanded || !bioTruncatable ? bio : `${bio.slice(0, 180).trimEnd()}…`;
  const websiteLabel = (profile.website || '').replace(/^https?:\/\//, '');
  const activeTab = people ? null : tab;

  return (
    <div className="min-h-screen tm-canvas pb-28 md:pb-10">
      <div className="mx-auto max-w-3xl px-0 md:px-6 md:pt-6">
        <div className="relative">
          <div className="relative h-36 overflow-hidden bg-gray-100 dark:bg-slate-800 md:h-56 md:rounded-[28px] md:ring-1 md:ring-black/5">
            {profile.cover_photo ? (
              <img src={profile.cover_photo} alt="Cover" className="h-full w-full object-cover" />
            ) : (
              <div className="h-full w-full bg-[radial-gradient(circle_at_20%_20%,#eaf0ff,transparent_55%),radial-gradient(circle_at_80%_0%,#e8fbf5,transparent_50%),linear-gradient(135deg,#f8fafc,#eef2ff)] dark:bg-[radial-gradient(circle_at_20%_20%,#1e2a4a,transparent_55%),radial-gradient(circle_at_80%_0%,#0f2c28,transparent_50%),linear-gradient(135deg,#0f172a,#111827)]">
                <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" className="opacity-[0.18]">
                  <defs>
                    <pattern id="profile-grid" width="36" height="36" patternUnits="userSpaceOnUse">
                      <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#4555F2" strokeWidth="0.75" />
                    </pattern>
                  </defs>
                  <rect width="100%" height="100%" fill="url(#profile-grid)" />
                </svg>
              </div>
            )}
            <button
              type="button"
              onClick={() => window.history.back()}
              className="absolute left-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/35 text-white transition-colors hover:bg-black/55"
              aria-label="Go back"
            >
              <Icon path="M15 19l-7-7 7-7" className="h-4 w-4" />
            </button>
          </div>

          <div className="px-4 md:px-6">
            <div className="flex items-end justify-between">
              <div className="mt-3 md:mt-4">
                <img
                  src={profile.profile_pic || DEFAULT_AVATAR}
                  alt={profile.fullname || profile.username}
                  className="h-24 w-24 rounded-full border-[5px] border-white object-cover dark:border-slate-900 md:h-28 md:w-28"
                />
              </div>
              <div className="mb-1 flex items-center gap-2">
                {isOwner ? (
                  <>
                    <a href="/accountscenter" data-lexum={true} className="rounded-full border border-black/10 bg-white/70 px-4 py-1.5 text-xs font-bold text-gray-800 transition-colors hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-100">
                      Edit profile
                    </a>
                    <a href="/accountscenter?tab=posts" data-lexum={true} className="rounded-full bg-brand-600 px-4 py-1.5 text-xs font-bold text-white transition-colors hover:bg-brand-700">
                      Insights
                    </a>
                  </>
                ) : currentUser ? (
                  <>
                    <FollowAction targetUsername={profile.username} currentUsername={currentUser} />
                    <a href={`/chats?with=${encodeURIComponent(profile.username)}`} data-lexum={true} className="rounded-full bg-brand-600 px-4 py-1.5 text-xs font-bold text-white transition-colors hover:bg-brand-700">
                      Message
                    </a>
                    <div className="relative" ref={moreRef}>
                      <button
                        type="button"
                        onClick={() => setMoreOpen(open => !open)}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-black/10 bg-white/70 text-gray-600 transition-colors hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
                        aria-label="More options"
                      >
                        <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
                      </button>
                      {moreOpen && (
                        <div className="absolute right-0 z-30 mt-2 w-44 overflow-hidden rounded-2xl border border-black/[0.08] bg-white py-1 text-left dark:border-white/10 dark:bg-slate-900">
                          <button type="button" onClick={shareProfile} className="flex w-full items-center gap-2 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10">
                            <Icon path="M4 12v7a2 2 0 002 2h12a2 2 0 002-2v-7M16 6l-4-4-4 4M12 2v13" className="h-3.5 w-3.5" /> Share profile
                          </button>
                          <button type="button" onClick={reportProfile} className="flex w-full items-center gap-2 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10">
                            <Icon path="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" className="h-3.5 w-3.5" /> Report
                          </button>
                          <button type="button" onClick={toggleBlock} className="flex w-full items-center gap-2 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10">
                            <Icon path="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" className="h-3.5 w-3.5" /> Block
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <a href="/auth" data-lexum={true} className="rounded-full bg-brand-600 px-4 py-1.5 text-xs font-bold text-white transition-colors hover:bg-brand-700">Log in</a>
                    <a href="/auth" data-lexum={true} className="rounded-full border border-black/10 bg-white/70 px-4 py-1.5 text-xs font-bold text-gray-800 transition-colors hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-100">Sign up</a>
                  </>
                )}
              </div>
            </div>

            <div className="mt-3">
              <h1 className="flex flex-wrap items-center gap-2 text-xl font-extrabold leading-tight text-gray-950 dark:text-white md:text-2xl">
                {profile.fullname || profile.username}
                {profile.verified && <VerifiedBadge className="h-5 w-5" />}
              </h1>
              <p className="mt-0.5 text-sm text-gray-400">@{profile.username}</p>

              {bio && (
                <div className="mt-3">
                  <p className="whitespace-pre-line text-sm leading-relaxed text-gray-700 dark:text-slate-300">{bioText}</p>
                  {bioTruncatable && (
                    <button type="button" onClick={() => setBioExpanded(expanded => !expanded)} className="mt-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400">
                      {bioExpanded ? 'Show less' : 'Show more'}
                    </button>
                  )}
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                {profile.location && (
                  <span className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-slate-400">
                    <Icon path="M15 10.5a3 3 0 11-6 0 3 3 0 016 0zM19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" className="h-3.5 w-3.5" />
                    {profile.location}
                  </span>
                )}
                {websiteLabel && (
                  <a href={profile.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400">
                    <Icon path="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.1-1.1m.758-4.9a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" className="h-3.5 w-3.5" />
                    {websiteLabel}
                  </a>
                )}
                {profile.created_at && (
                  <span className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-slate-400">
                    <Icon path="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" className="h-3.5 w-3.5" />
                    Joined {fmtDate(profile.created_at)}
                  </span>
                )}
              </div>

              {mutuals.length > 0 && (
                <div className="mt-4 flex items-center gap-2.5">
                  <div className="flex -space-x-2">
                    {mutuals.slice(0, 4).map(person => (
                      <a key={person.username} href={`/@${encodeURIComponent(person.username)}`} data-lexum={true} className="h-7 w-7 overflow-hidden rounded-full ring-2 ring-white dark:ring-slate-900">
                        <img src={person.profile_pic || DEFAULT_AVATAR} alt={person.username} className="h-full w-full object-cover" loading="lazy" />
                      </a>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-slate-400">
                    Followed by{' '}
                    <button type="button" onClick={() => openPeople('connections')} className="font-semibold text-gray-800 hover:underline dark:text-slate-200">
                      {mutuals.slice(0, 2).map(person => person.fullname || person.username).join(', ')}
                    </button>
                    {profile.mutual_count > 2 ? ` and ${fmtCount(profile.mutual_count - 2)} others` : ''}
                  </p>
                </div>
              )}

              <div className="mt-4 grid grid-cols-3 divide-x divide-black/[0.06] rounded-2xl border border-black/[0.06] bg-white py-2.5 dark:divide-white/10 dark:border-white/10 dark:bg-slate-900/60">
                <button type="button" onClick={() => { setPeople(null); setTab('posts'); }} className="px-2 text-center transition-opacity hover:opacity-70">
                  <span className="block text-base font-extrabold text-gray-950 dark:text-white">{fmtCount(profile.post_count ?? posts.length)}</span>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">Posts</span>
                </button>
                <button type="button" onClick={() => openPeople('connections')} className="px-2 text-center transition-opacity hover:opacity-70">
                  <span className="block text-base font-extrabold text-gray-950 dark:text-white">{fmtCount(connectionNames.length)}</span>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">Connections</span>
                </button>
                <button type="button" onClick={() => openPeople('following')} className="px-2 text-center transition-opacity hover:opacity-70">
                  <span className="block text-base font-extrabold text-gray-950 dark:text-white">{fmtCount(followingNames.length)}</span>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">Following</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 px-0 md:px-0">
          {people ? (
            <div className="px-3 md:px-0">
              <PeoplePanel
                title={people === 'following' ? 'Following' : 'Connections'}
                names={people === 'following' ? followingNames : connectionNames}
                profiles={profiles}
                loading={peopleLoading && !profilesLoaded}
                currentUser={currentUser}
                onBack={() => setPeople(null)}
              />
            </div>
          ) : (
            <>
              <div className="sticky top-0 z-20 border-y border-black/[0.06] bg-white dark:border-white/10 dark:bg-slate-900 md:top-2 md:rounded-2xl md:border">
                <div className="flex px-1">
                  {TABS.map(item => {
                    const count = item.id === 'posts' ? profile.post_count ?? posts.length : item.id === 'gists' ? gists.length : undefined;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTab(item.id)}
                        className={`relative flex-1 py-3 text-sm font-semibold transition-colors ${activeTab === item.id ? 'text-gray-950 dark:text-white' : 'text-gray-400 hover:text-gray-600 dark:hover:text-slate-200'}`}
                      >
                        {item.label}
                        {count > 0 && <span className={`ml-1.5 text-[11px] font-bold ${activeTab === item.id ? 'text-brand-600 dark:text-brand-400' : 'text-gray-300 dark:text-slate-600'}`}>{fmtCount(count)}</span>}
                        {activeTab === item.id && <span className="absolute bottom-0 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-brand-600" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-2 overflow-hidden md:mt-3 md:rounded-3xl md:border md:border-black/[0.06] md:bg-white dark:md:border-white/10 dark:md:bg-slate-900/50">
                {tab === 'posts' && (
                  <>
                    {pinnedPost && (
                      <div className="border-b border-black/[0.06] px-3 py-3 dark:border-white/10 md:px-4">
                        <p className="mb-2 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.18em] text-brand-600 dark:text-brand-400">
                          <Icon path="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" className="h-3 w-3" /> Pinned post
                        </p>
                        <HomeFeed propPosts={[pinnedPost]} hideDesktopTabs />
                      </div>
                    )}
                    {feedPosts.length === 0 && !pinnedPost ? (
                      <p className="py-16 text-center text-sm text-gray-400">No posts yet.</p>
                    ) : (
                      <HomeFeed propPosts={feedPosts} hideDesktopTabs />
                    )}
                    {hasMorePosts && (
                      <div className="flex justify-center py-5">
                        <button
                          type="button"
                          onClick={loadMorePosts}
                          disabled={loadingMore}
                          className="rounded-full bg-black/[0.06] px-5 py-2 text-xs font-bold text-gray-700 transition-colors hover:bg-black/10 disabled:cursor-wait disabled:opacity-50 dark:bg-white/10 dark:text-slate-200"
                        >
                          {loadingMore ? 'Loading…' : 'Load more posts'}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {tab === 'gists' && (
                  <div className="space-y-3 p-3 md:p-4">
                    {gists.length === 0 ? (
                      <p className="py-16 text-center text-sm text-gray-400">No gists yet.</p>
                    ) : (
                      gists.map(gist => <GistCard key={gist.id} gist={gist} />)
                    )}
                  </div>
                )}

                {tab === 'media' && <MediaGrid posts={posts} />}

                {tab === 'about' && <AboutPanel profile={profile} />}
              </div>
            </>
          )}
        </div>
      </div>

      {actionNotice && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-gray-950/90 px-4 py-2 text-xs font-semibold text-white md:bottom-8">
          {actionNotice}
        </div>
      )}
    </div>
  );
}

function FollowAction({ targetUsername, currentUsername }) {
  const [status, setStatus] = useState('loading');
  const [profileType, setProfileType] = useState('individual');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    setStatus('loading');
    apiFetch(`/follow-status?from=${encodeURIComponent(currentUsername)}&to=${encodeURIComponent(targetUsername)}`)
      .then(res => res.json())
      .then(data => {
        if (!active) return;
        setStatus(data.status || 'not_friended');
        setProfileType(String(data.profileType || 'individual').toLowerCase());
      })
      .catch(() => active && setStatus('not_friended'));
    return () => {
      active = false;
    };
  }, [targetUsername, currentUsername]);

  async function handleClick() {
    if (submitting || status === 'loading') return;
    setSubmitting(true);
    try {
      const isOrg = profileType !== 'individual';
      const endpoint = isOrg ? '/follow' : '/friend';
      const action = isOrg
        ? status === 'following' ? 'unfollow' : 'follow'
        : status === 'friended' ? 'unfriend' : 'friend';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: targetUsername, currentUsername, action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Action failed');
      setStatus(data.status);
    } catch (err) {
      console.error('FollowAction:', err);
    } finally {
      setSubmitting(false);
    }
  }

  const connected = status === 'following' || status === 'friended';
  const label = status === 'loading' ? '…' : connected ? (status === 'friended' ? 'Friends' : 'Following') : status === 'not_following' ? 'Follow' : 'Add friend';

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={submitting || status === 'loading'}
      className={`rounded-full px-4 py-1.5 text-xs font-bold transition-colors active:scale-95 ${submitting || status === 'loading' ? 'cursor-wait bg-gray-100 text-gray-400' : connected ? 'border border-black/10 bg-white/70 text-gray-800 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-100' : 'bg-brand-600 text-white hover:bg-brand-700'}`}
    >
      {submitting ? 'Wait…' : label}
    </button>
  );
}
