import { useState, useEffect } from 'react';
import { apiFetch } from '../../config/api';
import { cn } from '../../utils/classNames';
import GiftIcon from '../../components/ui/GiftIcon';

function formatStat(num) {
  const n = Number(num) || 0;
  if (n >= 1000000) {
    const formatted = (n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 2);
    return `${formatted.replace(/\.?0+$/, '')}M`;
  }
  if (n >= 1000) {
    const formatted = (n / 1000).toFixed(n % 1000 === 0 ? 0 : 2);
    return `${formatted.replace(/\.?0+$/, '')}K`;
  }
  return n.toLocaleString();
}

function getAvatarInitials(fullname, username) {
  const fallback = username || '?';
  if (!fullname) return fallback[0].toUpperCase();
  const parts = fullname.trim().split(' ');
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0][0]).toUpperCase();
}

function Avatar({ user, size = 'md', ring = 'default' }) {
  return (
    <span
      className={cn(
        'flex flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-600 font-black text-white',
        size === 'lg' ? 'h-20 w-20 text-xl' : size === 'sm' ? 'h-9 w-9 text-[11px]' : 'h-14 w-14 text-sm',
        ring === 'champion' && 'ring-4 ring-white/25',
        ring === 'silver' && 'ring-2 ring-slate-200 dark:ring-slate-600',
        ring === 'bronze' && 'ring-2 ring-orange-200 dark:ring-orange-500/40'
      )}
    >
      {user.avatar ? (
        <img src={user.avatar} alt={user.fullname || user.username} className="h-full w-full object-cover" />
      ) : (
        getAvatarInitials(user.fullname, user.username)
      )}
    </span>
  );
}

function Crown({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5m14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z" />
    </svg>
  );
}

const PODIUM = {
  1: {
    label: 'Champion',
    order: 'order-1 md:order-2',
    card: 'border-brand-600 bg-brand-600 text-white',
    chip: 'bg-white/15 text-white',
    handle: 'text-white/70',
    soft: 'text-white/60',
    rule: 'border-white/20',
    avatarRing: 'champion',
    gift: 'border-white/40 text-white hover:bg-white/10',
    numeral: 'text-white/10',
  },
  2: {
    label: 'Runner-up',
    order: 'order-2 md:order-1',
    card: 'border-gray-200 bg-white dark:border-white/10 dark:bg-slate-900',
    chip: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
    handle: 'text-gray-500 dark:text-slate-400',
    soft: 'text-gray-400 dark:text-slate-500',
    rule: 'border-gray-200 dark:border-white/10',
    avatarRing: 'silver',
    gift: 'border-gray-200 text-gray-700 hover:border-brand-600 hover:text-brand-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-brand-400 dark:hover:text-brand-400',
    numeral: 'text-gray-900/[0.045] dark:text-white/[0.05]',
  },
  3: {
    label: 'Third place',
    order: 'order-3',
    card: 'border-orange-200 bg-orange-50/70 dark:border-orange-500/30 dark:bg-orange-500/[0.06]',
    chip: 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300',
    handle: 'text-gray-500 dark:text-slate-400',
    soft: 'text-gray-400 dark:text-slate-500',
    rule: 'border-orange-200/70 dark:border-orange-500/20',
    avatarRing: 'bronze',
    gift: 'border-orange-200 text-orange-700 hover:bg-orange-100/60 dark:border-orange-500/30 dark:text-orange-300 dark:hover:bg-orange-500/10',
    numeral: 'text-orange-900/[0.06] dark:text-orange-200/[0.07]',
  },
};

function PodiumCard({ user, rank, currentUser, onGift }) {
  const tone = PODIUM[rank] || PODIUM[3];
  const isFirst = rank === 1;
  const isYou = !!currentUser && String(user.username).toLowerCase() === String(currentUser).toLowerCase();
  const score = Number(user.score) || (Number(user.totalLikes) || 0) + (Number(user.followersCount) || 0);
  const statTile = isFirst ? 'bg-white/10' : 'bg-gray-50 dark:bg-white/5';

  return (
    <article
      className={cn(
        'relative overflow-hidden rounded-3xl border p-4 transition-colors md:p-5',
        tone.order,
        tone.card,
        isYou && !isFirst && 'border-brand-600 dark:border-brand-400'
      )}
    >
      <span className={cn('pointer-events-none absolute -right-1 -top-4 select-none text-[86px] font-black leading-none tracking-tighter', tone.numeral)}>
        {rank}
      </span>

      <div className="relative flex items-center justify-between">
        <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em]', tone.chip)}>
          {isFirst && <Crown className="h-2.5 w-2.5 text-amber-300" />}
          {isYou ? 'You' : tone.label}
        </span>
        <span className={cn('text-[10px] font-black uppercase tracking-[0.18em]', tone.soft)}>
          #{String(rank).padStart(2, '0')}
        </span>
      </div>

      <a href={`/@${user.username}`} data-lexum={true} className="relative mt-3 flex flex-col items-center text-center">
        <Avatar user={user} size={isFirst ? 'lg' : 'md'} ring={tone.avatarRing} />
        <span className="mt-2.5 block w-full truncate text-sm font-black leading-tight md:text-base">
          {user.fullname || user.username}
        </span>
        <span className={cn('mt-0.5 block w-full truncate text-[11px] font-medium', tone.handle)}>
          @{user.username}
        </span>
      </a>

      <div className={cn('relative mt-4 rounded-2xl px-3 py-2.5 text-center', statTile)}>
        <p className={cn('text-[9px] font-black uppercase tracking-[0.16em]', tone.soft)}>Total score</p>
        <p className="mt-0.5 text-2xl font-black tracking-tight">{formatStat(score)}</p>
      </div>

      <div className="relative mt-2 grid grid-cols-2 gap-2">
        <div className={cn('rounded-xl px-2 py-2 text-center', statTile)}>
          <p className="text-xs font-black">{formatStat(user.totalLikes)}</p>
          <p className={cn('mt-0.5 text-[9px] font-bold uppercase tracking-wide', tone.soft)}>Likes</p>
        </div>
        <div className={cn('rounded-xl px-2 py-2 text-center', statTile)}>
          <p className="text-xs font-black">{formatStat(user.followersCount)}</p>
          <p className={cn('mt-0.5 text-[9px] font-bold uppercase tracking-wide', tone.soft)}>Followers</p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onGift(user)}
        className={cn('relative mt-3 w-full rounded-full border py-2 text-[9px] font-black uppercase tracking-[0.12em] transition-colors', tone.gift)}
      >
        Gift Mobcoins
      </button>
    </article>
  );
}

function ShortlistRow({ user, rank, currentUser, onGift }) {
  const isYou = !!currentUser && String(user.username).toLowerCase() === String(currentUser).toLowerCase();
  const score = Number(user.score) || (Number(user.totalLikes) || 0) + (Number(user.followersCount) || 0);

  return (
    <div className="flex items-center gap-3 px-4 py-4 md:gap-5 md:px-5">
      <span className="w-7 flex-shrink-0 text-sm font-black tabular-nums text-gray-300 dark:text-slate-600">
        {String(rank).padStart(2, '0')}
      </span>
      <Avatar user={user} size="sm" />
      <a href={`/@${user.username}`} data-lexum={true} className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold">
          {user.fullname || user.username}
          {isYou && <span className="ml-1.5 text-[10px] font-black uppercase text-brand-600 dark:text-brand-400">You</span>}
        </span>
        <span className="block truncate text-[11px] text-gray-500 dark:text-slate-400">@{user.username}</span>
      </a>
      <div className="hidden w-40 flex-shrink-0 grid-cols-2 gap-4 text-right sm:grid">
        <div>
          <p className="text-xs font-bold">{formatStat(user.totalLikes)}</p>
          <p className="text-[9px] font-bold uppercase tracking-wide text-gray-400">Likes</p>
        </div>
        <div>
          <p className="text-xs font-bold">{formatStat(user.followersCount)}</p>
          <p className="text-[9px] font-bold uppercase tracking-wide text-gray-400">Followers</p>
        </div>
      </div>
      <span className="w-12 flex-shrink-0 text-right text-sm font-black tabular-nums">{formatStat(score)}</span>
      <button
        type="button"
        onClick={() => onGift(user)}
        className="flex-shrink-0 rounded-full border border-gray-200 px-3 py-1.5 text-[10px] font-black uppercase tracking-wide text-gray-600 transition-colors hover:border-brand-600 hover:text-brand-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-brand-400 dark:hover:text-brand-400"
      >
        Gift
      </button>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="animate-pulse">
      <div className="grid gap-4 md:grid-cols-3 md:items-end">
        {[0, 1, 2].map(i => (
          <div
            key={i}
            className={cn(
              'rounded-3xl border border-gray-200 bg-white p-5 dark:border-white/10 dark:bg-slate-900',
              i === 1 ? 'order-1 md:order-2' : i === 0 ? 'order-2 md:order-1' : 'order-3'
            )}
          >
            <div className="h-2 w-16 rounded-full bg-gray-100 dark:bg-white/10" />
            <div className="mt-6 flex items-center gap-4">
              <div className="h-16 w-16 rounded-full bg-gray-100 dark:bg-white/10" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-2/3 rounded-full bg-gray-100 dark:bg-white/10" />
                <div className="h-2 w-1/3 rounded-full bg-gray-100 dark:bg-white/10" />
              </div>
            </div>
            <div className="mt-6 h-8 w-24 rounded-lg bg-gray-100 dark:bg-white/10" />
          </div>
        ))}
      </div>
      <div className="mt-10 space-y-4">
        {[0, 1].map(i => (
          <div key={i} className="flex items-center gap-3 border-t border-gray-200 pt-4 dark:border-white/10">
            <div className="h-9 w-9 rounded-full bg-gray-100 dark:bg-white/10" />
            <div className="h-3 w-1/3 rounded-full bg-gray-100 dark:bg-white/10" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function HallOfFameContent() {
  const [leaders, setLeaders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [giftTarget, setGiftTarget] = useState(null);
  const [giftAmount, setGiftAmount] = useState('');
  const [giftSending, setGiftSending] = useState(false);
  const [giftStatus, setGiftStatus] = useState(null);

  const currentUser = localStorage.currentUser || localStorage.getItem('currentUser') || '';

  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Escape') return;
      setGiftTarget(null);
      setGiftAmount('');
      setGiftStatus(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function fetchLeaderboard(isRefresh = false) {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setErrorMessage(null);
    try {
      const res = await apiFetch('/leaderboard');
      const data = await res.json();
      if (data?.success) setLeaders(data.leaderboard || []);
      else setErrorMessage("Couldn't load the board.");
    } catch {
      setErrorMessage('Network error.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    fetchLeaderboard();
  }, []);

  function openGift(user) {
    setGiftTarget(user);
    setGiftAmount('');
    setGiftStatus(null);
  }

  async function handleGiftTransfer() {
    setGiftStatus(null);
    const amount = parseInt(giftAmount, 10);
    if (!giftTarget?.username) return setGiftStatus({ error: 'Invalid recipient.' });
    if (!amount || amount <= 0) return setGiftStatus({ error: 'Enter a valid amount.' });
    if (!currentUser) return setGiftStatus({ error: 'Sign in to send.' });

    setGiftSending(true);
    try {
      const res = await apiFetch('/t/send-mobcoins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromId: currentUser, toIds: [giftTarget.username], amount }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) return setGiftStatus({ error: data?.error || 'Failed.' });
      setGiftStatus({ success: data.message || 'Sent!' });
      fetchLeaderboard(true);
    } catch {
      setGiftStatus({ error: 'Network error.' });
    } finally {
      setGiftSending(false);
    }
  }

  const topThree = leaders.slice(0, 3);
  const shortlist = leaders.slice(3);

  return (
    <div className="min-h-screen tm-canvas pb-24 text-gray-900 selection:bg-brand-600 selection:text-white dark:text-slate-100 md:pb-12">
      <div className="mx-auto max-w-5xl px-4 pt-6 md:px-8 md:pt-10">
        <header className="rounded-3xl border border-gray-200 bg-white p-5 dark:border-white/10 dark:bg-slate-900 md:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white">
                <Crown className="h-6 w-6" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.28em] text-brand-600 dark:text-brand-400">
                  Textmob honours
                </p>
                <h1 className="mt-1 text-3xl font-black tracking-tight md:text-4xl">Hall of Fame</h1>
                <p className="mt-2 max-w-lg text-sm leading-relaxed text-gray-500 dark:text-slate-400">
                  The five names with the strongest reach on Textmob — ranked all time by the likes their work has
                  earned and the audience that keeps coming back.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 sm:flex-col sm:items-end">
              <button
                type="button"
                onClick={() => fetchLeaderboard(true)}
                disabled={refreshing}
                className="rounded-full border border-gray-200 px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-gray-600 transition-colors hover:border-brand-600 hover:text-brand-600 disabled:opacity-40 dark:border-white/10 dark:text-slate-300 dark:hover:border-brand-400 dark:hover:text-brand-400"
              >
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>
        </header>

        <main className="pt-5 md:pt-7">
          {loading ? (
            <PageSkeleton />
          ) : errorMessage ? (
            <div className="rounded-3xl border border-red-200 bg-white px-6 py-12 text-center dark:border-red-500/30 dark:bg-slate-900">
              <p className="text-sm font-bold text-red-600 dark:text-red-400">{errorMessage}</p>
              <button
                type="button"
                onClick={() => fetchLeaderboard(true)}
                className="mt-4 rounded-full border border-red-200 px-4 py-1.5 text-xs font-black uppercase tracking-wide text-red-600 transition-colors hover:bg-red-50 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-500/10"
              >
                Try again
              </button>
            </div>
          ) : leaders.length === 0 ? (
            <div className="rounded-3xl border border-gray-200 bg-white px-6 py-20 text-center dark:border-white/10 dark:bg-slate-900">
              <p className="text-sm font-medium text-gray-500 dark:text-slate-400">
                The board is still empty. Be the first name here.
              </p>
            </div>
          ) : (
            <>
              <section className="grid gap-4 md:grid-cols-3 md:items-end">
                {topThree.map((user, index) => (
                  <PodiumCard
                    key={user.id || user.username || index}
                    user={user}
                    rank={index + 1}
                    currentUser={currentUser}
                    onGift={openGift}
                  />
                ))}
              </section>

              {shortlist.length > 0 && (
                <section className="mt-5 md:mt-7">
                  <div className="mb-3 flex items-center justify-between px-1">
                    <h2 className="text-[11px] font-black uppercase tracking-[0.2em] text-gray-500 dark:text-slate-400">
                      Honourable mentions
                    </h2>
                    <span className="text-[10px] font-bold uppercase tracking-wide text-gray-400">
                      Ranks 4–{3 + shortlist.length}
                    </span>
                  </div>
                  <div className="divide-y divide-gray-200 overflow-hidden rounded-3xl border border-gray-200 bg-white dark:divide-white/10 dark:border-white/10 dark:bg-slate-900">
                    {shortlist.map((user, index) => (
                      <ShortlistRow
                        key={user.id || user.username || index}
                        user={user}
                        rank={index + 4}
                        currentUser={currentUser}
                        onGift={openGift}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {giftTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={() => setGiftTarget(null)}>
          <div
            role="dialog"
            aria-modal="true"
            onClick={e => e.stopPropagation()}
            className="w-full overflow-hidden rounded-t-3xl border border-gray-200 bg-white dark:border-white/10 dark:bg-slate-900 sm:max-w-sm sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4 dark:border-white/10">
              <h3 className="text-sm font-black">Gift Mobcoins</h3>
              <button
                type="button"
                onClick={() => setGiftTarget(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2.4">
                  <path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex items-center gap-3 border-b border-gray-200 px-5 py-4 dark:border-white/10">
              <Avatar user={giftTarget} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">{giftTarget.fullname || giftTarget.username}</p>
                <p className="truncate text-[11px] text-gray-500 dark:text-slate-400">@{giftTarget.username}</p>
              </div>
            </div>

            <div className="px-5 py-5">
              <label className="block text-[10px] font-black uppercase tracking-[0.16em] text-gray-400">
                Amount
              </label>
              <div className="mt-2 flex items-center gap-2 rounded-2xl border border-gray-200 px-3 py-2.5 transition-colors focus-within:border-brand-600 dark:border-white/10 dark:focus-within:border-brand-400">
                <GiftIcon id="diamond" size={15} />
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  value={giftAmount}
                  onChange={e => setGiftAmount(e.target.value)}
                  placeholder="0"
                  className="flex-1 bg-transparent text-sm font-bold text-gray-900 outline-none placeholder:text-gray-300 dark:text-slate-100"
                  autoFocus
                />
                <span className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Mobcoins</span>
              </div>
              <p className="mt-2 text-[10px] font-medium text-gray-400">In-app asset. Non-fiat circulation.</p>
            </div>

            {giftStatus?.error && (
              <div className="mx-5 mb-4 rounded-2xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
                {giftStatus.error}
              </div>
            )}
            {giftStatus?.success && (
              <div className="mx-5 mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400">
                {giftStatus.success}
              </div>
            )}

            <div className="flex gap-2 border-t border-gray-200 px-5 py-4 dark:border-white/10">
              <button
                type="button"
                onClick={() => setGiftTarget(null)}
                className="flex-1 rounded-full border border-gray-200 py-2.5 text-[11px] font-black uppercase tracking-[0.12em] text-gray-600 transition-colors hover:bg-gray-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGiftTransfer}
                disabled={giftSending || !!giftStatus?.success}
                className="flex-1 rounded-full bg-brand-600 py-2.5 text-[11px] font-black uppercase tracking-[0.12em] text-white transition-colors hover:bg-brand-700 disabled:opacity-40"
              >
                {giftSending ? 'Sending…' : giftStatus?.success ? 'Sent' : 'Send gift'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
