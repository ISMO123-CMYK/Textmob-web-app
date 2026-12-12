import { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { apiFetch } from '../../config/api';
import { VerifiedBadge } from '../../components/ui/VerifiedBadge';
import { DEFAULT_AVATAR } from '../../utils/defaultAvatar';

// Persisted "watched snaps" list. The Snaps page also writes to the same list
// (via markSnapViewed), so a snap watched there shows as "Viewed" here too.
export const VIEWED_SNAPS_KEY = 'textmob_viewed_snaps';
const MAX_SEEN = 2000;

export function getViewedSnapIds() {
  try {
    const arr = JSON.parse(localStorage.getItem(VIEWED_SNAPS_KEY) || '[]');
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

export function markSnapViewed(id) {
  if (id === undefined || id === null || id === '') return;
  try {
    const ids = getViewedSnapIds();
    ids.add(String(id));
    localStorage.setItem(VIEWED_SNAPS_KEY, JSON.stringify(Array.from(ids).slice(-MAX_SEEN)));
    window.dispatchEvent(new CustomEvent('textmob-snap-viewed', { detail: { id: String(id) } }));
  } catch {}
}

function getSeenSnapIdsForFeed() {
  return Array.from(getViewedSnapIds()).join(',');
}

function goto(path) {
  if (window.Lexum) window.Lexum.navigate(path);
  else window.location.href = path;
}

function snapPoster(snap) {
  const media = Array.isArray(snap?.media) ? snap.media : [];
  return snap?.thumbnail || snap?.poster || media[0] || DEFAULT_AVATAR;
}

export function SnapSuggestionsStrip({ username }) {
  const [snaps, setSnaps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [seen, setSeen] = useState(() => getViewedSnapIds());

  const stripRef = useRef(null);
  const fetchedFor = useRef(null);
  const endedRef = useRef(false);

  // Keep the tags in sync when a snap is viewed on the Snaps page (or here).
  useEffect(() => {
    const onViewed = () => setSeen(getViewedSnapIds());
    window.addEventListener('textmob-snap-viewed', onViewed);
    return () => window.removeEventListener('textmob-snap-viewed', onViewed);
  }, []);

  useEffect(() => {
    if (!username) return;
    if (fetchedFor.current === username) return;
    fetchedFor.current = username;
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const res = await apiFetch('/snaps-feed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username,
            limit: 5,
            page: 1,
            previewOnly: true,
            seenIds: getSeenSnapIdsForFeed() || undefined,
          }),
        });
        if (!active) return;
        if (!res.ok) throw new Error('snap feed failed');
        const data = await res.json();
        if (!active) return;
        // Feed gives up to 5 recommendations; the strip is 4 snap cards + "See all".
        setSnaps((data?.snaps || []).slice(0, 4));
        endedRef.current = false;
      } catch {
        if (active) setSnaps([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [username]);

  // Drop the strip once every recommended snap has been watched.
  useEffect(() => {
    if (loading || snaps.length === 0) return;
    if (snaps.every(s => seen.has(String(s.id)))) setSnaps([]);
  }, [loading, snaps, seen]);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    let nearEnd = false;
    const checkEnd = () => {
      nearEnd = (el.scrollLeft || 0) + el.clientWidth >= el.scrollWidth - 24;
      if (nearEnd && endedRef.current !== true) {
        endedRef.current = true;
        window.dispatchEvent(new CustomEvent('textmob-snaps-strip-end'));
      }
    };
    el.addEventListener('scroll', checkEnd, { passive: true });
    window.addEventListener('resize', checkEnd);
    checkEnd();
    return () => {
      el.removeEventListener('scroll', checkEnd);
      window.removeEventListener('resize', checkEnd);
    };
  }, [loading, snaps]);



  if (!loading && snaps.length === 0) return null;

  const openSnap = (snap) => {
    markSnapViewed(snap.id);
    goto(`/snaps/${encodeURIComponent(snap.id)}`);
  };

  const avatarFor = (snap) => snap.profile_pic || snap.author_profile_pic || DEFAULT_AVATAR;

  return (
    <section className="px-3.5 pt-3 pb-1.5">
      <div className="flex items-center justify-between mb-1.5 px-0.5">
        <h3 className="text-[11px] font-black uppercase tracking-[0.16em] text-gray-500 dark:text-slate-400">
          Snaps for you
        </h3>
        <button
          onClick={() => goto('/snaps')}
          className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline"
        >
          See all
        </button>
      </div>
      <div
        ref={stripRef}
        className="flex gap-2.5 overflow-x-auto snap-x scrollbar-none -mx-3.5 px-3.5 pb-2"
        role="list"
        aria-label="Suggested snaps to watch"
      >
        {loading ? (
          [0, 1, 2, 3].map(i => (
            <div key={i} className="flex-shrink-0 w-[76px] sm:w-[86px] h-[112px] sm:h-[126px] rounded-2xl bg-gray-200/70 dark:bg-white/10 animate-pulse" />
          ))
        ) : (
          <>
            {snaps.map((snap) => {
              const id = String(snap.id);
              const isSeen = seen.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => openSnap(snap)}
                  className="group relative flex-shrink-0 w-[76px] sm:w-[86px] h-[112px] sm:h-[126px] rounded-2xl overflow-hidden text-left snap-start active:scale-[0.97] transition-transform bg-slate-900"
                  aria-label={`Watch snap by ${snap.username}`}
                >
                  <img
                    src={snapPoster(snap)}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-black/35" />
                  {/* Verified ring around the avatar, like the stories bar */}
                  <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                    <img
                      src={avatarFor(snap)}
                      alt=""
                      className="w-5 h-5 rounded-full object-cover ring-2 ring-white"
                    />
                    {snap.verified === true && <VerifiedBadge className="w-3 h-3 drop-shadow" />}
                  </div>
                  {/* Tag: red [new] when not watched, plain "Viewed" when watched */}
                  <span
                    className={
                      isSeen
                        ? 'absolute top-1.5 right-1.5 rounded-full bg-black/55 backdrop-blur-md px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wide text-white'
                        : 'absolute top-1.5 right-1.5 rounded-full bg-red-500 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wide text-white'
                    }
                  >
                    {isSeen ? 'Viewed' : 'new'}
                  </span>
                  <div className="absolute inset-x-0 bottom-0 px-1.5 pb-1.5">
                    <p className="text-[10px] font-bold text-white leading-tight truncate">
                      @{snap.username}
                    </p>
                    {snap.text && (
                      <p className="text-[9px] text-white/75 leading-tight truncate">{snap.text}</p>
                    )}
                  </div>
                </button>
              );
            })}
          </>
        )}
        {/* Final "See all" card — last scroll position → /snaps */}
        <button
          type="button"
          onClick={() => goto('/snaps')}
          className="group relative flex-shrink-0 w-[76px] sm:w-[86px] h-[112px] sm:h-[126px] rounded-2xl overflow-hidden text-left snap-start bg-brand-600 hover:bg-brand-700 flex flex-col items-center justify-center gap-1.5 text-white active:scale-[0.97] transition-colors"
        >
          <ArrowRight className="w-5 h-5 transition-transform group-hover:translate-x-0.5" />
          <span className="text-[10px] font-black uppercase tracking-wide">See all</span>
        </button>
      </div>
    </section>
  );
}

export default SnapSuggestionsStrip;