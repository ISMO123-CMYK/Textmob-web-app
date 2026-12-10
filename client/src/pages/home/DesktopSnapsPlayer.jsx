import { useState, useEffect, useRef } from 'react';
import { apiFetch } from '../../config/api';
import { DEFAULT_AVATAR } from '../../utils/defaultAvatar';
import { openShare } from '../../components/ui/ShareModal';
import GiftCoinsModal from '../../components/ui/GiftCoinsModal';
import FollowButton from '../../components/ui/FollowButton';
import { VerifiedBadge } from '../../components/ui/VerifiedBadge';
import useProfileCache from '../../utils/useProfileCache';
import timeAgo from '../../utils/timeAgo';
import {
  Heart, MessageCircle, Share2, Bookmark, Gift, Play, Pause,
  Volume2, VolumeX, ChevronUp, ChevronDown, X, Send, MoreHorizontal, Maximize2
} from 'lucide-react';
import { cn } from '../../utils/classNames';

const SAVED_KEY = 'textmob_saved_posts';
const readSaved = (id) => {
  try {
    const arr = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    return Array.isArray(arr) && arr.map(String).includes(String(id));
  } catch { return false; }
};
const toggleSaved = (id) => {
  try {
    let arr = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    if (!Array.isArray(arr)) arr = [];
    const s = String(id);
    const i = arr.indexOf(s);
    if (i >= 0) arr.splice(i, 1); else arr.push(s);
    localStorage.setItem(SAVED_KEY, JSON.stringify(arr));
    return i < 0;
  } catch { return false; }
};

const fmtCount = (n) => {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
};

function renderSnapCaption(raw) {
  const plain = String(raw || '').replace(/<[^>]*>/g, '');
  return plain.split(/(#[\w-]+|@[\w.]+)/g).map((part, idx) => {
    if (part.startsWith('#') || part.startsWith('@')) {
      return <span key={idx} className="text-sky-300 font-semibold">{part}</span>;
    }
    return <span key={idx}>{part}</span>;
  });
}

function SnapSlide({ snap, currentUser, onLike, onCommentAdded, onNext, onPrev, hasNext, hasPrev }) {
  const videoRef = useRef(null);
  const cardRef = useRef(null);
  const touchStartYRef = useRef(null);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showPlayIcon, setShowPlayIcon] = useState(false);
  const [saved, setSaved] = useState(() => readSaved(snap?.id));
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [showGift, setShowGift] = useState(false);

  const authorProfile = useProfileCache(snap?.username);
  const liked = (snap?.likes || []).includes(currentUser);
  const mediaSrc = Array.isArray(snap?.media) ? snap.media[0] : snap?.media;
  const isVerified = snap?.verified === true || authorProfile?.verified === true;

  useEffect(() => {
    setPlaying(true);
    setProgress(0);
    setSaved(readSaved(snap?.id));
    setCommentsOpen(false);
    const v = videoRef.current;
    if (v) {
      v.currentTime = 0;
      v.play().catch(() => {});
    }
  }, [snap?.id]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
    setShowPlayIcon(true);
    setTimeout(() => setShowPlayIcon(false), 500);
  };

  const toggleMute = (e) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };

  const toggleFullscreen = (e) => {
    e.stopPropagation();
    if (!cardRef.current) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else cardRef.current.requestFullscreen?.().catch(() => {});
  };

  const submitComment = async () => {
    if (!currentUser) { window.showAuthPrompt?.('Log in to comment'); return; }
    const text = commentText.trim();
    if (!text || sendingComment) return;
    setSendingComment(true);
    try {
      await apiFetch('/add-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: snap.id, username: currentUser, comment: text }),
      });
      onCommentAdded(snap.id, { username: currentUser, text, created_at: new Date().toISOString() });
      setCommentText('');
    } catch {
    } finally {
      setSendingComment(false);
    }
  };

  if (!snap) return null;

  return (
    <div className="relative flex items-center justify-center gap-5 w-full max-w-[860px] mx-auto px-3 py-1">
      {/* Pro 9:16 TikTok-style Snap Card matching reference design (frosted page backdrop around it) */}
      <div
        ref={cardRef}
        onClick={togglePlay}
        onTouchStart={(e) => { touchStartYRef.current = e.touches?.[0]?.clientY ?? null; }}
        onTouchEnd={(e) => {
          if (touchStartYRef.current === null) return;
          const endY = e.changedTouches?.[0]?.clientY ?? touchStartYRef.current;
          const delta = touchStartYRef.current - endY;
          touchStartYRef.current = null;
          if (delta > 50 && hasNext) onNext();
          else if (delta < -50 && hasPrev) onPrev();
        }}
        className="relative w-full max-w-[400px] aspect-[9/16] max-h-[calc(100vh-110px)] rounded-[28px] overflow-hidden bg-slate-950 border border-gray-300/60 dark:border-white/15 cursor-pointer select-none"
      >
        {mediaSrc ? (
          <video
            ref={videoRef}
            src={mediaSrc}
            className="w-full h-full object-cover"
            loop
            playsInline
            muted={muted}
            onTimeUpdate={() => {
              const v = videoRef.current;
              if (v && v.duration) setProgress((v.currentTime / v.duration) * 100);
            }}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-white/50 text-sm">
            No video available
          </div>
        )}

        {/* Top Header Overlay: Avatar + Name + Verified + Time + Follow Pill + Menu */}
        <div
          className="absolute inset-x-0 top-0 p-4 bg-gradient-to-b from-black/75 via-black/30 to-transparent flex items-center justify-between gap-2 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => window.Lexum?.navigate(`/@${snap.username}`)}
            className="flex items-center gap-2 min-w-0 text-left"
          >
            <img
              src={authorProfile?.profile_pic || DEFAULT_AVATAR}
              alt={snap.username}
              className="w-8 h-8 rounded-full object-cover border border-white/75 shrink-0"
            />
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[13.5px] font-bold text-white truncate">
                {authorProfile?.fullname || snap.username}
              </span>
              {isVerified && <VerifiedBadge className="w-3.5 h-3.5" />}
              <span className="text-[11px] text-white/75 whitespace-nowrap">· {timeAgo(snap.created_at)}</span>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {currentUser !== snap.username && (
              <div className="scale-90 origin-right">
                <FollowButton targetUsername={snap.username} currentUsername={currentUser} onUpdate={() => {}} />
              </div>
            )}
            <button
              onClick={() => openShare(snap)}
              className="w-8 h-8 rounded-full bg-black/35 backdrop-blur-md text-white/90 hover:bg-black/55 flex items-center justify-center transition tm-no-shadow"
              aria-label="More options"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center Play Triangle Indicator (like reference image) */}
        {(!playing || showPlayIcon) && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
            <div className="w-16 h-16 rounded-full bg-black/35 backdrop-blur-md flex items-center justify-center text-white">
              {playing ? <Pause className="w-7 h-7 fill-white" /> : <Play className="w-8 h-8 fill-white ml-1" />}
            </div>
          </div>
        )}

        {/* Right-Side Vertical Action Stack (Heart, Comment, Share, Bookmark, Author Disc) */}
        <div
          className="absolute right-3.5 bottom-16 flex flex-col items-center gap-3.5 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          <button onClick={() => onLike(snap.id)} className="flex flex-col items-center gap-1 text-white active:scale-90 transition-transform tm-no-shadow">
            <Heart className={cn('w-7 h-7 transition-colors', liked ? 'fill-red-500 text-red-500' : 'fill-white text-white')} />
            <span className="text-[11px] font-bold">{fmtCount((snap.likes || []).length)}</span>
          </button>

          <button onClick={() => setCommentsOpen(o => !o)} className="flex flex-col items-center gap-1 text-white active:scale-90 transition-transform tm-no-shadow">
            <MessageCircle className="w-7 h-7 fill-white text-white" />
            <span className="text-[11px] font-bold">{fmtCount((snap.comments || []).length)}</span>
          </button>

          <button onClick={() => openShare(snap)} className="flex flex-col items-center gap-1 text-white active:scale-90 transition-transform tm-no-shadow">
            <Share2 className="w-6 h-6 text-white" strokeWidth={2.3} />
            <span className="text-[11px] font-bold">Share</span>
          </button>

          <button
            onClick={() => {
              if (!currentUser) { window.showAuthPrompt?.('Log in to save snaps'); return; }
              setSaved(toggleSaved(snap.id));
            }}
            className="flex flex-col items-center gap-1 text-white active:scale-90 transition-transform tm-no-shadow"
          >
            <Bookmark className={cn('w-6 h-6', saved ? 'fill-brand-400 text-brand-400' : 'fill-white text-white')} />
            <span className="text-[11px] font-bold">{saved ? 'Saved' : 'Save'}</span>
          </button>

          <button
            onClick={() => { if (!currentUser) { window.showAuthPrompt?.('Log in to gift Mobcoins'); return; } setShowGift(true); }}
            className="flex flex-col items-center gap-1 text-white active:scale-90 transition-transform tm-no-shadow"
            title="Gift Mobcoins"
          >
            <Gift className="w-6 h-6 text-amber-300" />
          </button>

          {/* Circular Author Disc at bottom of stack (like reference photo) */}
          <button
            onClick={() => window.Lexum?.navigate(`/@${snap.username}`)}
            className="w-8 h-8 rounded-full overflow-hidden border-2 border-white mt-0.5 active:scale-90 transition-transform"
            title={`@${snap.username}`}
          >
            <img src={authorProfile?.profile_pic || DEFAULT_AVATAR} alt="" className="w-full h-full object-cover" />
          </button>
        </div>

        {/* Bottom Caption, Hashtags, and Sleek Player Bar (Play + Scrubber + Fullscreen/Mute) */}
        <div
          className="absolute inset-x-0 bottom-0 p-4 pt-12 bg-gradient-to-t from-black/90 via-black/50 to-transparent z-10"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="pr-14 space-y-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold text-white">{authorProfile?.fullname || snap.username}</span>
              {isVerified && <VerifiedBadge className="w-3.5 h-3.5" />}
            </div>
            {snap.text && (
              <p className="text-[13px] text-white/95 leading-[17px] line-clamp-2">
                {renderSnapCaption(snap.text)}
              </p>
            )}
          </div>

          <div className="mt-3 flex items-center gap-2.5 text-white">
            <button onClick={togglePlay} className="p-0.5 hover:opacity-80 transition tm-no-shadow" aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
            </button>
            <div className="flex-1 h-1 bg-white/30 rounded-full overflow-hidden">
              <div className="h-full bg-white rounded-full transition-all duration-150" style={{ width: `${progress}%` }} />
            </div>
            <button onClick={toggleMute} className="p-0.5 hover:opacity-80 transition tm-no-shadow" aria-label={muted ? 'Unmute' : 'Mute'}>
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button onClick={toggleFullscreen} className="p-0.5 hover:opacity-80 transition tm-no-shadow" aria-label="Fullscreen">
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* In-Place Mobile Comments Sheet */}
        {commentsOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="md:hidden absolute inset-x-0 bottom-0 h-[62%] bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl rounded-t-3xl z-30 flex flex-col border-t border-gray-200/70 dark:border-white/10"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200/70 dark:border-white/10">
              <span className="text-xs font-bold text-gray-900 dark:text-slate-100">
                {(snap.comments || []).length} Comments
              </span>
              <button onClick={() => setCommentsOpen(false)} className="p-1.5 rounded-full text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-2 space-y-2.5">
              {(snap.comments || []).length === 0 ? (
                <p className="text-center text-xs text-gray-400 py-8">No comments yet — say something!</p>
              ) : (
                [...(snap.comments || [])].reverse().map((c, idx) => (
                  <div key={c.id || idx} className="text-xs">
                    <span className="font-bold text-gray-900 dark:text-slate-100 mr-1.5">@{c.username}</span>
                    <span className="text-gray-700 dark:text-slate-300">{String(c.text || '').replace(/<[^>]*>/g, '')}</span>
                  </div>
                ))
              )}
            </div>
            <div className="p-3 border-t border-gray-200/70 dark:border-white/10 flex items-center gap-2">
              <input
                value={commentText}
                onChange={e => setCommentText(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && submitComment()}
                placeholder="Add a comment…"
                className="flex-1 bg-gray-100 dark:bg-white/10 rounded-full px-3.5 py-2 text-xs text-gray-900 dark:text-slate-100 outline-none"
              />
              <button
                onClick={submitComment}
                disabled={sendingComment || !commentText.trim()}
                className="w-8 h-8 rounded-full bg-brand-600 text-white flex items-center justify-center disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Desktop In-Place Side Comments Panel (opens on click, never leaves page) */}
      {commentsOpen && (
        <div className="hidden md:flex flex-col w-[310px] h-[calc(100vh-130px)] max-h-[700px] rounded-[28px] tm-glass-card overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200/70 dark:border-white/10">
            <span className="text-xs font-bold text-gray-900 dark:text-slate-100">
              Comments ({(snap.comments || []).length})
            </span>
            <button onClick={() => setCommentsOpen(false)} className="p-1.5 rounded-full text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            {(snap.comments || []).length === 0 ? (
              <p className="text-center text-xs text-gray-400 py-10">No comments yet — be the first!</p>
            ) : (
              [...(snap.comments || [])].reverse().map((c, idx) => (
                <div key={c.id || idx} className="text-[13px] leading-snug">
                  <button
                    onClick={() => window.Lexum?.navigate(`/@${c.username}`)}
                    className="font-bold text-gray-900 dark:text-slate-100 hover:underline mr-1.5"
                  >
                    @{c.username}
                  </button>
                  <span className="text-gray-700 dark:text-slate-300">{String(c.text || '').replace(/<[^>]*>/g, '')}</span>
                </div>
              ))
            )}
          </div>
          <div className="p-3 border-t border-gray-200/70 dark:border-white/10 flex items-center gap-2">
            <input
              value={commentText}
              onChange={e => setCommentText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && submitComment()}
              placeholder="Say something…"
              className="flex-1 bg-gray-100/90 dark:bg-white/10 rounded-full px-3.5 py-2 text-xs text-gray-900 dark:text-slate-100 outline-none"
            />
            <button
              onClick={submitComment}
              disabled={sendingComment || !commentText.trim()}
              className="w-8 h-8 rounded-full bg-brand-600 text-white flex items-center justify-center disabled:opacity-40 active:scale-90 transition"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Up / Down navigation controls */}
      <div className="hidden sm:flex flex-col gap-2">
        <button
          onClick={onPrev}
          disabled={!hasPrev}
          className="w-10 h-10 rounded-full tm-glass border border-gray-200/70 dark:border-white/10 flex items-center justify-center text-gray-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/20 disabled:opacity-30 active:scale-90 transition tm-no-shadow"
          aria-label="Previous snap"
        >
          <ChevronUp className="w-5 h-5" />
        </button>
        <button
          onClick={onNext}
          disabled={!hasNext}
          className="w-10 h-10 rounded-full tm-glass border border-gray-200/70 dark:border-white/10 flex items-center justify-center text-gray-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/20 disabled:opacity-30 active:scale-90 transition tm-no-shadow"
          aria-label="Next snap"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      </div>

      <GiftCoinsModal
        open={showGift}
        onClose={() => setShowGift(false)}
        recipientUsername={snap.username}
        recipientAvatar={authorProfile?.profile_pic}
        recipientFullname={authorProfile?.fullname}
        postId={snap.id}
      />
    </div>
  );
}

export default function DesktopSnapsPlayer({ feedMode = 'foryou', refreshKey = 0, startSnapId = null }) {
  const [snaps, setSnaps] = useState([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const currentUser = localStorage.getItem('currentUser') || '';

  useEffect(() => {
    let cancelled = false;
    async function loadSnaps() {
      setLoading(true);
      try {
        const res = await apiFetch(`/snaps-feed?mode=${encodeURIComponent(feedMode)}&username=${encodeURIComponent(currentUser)}`);
        if (!res.ok) throw new Error('Failed to load snaps');
        const data = await res.json();
        const list = Array.isArray(data) ? data : (data.snaps || data.posts || []);
        if (!cancelled) {
          setSnaps(list);
          if (startSnapId) {
            const foundIdx = list.findIndex(s => String(s.id) === String(startSnapId));
            setIndex(foundIdx >= 0 ? foundIdx : 0);
          } else {
            setIndex(0);
          }
        }
      } catch {
        if (!cancelled) setSnaps([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadSnaps();
    return () => { cancelled = true; };
  }, [feedMode, refreshKey, currentUser, startSnapId]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'ArrowDown') setIndex(i => Math.min(snaps.length - 1, i + 1));
      if (e.key === 'ArrowUp') setIndex(i => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [snaps.length]);

  const handleLike = async (snapId) => {
    if (!currentUser) { window.showAuthPrompt?.('Log in to like snaps'); return; }
    const target = snaps.find(s => s.id === snapId);
    const wasLiked = target ? (target.likes || []).includes(currentUser) : false;
    try {
      const url = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
        ? 'http://localhost:5000/like-post'
        : 'https://asilfcismail.onrender.com/like-post';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: snapId, username: currentUser, action: wasLiked ? 'unlike' : 'like' }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.likes)) {
        setSnaps(prev => prev.map(s => (s.id === snapId ? { ...s, likes: data.likes } : s)));
      }
    } catch {}
  };

  const handleCommentAdded = (snapId, cmt) => {
    setSnaps(prev => prev.map(s => (s.id === snapId ? { ...s, comments: [...(s.comments || []), cmt] } : s)));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-6">
        <div className="w-[400px] aspect-[9/16] max-h-[calc(100vh-120px)] rounded-[28px] tm-glass-card animate-pulse" />
      </div>
    );
  }

  if (!snaps.length) {
    return (
      <div className="max-w-[420px] mx-auto my-12 p-8 rounded-3xl tm-glass-card text-center">
        <p className="text-base font-bold text-gray-900 dark:text-slate-100">No snaps yet</p>
        <p className="text-xs text-gray-500 dark:text-slate-400 mt-1">Be the first to share a vertical video snap.</p>
      </div>
    );
  }

  return (
    <SnapSlide
      snap={snaps[index]}
      currentUser={currentUser}
      onLike={handleLike}
      onCommentAdded={handleCommentAdded}
      onNext={() => setIndex(i => Math.min(snaps.length - 1, i + 1))}
      onPrev={() => setIndex(i => Math.max(0, i - 1))}
      hasNext={index < snaps.length - 1}
      hasPrev={index > 0}
    />
  );
}
