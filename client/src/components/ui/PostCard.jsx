import { DEFAULT_AVATAR } from '../../utils/defaultAvatar.js';
import { useState, useEffect, useRef, useCallback, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '../../config/api';
import { sharePostToLouda } from '../../bridge/connector.js';
import { openShare } from './ShareModal';
import { reportContent } from '../../utils/reportContent.js';
import { cn } from '../../utils/classNames';
import useProfileCache from '../../utils/useProfileCache';
import timeAgo from '../../utils/timeAgo';
import RichText from './RichText';

import { SnapPlayer } from '../../pages/snaps/SnapsContent';
import GiftCoinsModal from './GiftCoinsModal';
import StickerPicker from './StickerPicker';
import { VerifiedBadge } from './VerifiedBadge';
import { makeStickerText, withSticker } from '../../utils/stickerUtils';
import { replaceTokenAt } from '../../utils/autocomplete';
// NB: lucide-react also exports an `Image` icon - importing it here would
// shadow the DOM `Image` constructor and break `loadImage()` below
// ("Image is not a constructor" on Download image).
import { Heart, MessageCircle, Repeat2, Gift, SmilePlus, Bookmark, Link, Share2, ThumbsDown, EyeOff, Flag, Ban, Sticker, X, Trash2 } from 'lucide-react';

/* ─── constants ─── */
const DEFAULT_PIC = DEFAULT_AVATAR;
const U = { navigate: path => window.Lexum ? window.Lexum.navigate(path) : (window.location.hash = path) };
const isVideo = e => /\.(mp4|webm|ogg)$/i.test(String(e || ''));

// Saved-posts helpers (shared key with SavedPostsFeed + mobile app)
const SAVED_POSTS_KEY = 'textmob_saved_posts';
function readIsSaved(id) {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_POSTS_KEY) || '[]');
    return Array.isArray(saved) && saved.map(String).includes(String(id));
  } catch { return false; }
}
function toggleSavedPost(id) {
  try {
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(SAVED_POSTS_KEY) || '[]'); } catch {}
    if (!Array.isArray(saved)) saved = [];
    const idStr = String(id);
    const idx = saved.indexOf(idStr);
    if (idx >= 0) saved.splice(idx, 1);
    else saved.push(idStr);
    localStorage.setItem(SAVED_POSTS_KEY, JSON.stringify(saved));
    window.dispatchEvent(new CustomEvent('saved-posts-changed', { detail: { id: idStr, saved: idx < 0 } }));
    return idx < 0;
  } catch { return false; }
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = text.split('\n');
  for (const para of paragraphs) {
    const words = para.split(' ');
    let line = '';
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    }
    lines.push(line);
  }
  return lines;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function isVerifiedFlag(value) {
  return value === true || String(value).toLowerCase() === 'true';
}

function isVerifiedBadge(post, profile) {
  if (post && post.verified !== undefined && post.verified !== null) {
    return isVerifiedFlag(post.verified);
  }
  return isVerifiedFlag(profile && profile.verified);
}

/* ─── BoostedBadge ─── */
function BoostedBadge({ className = "w-3.5 h-3.5" }) {
 return (
 <svg viewBox="0 0 24 24" className={cn("text-orange-500 fill-current", className)}>
 <path d="M13 10V3L4 14h7v7l9-11h-7z" />
 </svg>
 );
}

// Qn – reaction emoji palette
const REACTIONS = [
 { r: '❤️', t: 'love' }, { r: '😂', t: 'funny' }, { r: '🔥', t: 'fire' },
 { r: '👍', t: 'like' }, { r: '😮', t: 'wow' }, { r: '😢', t: 'sad' },
 { r: '👏', t: 'clap' }, { r: '😡', t: 'angry' }, { r: '🥰', t: 'adore' },
 { r: '🙌', t: 'hype' }, { r: '💯', t: 'facts' }, { r: '🤔', t: 'hmm' },
 { r: '🤯', t: 'mind≈blown' }, { r: '😎', t: 'cool' }, { r: '🤩', t: 'amazed' },
 { r: '😴', t: 'boring' }, { r: '😇', t: 'wholesome' }, { r: '💔', t: 'hurt' },
 { r: '😅', t: 'awkward' }, { r: '🙏', t: 'respect' }
];

/* ─── Hn – three-dot icon ─── */
function DotsIcon() {
 return (
 <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
 <circle cx="4" cy="10" r="1.5" />
 <circle cx="10" cy="10" r="1.5" />
 <circle cx="16" cy="10" r="1.5" />
 </svg>
 );
}

/* ─── Un – post options menu ─── */
function PostMenu({ post, authorProfile, open, setOpen, navigate, onNegativeSignal, onGift, onDownloadImage }) {
  useEffect(() => {
    if (!open) return;
    const style = document.createElement('style');
    style.textContent = [
      '@keyframes tmPostMenuBackdropIn { from { opacity: 0; } to { opacity: 1; } }',
      '@keyframes tmPostMenuSheetUp { from { transform: translateY(100%); } to { transform: translateY(0); } }',
      '@keyframes tmPostMenuModalIn { from { transform: translateY(12px) scale(.97); opacity: 0; } to { transform: translateY(0) scale(1); opacity: 1; } }',
    ].join('\n');
    document.head.appendChild(style);
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.head.removeChild(style);
      window.removeEventListener('keydown', onKey);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
 const isOwnPost = post.username === localStorage.currentUser;
 const menuUser = String(localStorage.currentUser || '').toLowerCase();
 const canDeletePost = !!menuUser && (
   menuUser === String(post.username || '').toLowerCase() ||
   ['ibg', 'textmobofficial', 'ismailg'].includes(menuUser)
 );
 const [isSaved, setIsSaved] = useState(() => readIsSaved(post.id));

 // Stay in sync with the action-bar bookmark button (shared event)
 useEffect(() => {
   const sync = () => setIsSaved(readIsSaved(post.id));
   window.addEventListener('saved-posts-changed', sync);
   return () => window.removeEventListener('saved-posts-changed', sync);
 }, [post.id]);

 const toggleSave = () => {
   setIsSaved(toggleSavedPost(post.id));
 };

  const canDownload = !post.type || post.type === 'post' || post.type === 'poll';
  const menuItems = [
  { label: isSaved ? 'Unsave post' : 'Save post', icon: 'M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z', onClick: toggleSave },
  ...(canDownload ? [{ label: 'Download image', icon: 'download', onClick: 'download' }] : []),
  ...(isOwnPost ? [] : [{ label: 'Gift Mobcoins', icon: 'gift', onClick: 'gift' }]),
  { label: 'Share', icon: 'M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z', onClick: () => {
    const url = `https://textmob.web.app/post/${post.id}`;
    const text = post.text ? String(post.text).slice(0, 120) : 'Check this out on Textmob';
    openShare({ type: 'link', title: post.title || `@${post.username} on Textmob`, text, url });
  } },
  { label: 'Share to Messages', icon: 'louda', onClick: () => sharePostToLouda(post) },
  { label: 'Copy link', icon: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1' },
 { type: 'divider' },
 { label: 'Not interested', icon: 'M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636', signal: 'not_interested' },
 { label: 'Hide', icon: 'M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21', signal: 'hide' },
 ...(isOwnPost ? [] : [
 { type: 'divider' },
 { label: 'Block', icon: 'M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636', block: true },
 ]),
 { type: 'divider' },
 { label: 'Report', icon: 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z', danger: true, onClick: 'report' },
 ...(canDeletePost ? [
 { type: 'divider' },
 { label: 'Delete post', icon: 'trash', danger: true, onClick: 'delete' },
 ] : []),
 ];

  const handleItem = (item) => {
    if (item.onClick === 'gift') { onGift?.(); setOpen(false); return; }
    if (item.onClick === 'download') { onDownloadImage?.(); setOpen(false); return; }
    if (item.onClick === 'report') {
      setOpen(false);
      const reporter = localStorage.currentUser;
      if (!reporter) { window.showAuthPrompt?.('Log in to report a post'); return; }
      if (!confirm(`Report this post by @${post.username}?`)) return;
      const details = window.prompt('What is wrong with this post? (optional)') || '';
      reportContent({ reporter, target: String(post.id), type: 'post', reason: 'user_report', details: `Post by @${post.username}. ${details}` })
        .then(() => alert('Report sent. Thanks for helping keep Textmob safe.'))
        .catch(err => alert(err.message || 'Could not send report'));
      return;
    }
    if (item.onClick === 'delete') {
      if (!confirm('Delete this post permanently?')) { setOpen(false); return; }
      setOpen(false);
      apiFetch(`/delete-post?postId=${encodeURIComponent(post.id)}`, { method: 'DELETE' })
        .then(async res => {
          if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            throw new Error(d.error || 'Failed to delete post');
          }
          window.dispatchEvent(new CustomEvent('post-deleted', { detail: { id: post.id } }));
        })
        .catch(err => alert(err.message || 'Failed to delete post'));
      return;
    }
    if (item.onClick) { item.onClick(); }
    else if (item.label === 'Copy link') {
      navigator.clipboard.writeText(`https://textmob.web.app/post/${post.id}`);
    } else if (item.signal && onNegativeSignal) {
      onNegativeSignal(post.id, item.signal, post.type || 'post');
    } else if (item.block && localStorage.currentUser) {
      if (post.username === localStorage.currentUser) return;
      if (!confirm(`Block @${post.username}? You won't see their posts anymore.`)) return;
      try { let key = 'textmobBlockedUsers'; let arr = JSON.parse(localStorage.getItem(key) || '[]'); if (!arr.includes(post.username)) arr.push(post.username); localStorage.setItem(key, JSON.stringify(arr)); } catch {}
      window.dispatchEvent(new CustomEvent('user-blocked', { detail: { username: post.username } }));
    }
    setOpen(false);
  };

  const renderItem = (item, sheet, index) => {
    if (item.type === 'divider') {
      return <div key={`divider-${index}`} className="border-t border-gray-100 my-1.5 mx-4" />;
    }
    const iconClass = sheet ? 'w-5 h-5' : 'w-[18px] h-[18px]';
    return (
      <button
        onClick={() => handleItem(item)}
        className={cn(
          'flex items-center gap-3.5 w-full text-left transition active:bg-gray-50',
          sheet ? 'px-5 py-3.5 text-[15px]' : 'px-5 py-3 text-sm hover:bg-gray-50',
          item.danger ? 'text-red-500' : item.signal ? 'text-gray-500' : 'text-gray-700'
        )}
        key={item.label || `item-${index}`}
      >
        <div className={cn('flex-shrink-0 flex items-center justify-center', sheet ? 'w-5 h-5' : 'w-[18px] h-[18px]')}>
          {item.label === 'Save post' && <Bookmark className={cn(iconClass, isSaved ? 'fill-current' : 'stroke-current')} strokeWidth={isSaved ? 0 : 2} />}
          {item.label === 'Unsave post' && <Bookmark className={cn(iconClass, 'fill-current')} strokeWidth={0} />}
          {item.label === 'Copy link' && <Link className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.label === 'Share' && <Share2 className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.label === 'Share to Messages' && <MessageCircle className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.label === 'Not interested' && <ThumbsDown className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.label === 'Hide' && <EyeOff className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.label === 'Report' && <Flag className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.label === 'Block' && <Ban className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.icon === 'gift' && <Gift className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
          {item.icon === 'download' && <svg viewBox="0 0 24 24" className={cn(iconClass, 'fill-none stroke-current')} strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>}
          {item.icon === 'trash' && <Trash2 className={cn(iconClass, 'stroke-current')} strokeWidth={2} />}
        </div>
        <span className="font-semibold">{item.label}</span>
      </button>
    );
  };

  const header = (
    <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-gray-100">
      <div className="flex items-center gap-2.5 min-w-0">
        <img src={authorProfile?.profile_pic || post.profile_pic || DEFAULT_PIC} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-900 truncate">@{post.username}</p>
          <p className="text-[11px] text-gray-500 truncate">Post options</p>
        </div>
      </div>
      <button onClick={() => setOpen(false)} className="p-1.5 rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition shrink-0" aria-label="Close menu">
        <X className="w-4 h-4" />
      </button>
    </div>
  );

  return (
    <div className="relative flex-shrink-0">
      <FollowButtonInline targetUsername={post.username} currentUsername={localStorage.currentUser} onUpdate={() => { }} />
      <button onClick={() => setOpen(!open)} className="tm-ripple p-2 -mr-2 rounded-full hover:bg-gray-100 transition text-gray-400 " aria-label="Post options">
        <DotsIcon />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-label="Post options">
          <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" style={{ animation: 'tmPostMenuBackdropIn .18s ease-out' }} onClick={() => setOpen(false)} />

          {/* Mobile: bottom sheet */}
          <div
            className="md:hidden absolute inset-x-0 bottom-0 bg-white rounded-t-3xl overflow-hidden shadow-2xl"
            style={{ animation: 'tmPostMenuSheetUp .28s cubic-bezier(.22,.68,0,1)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-gray-300 mx-auto mt-3" />
            {header}
            <div className="py-2 pb-safe">{menuItems.map((item, index) => renderItem(item, true, index))}</div>
          </div>

          {/* Desktop: centered modal */}
          <div className="hidden md:flex absolute inset-0 items-center justify-center p-4" onClick={() => setOpen(false)}>
            <div
              className="w-[380px] max-w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
              style={{ animation: 'tmPostMenuModalIn .2s cubic-bezier(.22,.68,0,1)' }}
              onClick={(e) => e.stopPropagation()}
            >
              {header}
              <div className="py-1.5">{menuItems.map((item, index) => renderItem(item, false, index))}</div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

/* ─── FollowButton inline (mini version for PostCard) ─── */
function FollowButtonInline({ targetUsername, currentUsername, onUpdate }) {
 const [status, setStatus] = useState('none');
 const [loading, setLoading] = useState(false);
 const [profileType, setProfileType] = useState('individual');

 useEffect(() => {
 if (!targetUsername || !currentUsername || targetUsername === currentUsername) return;
 apiFetch(`/follow-status?from=${encodeURIComponent(currentUsername)}&to=${encodeURIComponent(targetUsername)}`)
 .then(r => r.ok ? r.json() : null)
 .then(data => {
 if (!data) return;
 setStatus(data.status || 'none');
 setProfileType(data.profileType || 'individual');
 })
 .catch(() => { });
 }, [targetUsername, currentUsername]);

 if (!targetUsername || !currentUsername || targetUsername === currentUsername) return null;
 if (status === 'following' || status === 'friended') return null;

 async function toggle() {
 if (loading) return;
 setLoading(true);
 try {
 const isOrg = profileType !== 'individual';
 const endpoint = isOrg ? '/follow' : '/friend';
 const isConnected = status === 'following' || status === 'friended';
 const action = isOrg ? (isConnected ? 'unfollow' : 'follow') : (isConnected ? 'unfriend' : 'friend');
 const body = { username: targetUsername, currentUsername, action };
 const res = await apiFetch(endpoint, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify(body)
 });
 if (res.ok) {
 const data = await res.json();
 setStatus(data.status || (isOrg ? 'following' : 'friended'));
 onUpdate?.();
 }
 } catch (err) {
 console.error('FollowButton:', err);
 } finally {
 setLoading(false);
 }
 }

 const label = status === 'friended' ? 'Friends' : status === 'following' ? 'Following' : profileType !== 'individual' ? 'Follow' : 'Add Friend';

 return (
 <button
 onClick={toggle}
 disabled={loading}
 className="text-xs font-bold text-brand-600 hover:underline disabled:opacity-50 mr-1"
 >
 {loading ? '...' : label}
 </button>
 );
}

/* ─── Wn – post header (Twitter layout) ─── */
function PostHeader({ post, authorProfile, groupProfiles, menuOpen, setMenuOpen, navigate, onNegativeSignal, onGift, onDownloadImage, showAvatar = true, sticky = false }) {
 let groupId = post.type?.startsWith('group-post-') ? post.type.replace('group-post-', '') : null;
 let groupInfo = groupId ? groupProfiles[groupId] : null;
 const phGuest = !localStorage.currentUser;
 const phNavigate = (path, msg) => { if (phGuest) { window.showAuthPrompt?.(msg || 'Create an account'); return; } navigate(path); };

 const row = (
 <div className="flex items-start justify-between gap-2">
 <div className={cn("flex items-center gap-2.5 min-w-0 flex-1", !showAvatar && "min-w-0")}>
 {showAvatar && (
 <div className="relative flex-shrink-0">
 <a href={`/@${post.username}`} data-lexum onClick={e => { e.preventDefault(); phNavigate(`/@${post.username}`, 'Create an account to view profiles'); }}>
 <img src={authorProfile.profile_pic || `${DEFAULT_PIC}`} alt={authorProfile.fullname || post.username} className="w-10 h-10 rounded-full object-cover" loading="lazy" />
 </a>
 {groupInfo && (
 <a href={`/group/${groupId}`} data-lexum onClick={e => { e.preventDefault(); phNavigate(`/group/${groupId}`, 'Create an account to view groups'); }} className="absolute -bottom-1 -right-1 block">
 <img src={groupInfo.profile_pic} alt={groupInfo.name} className="w-5 h-5 rounded-full object-cover border-2 border-white " loading="lazy" />
 </a>
 )}
 </div>
 )}
 <div className="min-w-0 flex-1">
 <div className="flex flex-wrap items-center gap-x-1 text-[14px] leading-4">
 <a href={`/@${post.username}`} data-lexum onClick={e => { e.preventDefault(); phNavigate(`/@${post.username}`, 'Create an account to view profiles'); }} className="font-bold text-gray-900 dark:text-slate-100 hover:underline truncate max-w-[14rem]">
 {authorProfile.fullname || post.username}
 </a>
 { isVerifiedBadge(post, authorProfile) && <VerifiedBadge className="w-3.5 h-3.5" /> }
 {(post.boost_score || 0) > 0 && (
 <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-orange-500 bg-orange-50 px-1.5 py-0.5 rounded-full">
 <BoostedBadge className="w-3 h-3" />
 <span>Boosted</span>
 </span>
 )}
 {groupInfo && (
 <Fragment>
 <span className="text-[13px] text-gray-500">in</span>
 <a href={`/group/${groupId}`} data-lexum onClick={e => { e.preventDefault(); phNavigate(`/group/${groupId}`, 'Create an account to view groups'); }} className="text-[13px] font-semibold text-brand-600 hover:underline truncate">
 {groupInfo.name}
 </a>
 </Fragment>
 )}
 {post.activities && (
 <span className="text-[13px] text-gray-500 dark:text-slate-400">· feeling {post.activities}</span>
 )}
 </div>
 <div className="flex items-center gap-1 text-[12.5px] leading-4 text-gray-500 dark:text-slate-400 truncate mt-0.5">
 <span className="truncate">@{post.username}</span>
 <span>·</span>
 <span className="whitespace-nowrap hover:underline">{timeAgo(post.created_at)}</span>
 </div>
 </div>
 </div>
 <PostMenu post={post} authorProfile={authorProfile} open={menuOpen} setOpen={setMenuOpen} navigate={navigate} onNegativeSignal={onNegativeSignal} onGift={onGift} onDownloadImage={onDownloadImage} />
 </div>
 );

 if (!sticky) return row;
 return (
 <div className="sticky top-14 md:top-12 z-20 -mx-4 -mt-3 px-4 py-2.5 bg-white/95 border-b border-gray-100 ">
 {row}
 </div>
 );
}

/* ─── QuotedPost ─── */
function QuotedPost({ postId, navigate }) {
 const [post, setPost] = useState(null);
 const authorProfile = useProfileCache(post?.username);
 const qpGuest = !localStorage.currentUser;

 useEffect(() => {
 if (postId) {
 apiFetch(`/get-post?postId=${postId}`).then(r => r.ok ? r.json() : null).then(setPost);
 }
 }, [postId]);

 if (!post) return null;

 return (
 <div
 onClick={(e) => { e.stopPropagation(); if (qpGuest) { window.showAuthPrompt?.('Create an account to view posts'); return; } navigate(`/post/${post.id}`); }}
 className="mt-3 p-3 rounded-lg border border-gray-100 bg-gray-50/50 cursor-pointer hover:bg-gray-100/50 transition-colors"
 >
 <div className="flex items-center gap-2 mb-2">
 <img src={authorProfile.profile_pic || DEFAULT_PIC} className="w-5 h-5 rounded-full object-cover" alt="" />
 <span className="text-xs font-bold text-gray-900 truncate max-w-[120px]">{authorProfile.fullname || post.username}</span>
 {isVerifiedBadge(post, authorProfile) && <VerifiedBadge className="w-3 h-3" />}
 <span className="text-[10px] text-gray-400">· {timeAgo(post.created_at)}</span>
 </div>
 <RichText html={post.text} contentFormat={post.content_format} postId={post.id} className="text-xs text-gray-700 line-clamp-3 mb-2" />
 {post.media?.length > 0 && (
 <div className="rounded-lg overflow-hidden border border-gray-100 ">
 <img src={post.media[0]} className="w-full h-32 object-cover" alt="" />
 </div>
 )}
 </div>
 );
}

/* ─── PostText – truncated text with "See more" ─── */
function PostText({ text, contentFormat, postId }) {
 var [expanded, setExpanded] = useState(false);
 var LIMIT = 800;
 
 var isLong = text && text.length > LIMIT;
 var display = !expanded && isLong ? text.slice(0, LIMIT) + '…' : text;
  return (
  <div className="mt-1 mb-1.5">
  <div className="text-[14.5px] leading-[19px] text-gray-900 dark:text-slate-100 whitespace-pre-wrap break-words">
  <RichText html={display} contentFormat={contentFormat} postId={postId} />
  </div>
  {isLong && (
  <button onClick={function (e) { e.stopPropagation(); setExpanded(!expanded); }} className="mt-0.5 text-[13.5px] font-medium text-brand-600 hover:underline">
  {expanded ? 'Show less' : 'Show more'}
  </button>
  )}
  </div>
  );
}

/* ─── Gn – reactions bar ─── */
function ReactionsBar({ postId, reactionCountsCache, reactionsOpenFor, setReactionsOpenFor, handleReact }) {
 let data = reactionCountsCache[String(postId)] || { counts: {}, userReaction: null };
 let counts = data.counts || {};
 let userReaction = data.userReaction;
 let isOpen = reactionsOpenFor === postId;
 let topEmoji = Object.entries(counts).map(([emoji, n]) => ({ emoji, n })).sort((a, b) => b.n - a.n).slice(0, 3);
 let totalReactions = Object.values(counts).reduce((a, b) => a + b, 0);

 return (
 <Fragment>
 {topEmoji.length > 0 && (
 <div className="flex items-center gap-1.5 pt-1 select-none text-gray-500 ">
 <span className="flex -space-x-1">
 {topEmoji.map(({ emoji }) => (
 <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-100 text-xs leading-none border-2 border-white " key={emoji}>{emoji}</span>
 ))}
 </span>
 <span className={cn('text-xs font-semibold', userReaction ? 'text-brand-600 ' : 'text-gray-500 ')}>{totalReactions}</span>
 </div>
 )}

 {/* Reaction picker modal */}
 {isOpen && (
 <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center" onClick={() => setReactionsOpenFor(null)}>
 <div
 className="absolute inset-0 bg-black/40"
 style={{
 }}
 />
 <div
 className="relative bg-white/95 border border-gray-200/50 rounded-t-lg md:rounded-lg w-full max-w-sm mx-auto p-4 pb-safe shadow-2xl"
 onClick={e => e.stopPropagation()}
 onTouchMove={e => e.stopPropagation()}
 >
 <div className="w-10 h-1 rounded-full bg-gray-200 mx-auto mb-4 md:hidden" />
 <p className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-3">React to this post</p>
 <div className="grid grid-cols-5 gap-2">
 {REACTIONS.map(item => {
 let isSelected = userReaction === item.r;
 let count = counts[item.r] || 0;
 return (
 <button
 onClick={() => { handleReact(postId, item.r, item.t); setReactionsOpenFor(null); }}
 className={cn(
 'flex flex-col items-center gap-1 p-2 rounded-lg transition-colors',
 isSelected ? 'bg-brand-600 text-white' : 'bg-gray-50 hover:bg-gray-100 '
 )}
 key={item.r}
 >
 <span className="text-xl leading-none">{item.r}</span>
 <span className={cn('text-[10px] font-semibold leading-none min-h-[12px]', isSelected ? 'text-white' : 'text-gray-400 ')}>
 {count > 0 ? count : ''}
 </span>
 </button>
 );
 })}
 </div>
 <div className="h-4 md:hidden" />
 </div>
 </div>
 )}
 </Fragment>
 );
}

/* ─── SuggestionDropdown (_n) – mention/hashtag autocomplete ─── */
function SuggestionDropdown({ items, onSelect, activeIndex }) {
 if (!items || items.length === 0) return null;
 return (
 <div className="absolute left-0 right-0 bottom-full mb-1 bg-white border border-gray-200 rounded-lg shadow-lg z-50 max-h-48 overflow-y-auto">
 {items.map((item, i) => (
 <button
 key={item.username || item.query || i}
 onClick={() => onSelect(item)}
 className={cn(
 'flex items-center gap-2 w-full text-left px-3 py-2 text-sm transition-colors',
 i === activeIndex ? 'bg-brand-50 ' : 'hover:bg-gray-50 '
 )}
 >
 {item.type === 'user' && item.profile_pic && (
 <img src={item.profile_pic} className="w-6 h-6 rounded-full object-cover" alt="" />
 )}
 <span className="font-semibold text-gray-900 ">
 {item.type === 'user' ? `@${item.username}` : item.query}
 </span>
 {item.fullname && <span className="text-xs text-gray-400 truncate">{item.fullname}</span>}
 </button>
 ))}
 </div>
 );
}

/* ─── vn – useMentions hook ─── */
function useMentions(value, inputRef) {
 const [suggestions, setSuggestions] = useState([]);
 const [activeIndex, setActiveIndex] = useState(0);
 const [queryInfo, setQueryInfo] = useState(null);

 useEffect(() => {
 if (!inputRef?.current) return;
 const el = inputRef.current;
 const pos = el.selectionStart || 0;
 const before = value.slice(0, pos);
 const mentionMatch = before.match(/@([\w.]*)$/);
 const hashMatch = before.match(/#([\w-]*)$/);

 if (mentionMatch && mentionMatch[1].length >= 1) {
 const q = mentionMatch[1].toLowerCase();
 const start = pos - mentionMatch[0].length;
 const end = pos;
 setQueryInfo({ start, end, type: 'user' });
 apiFetch(`/search-users?q=${encodeURIComponent(q)}&limit=6`)
 .then(r => r.ok ? r.json() : [])
 .then(data => {
 setSuggestions((Array.isArray(data) ? data : []).map(u => ({ type: 'user', ...u })));
 setActiveIndex(0);
 })
 .catch(() => setSuggestions([]));
 } else if (hashMatch && hashMatch[1].length >= 1) {
 const q = hashMatch[1].toLowerCase();
 const start = pos - hashMatch[0].length;
 const end = pos;
 setQueryInfo({ start, end, type: 'hashtag' });
 setSuggestions([{ type: 'hashtag', query: `#${q}` }]);
 setActiveIndex(0);
 } else {
 setSuggestions([]);
 setQueryInfo(null);
 }
 }, [value]);

 return { suggestions, setSuggestions, activeIndex, setActiveIndex, queryInfo, setQueryInfo };
}

/* ─── Kn – action buttons (like, comment, view) ─── */
function ActionButtons({ post, currentUser, handleLike, handleComment, showCommentInput, showViewButton, navigate, reactionsOpenFor, setReactionsOpenFor, authorProfile }) {
  const [showInput, setShowInput] = useState(false);
  const [text, setText] = useState('');
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [stickerUrl, setStickerUrl] = useState(null);
  const [isSaved, setIsSaved] = useState(() => readIsSaved(post.id));
  // Stay in sync with the ⋯ menu's Save/Unsave item (shared event)
  useEffect(() => {
    const sync = () => setIsSaved(readIsSaved(post.id));
    window.addEventListener('saved-posts-changed', sync);
    return () => window.removeEventListener('saved-posts-changed', sync);
  }, [post.id]);
  const liked = (post.likes || []).includes(currentUser);
  const inputRef = useRef(null);
  const { suggestions, setSuggestions, activeIndex, setActiveIndex, queryInfo, setQueryInfo } = useMentions(text, inputRef);
  const abGuest = !localStorage.currentUser;
  const abNavigate = (path, msg) => { if (abGuest) { window.showAuthPrompt?.(msg || 'Create an account'); return; } navigate(path); };
  const onSaveClick = () => { if (!currentUser) { window.showAuthPrompt?.('Log in to save posts'); return; } setIsSaved(toggleSavedPost(post.id)); };

 function selectSuggestion(item) {
 let replacement = item.type === 'user' ? `@${item.username}` : item.query;
 setText(replaceTokenAt(text, queryInfo.start, replacement));
 setSuggestions([]);
 setQueryInfo(null);
 setTimeout(() => inputRef.current?.focus(), 10);
 }

 function onKeyDown(e) {
 if (suggestions.length > 0) {
 if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => (i + 1) % suggestions.length); }
 else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => (i - 1 + suggestions.length) % suggestions.length); }
 else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); selectSuggestion(suggestions[activeIndex]); }
 else if (e.key === 'Escape') { setSuggestions([]); setQueryInfo(null); }
 } else if (e.key === 'Enter') {
 submitComment();
 }
 }

  function submitComment() {
  const payload = withSticker(text, stickerUrl);
  if (payload) {
  handleComment(post.id, payload);
  setText('');
  setStickerUrl(null);
  setShowInput(false);
  setSuggestions([]);
  }
  }

 return (
 <div className="mt-1">
 <div className="flex items-center -ml-1.5">
 {/* Like */}
 <button
 onClick={() => { if (!currentUser) { window.showAuthPrompt?.('Log in to like posts'); return; } handleLike(post.id); }}
 className={cn(
 'tm-ripple flex items-center gap-1.5 px-2 py-1.5 rounded-full text-[13px] font-medium transition-colors',
 liked ? 'text-red-500' : 'text-gray-500 hover:text-red-500 hover:bg-red-50 '
 )}
 >
 <Heart className={cn('w-[18px] h-[18px]', liked ? 'fill-red-500 stroke-red-500' : 'stroke-current')} strokeWidth={2} />
 <span>{post.likes.length}</span>
 </button>

 {/* Comment */}
 <button
 onClick={() => { if (!currentUser) { window.showAuthPrompt?.('Log in to comment'); return; } showCommentInput ? setShowInput(s => !s) : navigate(`/post/${post.id}`); }}
 className="tm-ripple flex items-center gap-1.5 px-2 py-1.5 rounded-full text-[13px] font-medium text-gray-500 hover:text-brand-500 hover:bg-brand-50  transition-colors"
 >
 <MessageCircle className="w-[18px] h-[18px] stroke-current" strokeWidth={2} />
 <span>{(post.comments || []).length}</span>
 </button>

 {/* Quote */}
 <button
 onClick={() => { if (!currentUser) { window.showAuthPrompt?.('Log in to quote posts'); return; } window.dispatchEvent(new CustomEvent('open-quick-compose', { detail: { quoteId: post.id } })); }}
 className="tm-ripple flex items-center gap-1.5 px-2 py-1.5 rounded-full text-[13px] font-medium text-gray-500 hover:text-green-600 hover:bg-green-50 dark:text-slate-400 dark:hover:bg-green-950/40 transition-colors"
 >
 <Repeat2 className="w-[18px] h-[18px] stroke-current" strokeWidth={2} />
 </button>

 {/* Reaction */}
 <button
 onClick={(e) => { e.stopPropagation(); if (!currentUser) { window.showAuthPrompt?.('Log in to react'); return; } setReactionsOpenFor(reactionsOpenFor === post.id ? null : post.id); }}
 className="tm-ripple p-2 rounded-full text-gray-500 hover:text-yellow-500 hover:bg-yellow-50  transition-colors"
 aria-label="React"
 >
 <SmilePlus className="w-[18px] h-[18px] stroke-current" strokeWidth={2} />
 </button>

 {/* Save / bookmark */}
 <button
 onClick={(e) => { e.stopPropagation(); onSaveClick(); }}
 className={cn('tm-ripple p-2 rounded-full transition-colors', isSaved ? 'text-brand-600 hover:text-brand-700' : 'text-gray-500 hover:text-brand-500 hover:bg-brand-50')}
 aria-label={isSaved ? 'Unsave post' : 'Save post'}
 >
 <Bookmark className={cn('w-[18px] h-[18px]', isSaved ? 'fill-brand-600 stroke-brand-600' : 'stroke-current')} strokeWidth={2} />
 </button>

 {/* Viewers are private to the post owner and live in Accounts Center. */}
 </div>

 {/* Comment input */}
 {showCommentInput && showInput && !currentUser && (
 <div className="mt-2 px-3 py-2.5 rounded-lg bg-gray-50 text-center text-xs text-gray-500 cursor-pointer" onClick={() => { setShowInput(false); window.showAuthPrompt?.('Log in to comment'); }}>
 <span className="font-semibold text-brand-600 ">Log in</span> to leave a comment
 </div>
 )}
  {showCommentInput && showInput && currentUser && (
  <div className="mt-2">
  {stickerUrl && (
  <div className="flex items-center gap-2 mb-1.5 pl-10">
  <img src={stickerUrl} alt="" className="w-12 h-12 rounded-lg bg-gray-100 object-contain p-0.5" />
  <button onClick={() => setStickerUrl(null)} className="text-gray-400 hover:text-gray-600" title="Remove sticker">
  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" strokeLinecap="round" /></svg>
  </button>
  </div>
  )}
  <div className="flex items-center gap-2">
  <img src={localStorage.cached_profile_pic || `${DEFAULT_PIC}`} className="w-8 h-8 rounded-full object-cover flex-shrink-0" alt="" />
  <div className="flex-1 flex items-center bg-gray-100 rounded-full px-4 py-1.5 gap-2 focus-within:ring-2 focus-within:ring-brand-100 transition-all relative">
  <input
  ref={inputRef}
  autoFocus
  type="text"
  value={text}
  onChange={e => setText(e.target.value)}
  onKeyDown={onKeyDown}
  placeholder="Write a comment…"
  className="flex-1 bg-transparent text-sm outline-none placeholder-gray-400 text-gray-800 "
  />
  <SuggestionDropdown items={suggestions} onSelect={selectSuggestion} activeIndex={activeIndex} />
  <button onClick={() => setShowStickerPicker(!showStickerPicker)} className="text-gray-400 hover:text-gray-600 flex-shrink-0 transition-colors" title="Add sticker">
  <Sticker className="w-4 h-4" strokeWidth={2} />
  </button>
  {(text.trim() || stickerUrl) && (
  <button onClick={submitComment} className="text-brand-600 font-bold text-xs flex-shrink-0">Post</button>
  )}
  </div>
  {showStickerPicker && (
  <StickerPicker
  onSelect={(url) => { setStickerUrl(url); setShowStickerPicker(false); inputRef.current?.focus(); }}
  onClose={() => setShowStickerPicker(false)}
  />
  )}
  </div>
  </div>
  )}
 </div>
 );
}

/* ─── _Component21 – poll ─── */
function PollContent({ post, handlePollVote }) {
 const currentUser = localStorage.currentUser;
 const totalVotes = post.options.reduce((acc, opt) => acc + opt.votes.length, 0);
 const authGuard = () => { if (!currentUser) { window.showAuthPrompt?.('Log in to vote in polls'); return true; } return false; };

 return (
 <div className="space-y-2 mb-3">
 {post.options.map(opt => {
 let voted = opt.votes.includes(currentUser);
 let pct = totalVotes > 0 ? Math.round(opt.votes.length / totalVotes * 100) : 0;
 return (
 <button
 onClick={() => { if (authGuard()) return; handlePollVote(post.id, opt.id); }}
 className="relative w-full text-left px-4 py-2.5 rounded-full border border-gray-200 overflow-hidden transition-colors"
 key={opt.id}
 >
 <div className={cn('absolute inset-0 rounded-full', voted ? 'bg-brand-100 ' : 'bg-gray-100 ')} style={{ width: `${pct}%` }} />
 <div className="relative flex items-center justify-between">
 <span className={cn('text-sm font-medium', voted ? 'text-brand-700 ' : 'text-gray-700 ')}>{opt.text}</span>
 <span className="text-xs text-gray-400 ml-2">{pct}%</span>
 </div>
 </button>
 );
 })}
 <p className="text-xs text-gray-400 ">{totalVotes} vote{totalVotes === 1 ? '' : 's'} · tap to switch</p>
 </div>
 );
}

/* ─── _Component27 – video play overlay icon ─── */
function PlayOverlay() {
 return (
 <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
 <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/40 shadow-lg backdrop-blur-md">
 <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5 fill-white"><path d="M8 5.14v13.72a1 1 0 001.5.86l11-6.86a1 1 0 000-1.72l-11-6.86A1 1 0 008 5.14z" /></svg>
 </div>
 </div>
 );
}

/* ─── _Component25 – custom video player ─── */
function VideoPlayer({ src }) {
 const videoRef = useRef(null);
 const containerRef = useRef(null);
 const hideTimer = useRef(null);
 const seeking = useRef(false);
 const [playing, setPlaying] = useState(false);
 const [muted, setMuted] = useState(false);
 const [volume, setVolume] = useState(1);
 const [currentTime, setCurrentTime] = useState(0);
 const [duration, setDuration] = useState(0);
 const [buffered, setBuffered] = useState(0);
 const [buffering, setBuffering] = useState(true);
 const [showControls, setShowControls] = useState(true);
 const [fullscreen, setFullscreen] = useState(false);
 const [pip, setPip] = useState(false);
 const [rateOpen, setRateOpen] = useState(false);
 const [playbackRate, setPlaybackRate] = useState(1);

 useEffect(() => {
 const v = videoRef.current;
 if (!v) return;
 const onMeta = () => setDuration(v.duration || 0);
 const onTime = () => { if (!seeking.current) setCurrentTime(v.currentTime); };
 const onPlay = () => { setPlaying(true); setBuffering(false); };
 const onPause = () => setPlaying(false);
 const onWait = () => { if (!seeking.current) setBuffering(true); };
 const onCan = () => setBuffering(false);
 const onProgress = () => {
 try {
 if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
 } catch { }
 };
 const onFS = () => setFullscreen(!!document.fullscreenElement);
 const onPiP = () => setPip(!!document.pictureInPictureElement);

 v.addEventListener('loadedmetadata', onMeta);
 v.addEventListener('timeupdate', onTime);
 v.addEventListener('progress', onProgress);
 v.addEventListener('play', onPlay);
 v.addEventListener('pause', onPause);
 v.addEventListener('waiting', onWait);
 v.addEventListener('canplay', onCan);
 v.addEventListener('canplaythrough', onCan);
 v.addEventListener('loadeddata', onCan);
 document.addEventListener('fullscreenchange', onFS);
 document.addEventListener('pictureinpicturechange', onPiP);
 return () => {
 v.removeEventListener('loadedmetadata', onMeta);
 v.removeEventListener('timeupdate', onTime);
 v.removeEventListener('progress', onProgress);
 v.removeEventListener('play', onPlay);
 v.removeEventListener('pause', onPause);
 v.removeEventListener('waiting', onWait);
 v.removeEventListener('canplay', onCan);
 v.removeEventListener('canplaythrough', onCan);
 v.removeEventListener('loadeddata', onCan);
 document.removeEventListener('fullscreenchange', onFS);
 document.removeEventListener('pictureinpicturechange', onPiP);
 try { v.pause(); } catch { }
 v.src = "";
 try { v.load(); } catch { }
 };
 }, []);

 const showUI = () => {
 setShowControls(true);
 clearTimeout(hideTimer.current);
 hideTimer.current = setTimeout(() => { setShowControls(false); setRateOpen(false); }, 2600);
 };

 useEffect(() => () => clearTimeout(hideTimer.current), []);
 useEffect(() => { if (!playing) setShowControls(true); }, [playing]);

 const togglePlay = (e) => {
 e?.stopPropagation();
 const v = videoRef.current;
 if (!v) return;
 v.paused ? v.play().catch(() => { }) : v.pause();
 showUI();
 };

 const toggleMute = (e) => {
 e?.stopPropagation();
 const v = videoRef.current;
 v.muted = !v.muted;
 setMuted(v.muted);
 setVolume(v.muted ? 0 : v.volume);
 };

 const toggleFullscreen = (e) => {
 e?.stopPropagation();
 if (!containerRef.current) return;
 document.fullscreenElement ? document.exitFullscreen() : containerRef.current.requestFullscreen().catch(() => { });
 };

 const togglePiP = async (e) => {
 e?.stopPropagation();
 const v = videoRef.current;
 if (!v || !document.pictureInPictureEnabled) return;
 try {
 if (document.pictureInPictureElement) await document.exitPictureInPicture();
 else await v.requestPictureInPicture();
 } catch { }
 };

 const changeRate = (rate) => {
 const v = videoRef.current;
 if (v) v.playbackRate = rate;
 setPlaybackRate(rate);
 setRateOpen(false);
 };

 const seekBy = (seconds) => {
 const v = videoRef.current;
 if (!v) return;
 v.currentTime = Math.max(0, Math.min(duration || v.duration || 0, v.currentTime + seconds));
 showUI();
 };

 const onKeyDown = (e) => {
 if (e.target && ['INPUT', 'BUTTON', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
 if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
 else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(5); }
 else if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-5); }
 else if (e.key === 'm' || e.key === 'M') toggleMute();
 else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
 };

 const fmt = t => {
 if (!Number.isFinite(t) || t <= 0) return '0:00';
 const mins = Math.floor(t / 60);
 const secs = Math.floor(t % 60);
 return `${mins}:${String(secs).padStart(2, '0')}`;
 };
 const pct = duration ? Math.min(100, currentTime / duration * 100) : 0;
 const bufferedPct = duration ? Math.min(100, buffered / duration * 100) : 0;
 const ctrl = 'flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full text-white/85 transition-all duration-200 hover:bg-white/15 hover:text-white active:scale-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/70';

 return (
 <div
 ref={containerRef}
 tabIndex={0}
 role="region"
 aria-label="Video player"
 onMouseMove={showUI}
 onMouseLeave={() => { if (playing) setShowControls(false); setRateOpen(false); }}
 onClick={togglePlay}
 onKeyDown={onKeyDown}
 className="relative w-full overflow-hidden rounded-2xl bg-[#06070c] outline-none ring-1 ring-black/10 shadow-[0_20px_60px_-28px_rgba(2,6,23,0.75)] transition-shadow focus-visible:ring-2 focus-visible:ring-brand-400/70 dark:ring-white/10"
 style={{ aspectRatio: fullscreen ? 'auto' : '16 / 9' }}
 >
 <video ref={videoRef} src={src} className="absolute inset-0 h-full w-full object-contain" playsInline preload="metadata" />

 {/* Ambient wash keeps the chrome readable without a heavy black box */}
 <div className={`pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25 transition-opacity duration-300 ${showControls || !playing ? 'opacity-100' : 'opacity-0'}`} />

 {/* Buffering spinner */}
 {buffering && !seeking.current && (
 <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
 <div className="relative h-12 w-12">
 <div className="absolute inset-0 rounded-full border-2 border-white/15" />
 <div className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-brand-400" />
 </div>
 </div>
 )}

 {/* Center play button */}
 {!playing && !buffering && (
 <button
 type="button"
 onClick={e => { e.stopPropagation(); togglePlay(e); }}
 aria-label="Play video"
 className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-white/15 text-white shadow-[0_16px_44px_rgba(0,0,0,0.55)] backdrop-blur-xl transition-all duration-300 hover:scale-105 hover:border-brand-300/60 hover:bg-brand-600/90 active:scale-95 sm:h-[72px] sm:w-[72px]"
 >
 <svg viewBox="0 0 24 24" className="ml-0.5 h-7 w-7 fill-current"><path d="M8 5.14v13.72a1 1 0 001.5.86l11-6.86a1 1 0 000-1.72l-11-6.86A1 1 0 008 5.14z" /></svg>
 </button>
 )}

 {/* Top chrome */}
 <div className={`pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-3 transition-opacity duration-300 ${showControls || !playing ? 'opacity-100' : 'opacity-0'}`}>
 <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-white/80 backdrop-blur-md">
 <span className="h-1.5 w-1.5 rounded-full bg-brand-400 shadow-[0_0_8px_rgba(110,124,247,0.9)]" />
 Video
 </span>
 {pip && (
 <span className="rounded-full border border-white/15 bg-black/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-white/70 backdrop-blur-md">
 Picture in picture
 </span>
 )}
 </div>

 {/* Floating control deck */}
 <div
 onClick={e => e.stopPropagation()}
 className={`absolute inset-x-0 bottom-0 p-2.5 transition-all duration-300 sm:p-3.5 ${showControls || !playing ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0'}`}
 >
 <div className="flex items-center gap-1.5 rounded-2xl border border-white/15 bg-black/45 px-2 py-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.5)] backdrop-blur-2xl sm:gap-2.5 sm:px-3 sm:py-2">
 <button type="button" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} className={ctrl}>
 {playing
 ? <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-current"><path d="M7 5.5h3.2v13H7zM13.8 5.5H17v13h-3.2z" /></svg>
 : <svg viewBox="0 0 24 24" className="ml-0.5 h-[19px] w-[19px] fill-current"><path d="M8 5.14v13.72a1 1 0 001.5.86l11-6.86a1 1 0 000-1.72l-11-6.86A1 1 0 008 5.14z" /></svg>
 }
 </button>

 <span className="min-w-[30px] text-right text-[10px] font-semibold tabular-nums text-white/85 sm:min-w-[38px] sm:text-[11px]">{fmt(currentTime)}</span>

 <div className="group/seek relative flex h-7 min-w-0 flex-1 items-center">
 <div className="absolute inset-x-0 h-1 rounded-full bg-white/20" />
 <div className="absolute left-0 h-1 rounded-full bg-white/35 transition-[width]" style={{ width: `${bufferedPct}%` }} />
 <div className="absolute left-0 h-1 rounded-full bg-gradient-to-r from-brand-500 to-brand-300 transition-[width]" style={{ width: `${pct}%` }} />
 <div className="absolute h-3 w-3 -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_3px_rgba(69,85,242,0.35)] transition-transform group-hover/seek:scale-110" style={{ left: `${pct}%` }} />
 <input
 type="range"
 min="0"
 max={duration || 0}
 step="0.05"
 value={currentTime}
 onMouseDown={() => { seeking.current = true; }}
 onTouchStart={() => { seeking.current = true; }}
 onChange={e => {
 const t = parseFloat(e.target.value) || 0;
 setCurrentTime(t);
 if (videoRef.current) videoRef.current.currentTime = t;
 }}
 onMouseUp={() => { seeking.current = false; setBuffering(false); }}
 onTouchEnd={() => { seeking.current = false; setBuffering(false); }}
 className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
 aria-label="Seek"
 />
 </div>

 <span className="hidden min-w-[38px] text-[11px] font-medium tabular-nums text-white/55 sm:inline">{fmt(duration)}</span>

 <button type="button" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className={ctrl}>
 {muted || volume === 0
 ? <svg viewBox="0 0 24 24" className="h-[17px] w-[17px] fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" /></svg>
 : <svg viewBox="0 0 24 24" className="h-[17px] w-[17px] fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07" /></svg>
 }
 </button>

 <div className="relative">
 <button
 type="button"
 onClick={e => { e.stopPropagation(); setRateOpen(o => !o); showUI(); }}
 aria-label="Playback speed"
 aria-haspopup="true"
 aria-expanded={rateOpen}
 className="flex h-8 min-w-[36px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold tabular-nums text-white/85 transition-all hover:bg-white/15 hover:text-white active:scale-95 sm:h-9 sm:text-[11px]"
 >
 {playbackRate}×
 </button>
 {rateOpen && (
 <div className="absolute bottom-10 right-0 z-20 flex w-20 flex-col gap-0.5 rounded-xl border border-white/15 bg-black/80 p-1 shadow-2xl backdrop-blur-xl">
 {[0.5, 0.75, 1, 1.25, 1.5, 2].map(rate => (
 <button
 key={rate}
 type="button"
 onClick={e => { e.stopPropagation(); changeRate(rate); }}
 className={`rounded-lg px-2 py-1.5 text-center text-[11px] font-semibold tabular-nums transition-colors ${playbackRate === rate ? 'bg-brand-600 text-white' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}
 >
 {rate}×
 </button>
 ))}
 </div>
 )}
 </div>

 {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
 <button type="button" onClick={togglePiP} aria-label={pip ? 'Exit picture in picture' : 'Picture in picture'} className={`${ctrl} hidden sm:flex`}>
 <svg viewBox="0 0 24 24" className="h-[17px] w-[17px] fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
 <rect x="3" y="4" width="18" height="16" rx="2" />
 <rect x="12" y="12" width="7" height="5" rx="1" className="fill-current stroke-none" />
 </svg>
 </button>
 )}

 <button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} className={ctrl}>
 {fullscreen
 ? <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round"><path d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25" /></svg>
 : <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round"><path d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" /></svg>
 }
 </button>
 </div>
 </div>
 </div>
 );
}

/* ─── _Component26 – fullscreen media lightbox ─── */
function MediaLightbox({ items, startIndex, onClose }) {
 const [idx, setIdx] = useState(startIndex);
 const touchRef = useRef(null);
 const total = items.length;
 const current = items[idx];
 const isVid = isVideo(current);

 const next = useCallback(() => setIdx(i => (i + 1) % total), [total]);
 const prev = useCallback(() => setIdx(i => (i - 1 + total) % total), [total]);

 useEffect(() => {
 const saved = document.body.style.overflow;
 document.body.style.overflow = 'hidden';
 return () => { document.body.style.overflow = saved; };
 }, []);

 useEffect(() => {
 const onKey = e => {
 if (e.key === 'Escape') onClose();
 else if (e.key === 'ArrowRight') next();
 else if (e.key === 'ArrowLeft') prev();
 };
 window.addEventListener('keydown', onKey);
 return () => window.removeEventListener('keydown', onKey);
 }, [onClose, next, prev]);

 const onTouchStart = e => { touchRef.current = { x: e.targetTouches[0].clientX, y: e.targetTouches[0].clientY }; };
 const onTouchEnd = e => {
 if (!touchRef.current) return;
 let dx = touchRef.current.x - e.targetTouches[0].clientX; // Fixed: replaced changedTouches with targetTouches for consistency
 let dy = Math.abs(touchRef.current.y - e.targetTouches[0].clientY);
 if (Math.abs(dx) > 44 && Math.abs(dx) > dy * 1.5) {
 dx > 0 ? next() : prev();
 }
 touchRef.current = null;
 };

 return (
 <div className="fixed inset-0 z-[999] flex flex-col bg-black select-none" style={{ touchAction: 'none' }}>
 {/* Top bar */}
 <div className="flex-shrink-0 flex items-center justify-between px-4 py-3" style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0.6) 0%, transparent 100%)' }}>
 <button onClick={onClose} className="flex items-center justify-center rounded-full bg-black/40 hover:bg-black/60 transition-colors w-10 h-10" style={{ color: '#fff' }} aria-label="Close">
 <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round"><path d="M6 18L18 6M6 6l12 12" /></svg>
 </button>
 {total > 1 && <span style={{ color: 'rgba(255,255,255,0.8)', fontSize: 13, fontWeight: 600 }}>{idx + 1} / {total}</span>}
 <a href={current} download target="_blank" rel="noreferrer" className="w-10 h-10 flex items-center justify-center rounded-full bg-black/40 hover:bg-black/60 transition-colors" style={{ color: '#fff' }} aria-label="Download">
 <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>
 </a>
 </div>

 {/* Content area */}
 <div className="flex-1 flex items-center justify-center relative overflow-hidden" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
 {total > 1 && (
 <button onClick={prev} className="hidden md:flex absolute left-4 z-10 w-11 h-11 items-center justify-center rounded-full bg-black/40 hover:bg-black/60 transition-colors" style={{ color: '#fff' }} aria-label="Previous">
 <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 19l-7-7 7-7" /></svg>
 </button>
 )}
 <div className="w-full h-full flex items-center justify-center px-0 md:px-16">
 {isVid
 ? <div className="w-full max-w-4xl"><VideoPlayer src={current} /></div>
 : <img src={current} alt={`Media ${idx + 1}`} draggable={false} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block', margin: '0 auto' }} key={current} />
 }
 </div>
 {total > 1 && (
 <button onClick={next} className="hidden md:flex absolute right-4 z-10 w-11 h-11 items-center justify-center rounded-full bg-black/40 hover:bg-black/60 transition-colors" style={{ color: '#fff' }} aria-label="Next">
 <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
 </button>
 )}
 </div>

 {/* Bottom dot nav (mobile) */}
 {total > 1 && (
 <div className="flex-shrink-0 flex items-center justify-between px-4 py-4" style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.6) 0%, transparent 100%)' }}>
 <button onClick={prev} className="md:hidden w-10 h-10 flex items-center justify-center rounded-full bg-black/40" style={{ color: '#fff' }} aria-label="Previous">
 <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 19l-7-7 7-7" /></svg>
 </button>
 <div className="flex items-center gap-1.5 justify-center flex-1">
 {items.map((_, i) => (
 <button key={i} onClick={() => setIdx(i)} aria-label={`Go to ${i + 1}`} style={{ width: i === idx ? 20 : 6, height: 6, borderRadius: 3, background: i === idx ? '#fff' : 'rgba(255,255,255,0.35)', border: 'none', padding: 0, cursor: 'pointer', transition: 'width 0.2s, background 0.2s' }} />
 ))}
 </div>
 <button onClick={next} className="md:hidden w-10 h-10 flex items-center justify-center rounded-full bg-black/40" style={{ color: '#fff' }} aria-label="Next">
 <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
 </button>
 </div>
 )}
 </div>
 );
}

/* ─── _Component22 – media gallery ─── */
function MediaGallery({ media, poster }) {
 const [lightboxIdx, setLightboxIdx] = useState(null);
 const items = Array.isArray(media) ? media : [];
 const count = items.length;
 const overflow = count > 6;
 const extra = count - 6;

 if (count === 0) return null;

 const openLB = i => setLightboxIdx(i);
 const closeLB = () => setLightboxIdx(null);

 if (count === 1) {
 let src = items[0];
 return (
 <Fragment>
 {isVideo(src)
 ? <div className="w-full"><VideoPlayer src={src} /></div>
 : <img src={src} alt="Post media" loading="lazy" onClick={() => openLB(0)} className="w-auto h-auto max-w-full max-h-[70vh] object-contain rounded-lg cursor-zoom-in mx-auto block" />
 }
 {lightboxIdx !== null && <MediaLightbox items={items} startIndex={lightboxIdx} onClose={closeLB} />}
 </Fragment>
 );
 }

 const cellStyle = { position: 'relative', overflow: 'hidden', cursor: 'pointer', backgroundColor: '#111' };
 const mediaStyle = { width: '100%', height: '100%', objectFit: 'cover', display: 'block' };

 function renderCell(src, index) {
 const isLast = index === 5 && overflow;
 return (
 <div style={{ ...cellStyle, aspectRatio: '1' }} onClick={() => openLB(index)} key={index}>
 {isVideo(src) ? <video src={src} poster={poster} muted preload="metadata" style={mediaStyle} /> : <img src={src} alt={`${index + 1}`} loading="lazy" style={mediaStyle} />}
 {isVideo(src) && !isLast && <PlayOverlay />}
 {isLast && (
 <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
 <span style={{ color: '#fff', fontSize: 22, fontWeight: 700 }}>+{extra}</span>
 </div>
 )}
 </div>
 );
 }

 let grid;
 if (count === 2) {
 grid = <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>{items.slice(0, 2).map((s, i) => renderCell(s, i))}</div>;
 } else if (count === 3) {
 grid = (
 <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 2 }}>
 <div style={{ ...cellStyle, aspectRatio: '1' }} onClick={() => openLB(0)}>
 {isVideo(items[0]) ? <video src={items[0]} poster={poster} muted preload="metadata" style={mediaStyle} /> : <img src={items[0]} alt="1" loading="lazy" style={mediaStyle} />}
 {isVideo(items[0]) && <PlayOverlay />}
 </div>
 <div style={{ display: 'grid', gridTemplateRows: '1fr 1fr', gap: 2 }}>
 {items.slice(1, 3).map((s, i) => renderCell(s, i + 1))}
 </div>
 </div>
 );
 } else if (count === 4) {
 grid = <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>{items.slice(0, 4).map((s, i) => renderCell(s, i))}</div>;
 } else if (count === 5) {
 grid = (
 <div style={{ display: 'grid', gap: 2 }}>
 <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>{items.slice(0, 2).map((s, i) => renderCell(s, i))}</div>
 <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 2 }}>{items.slice(2, 5).map((s, i) => renderCell(s, i + 2))}</div>
 </div>
 );
 } else {
 grid = <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 2 }}>{items.slice(0, 6).map((s, i) => renderCell(s, i))}</div>;
 }

 return (
 <Fragment>
 <div style={{ overflow: 'hidden', borderRadius: 12 }}>{grid}</div>
 {lightboxIdx !== null && <MediaLightbox items={items} startIndex={lightboxIdx} onClose={closeLB} />}
 </Fragment>
 );
}

/* ─── Jn – event card ─── */
function EventCard({ post, authorProfile, handleLike, menuOpen, setMenuOpen, navigate, onNegativeSignal }) {
 const currentUser = localStorage.currentUser;
 const ended = new Date(post.scheduled_for) <= new Date();
 const liked = (post.likes || []).includes(currentUser);
 const dateStr = new Date(post.scheduled_for).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

 return (
 <div className="bg-white px-4 pt-4 pb-5 border-b border-gray-100 ">
 <PostHeader post={post} authorProfile={authorProfile} groupProfiles={{}} menuOpen={menuOpen} setMenuOpen={setMenuOpen} navigate={navigate} onNegativeSignal={onNegativeSignal} />
 <div className="rounded-lg border border-gray-100 overflow-hidden">
 <div className="h-[3px] bg-gradient-to-r from-brand-500 via-indigo-500 to-violet-500" />
 <div className="p-4">
 <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 bg-brand-50 px-2.5 py-1 rounded-full mb-3">
 <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>
 {dateStr}{ended && <span className="font-normal text-gray-400 ml-1">· Ended</span>}
 </div>
 <h3 className="text-base font-bold text-gray-900 leading-snug mb-1">{post.title || post.text}</h3>
 {post.title && post.text && <p className="text-sm text-gray-600 leading-relaxed mb-3">{post.text}</p>}
 {post.location && (
 <div className="flex items-center gap-1.5 text-xs text-gray-500 mb-4">
 <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current flex-shrink-0" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0zM19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" /></svg>
 {post.location}
 </div>
 )}
 <button
 onClick={() => !ended && handleLike(post.id)}
 disabled={ended}
 className={cn(
 'inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold transition-colors',
 liked ? 'bg-brand-600 text-white' : ended ? 'bg-gray-100 text-gray-400 cursor-default' : 'bg-brand-50 text-brand-600 hover:bg-brand-100 '
 )}
 >
 <svg viewBox="0 0 24 24" className={cn('w-4 h-4', liked ? 'fill-white' : 'fill-none stroke-current')} strokeWidth="2">
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
 </svg>
 {ended ? `${post.likes.length} attended` : liked ? `${post.likes.length} interested · tap to remove` : `${post.likes.length} interested`}
 </button>
 </div>
 </div>
 <div className="h-2 bg-gray-50 -mx-4 mt-4" />
 </div>
 );
}

/* ─── Yn – live ended card ─── */
function LiveEndedCard({ post, authorProfile }) {
 return (
 <div className="bg-white overflow-hidden pt-5">
 <div className="relative mx-4 rounded-lg overflow-hidden">
 <img src={post.media?.[0] || authorProfile.profile_pic || '/assets/live-fallback.jpg'} alt="Live stream thumbnail" className="w-full h-48 object-cover grayscale" loading="lazy" />
 <div className="absolute inset-0 bg-black/50" />
 <div className="absolute inset-0 flex items-center justify-center">
 <div className="flex items-center gap-2 bg-black/60 px-4 py-2 rounded-full">
 <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-gray-300"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14H9V8h2v8zm4 0h-2V8h2v8z" /></svg>
 <span className="text-white text-sm font-semibold">Live Ended</span>
 </div>
 </div>
 <div className="absolute top-3 left-3">
 <span className="text-[10px] font-bold uppercase tracking-widest text-white bg-black/50 px-2.5 py-1 rounded-full">Was Live</span>
 </div>
 <div className="absolute bottom-3 left-3 right-3">
 <p className="text-white text-sm font-semibold">{post.text || 'Live Stream'}</p>
 <p className="text-gray-300 text-xs">{timeAgo(post.created_at)}</p>
 </div>
 </div>
 <div className="px-4 pt-3 flex items-center gap-2.5 pb-5">
 <img src={authorProfile.profile_pic} alt={post.username} className="w-9 h-9 rounded-full object-cover border border-gray-200 " loading="lazy" />
 <div className="flex items-center gap-1">
 <span className="text-sm font-semibold text-gray-800 ">{authorProfile.fullname}</span>
 {isVerifiedBadge(post, authorProfile) && <VerifiedBadge className="w-3 h-3" />}
 <span className="text-sm text-gray-400"> was live</span>
 </div>
 </div>
 <div className="h-2 bg-gray-50 " />
 </div>
 );
}

/* ─── Xn – live stream card ─── */
function LiveCard({ post, authorProfile, liveCounts, handleLike, navigate }) {
 const currentUser = localStorage.currentUser;
 const lcGuest = !currentUser;
 const lcNavigate = (path) => { if (lcGuest) { window.showAuthPrompt?.('Create an account to watch live'); return; } navigate(path); };
 const thumbnail = post.media?.[0] || authorProfile.profile_pic || '/assets/live-fallback.jpg';
 const viewers = liveCounts?.[String(post.id)] || 0;
 const liked = (post.likes || []).includes(currentUser);

 return (
 <div className="bg-white border-b border-gray-100 overflow-hidden pb-4">
 <div className="relative">
 <a href={`/live/${encodeURIComponent(post.id)}`} onClick={e => { e.preventDefault(); lcNavigate(`/live/${post.id}`); }} className="block">
 <img src={thumbnail} alt="Live stream" className="w-full h-56 object-cover" loading="lazy" />
 <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
 </a>
 <div className="absolute top-3 left-3 flex items-center gap-2">
 <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-red-600 text-white rounded-full text-xs font-bold">
 <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse" />LIVE
 </span>
 <span className="text-xs text-white bg-black/40 px-2.5 py-1 rounded-full">{viewers} watching</span>
 </div>
 <div className="absolute bottom-3 left-3 right-3 flex justify-between items-end gap-2">
 <div className="min-w-0">
 <p className="text-white text-sm font-bold truncate">{post.text || 'Live now'}</p>
 <p className="text-gray-300 text-xs">{timeAgo(post.created_at)}</p>
 </div>
 <a onClick={e => { e.preventDefault(); lcNavigate(`/live/${post.id}`); }} className="flex-shrink-0 px-3 py-1.5 bg-white/10 border border-white/30 text-white text-xs font-semibold rounded-full hover:bg-white/20 transition-colors" role="button">Watch →</a>
 </div>
 </div>
 <div className="px-4 pt-3 flex items-center justify-between">
 <div className="flex items-center gap-2.5">
 <img src={authorProfile.profile_pic} alt={post.username} className="w-9 h-9 rounded-full object-cover border-2 border-red-500" loading="lazy" />
 <div className="flex flex-col">
 <div className="flex items-center gap-1">
 <span className="text-sm font-bold text-gray-900 ">{authorProfile.fullname}</span>
 {isVerifiedBadge(post, authorProfile) && <VerifiedBadge className="w-3 h-3" />}
 </div>
 <span className="text-xs font-semibold text-red-500">is live</span>
 </div>
 </div>
 <div className="flex items-center gap-3 text-xs text-gray-500 ">
 <button onClick={() => handleLike(post.id)} className={cn('flex items-center gap-1 transition-colors', liked ? 'text-red-500' : 'hover:text-red-400')}>
 <svg viewBox="0 0 24 24" className={cn('w-4 h-4', liked ? 'fill-red-500 stroke-red-500' : 'fill-none stroke-current')} strokeWidth="2">
 <path strokeLinecap="round" strokeLinejoin="round" d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z" />
 </svg>
 {post.likes.length}
 </button>
 <button onClick={() => lcNavigate(`/post/${post.id}`)} className="flex items-center gap-1 hover:text-brand-500 transition-colors">
 <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2">
 <path strokeLinecap="round" strokeLinejoin="round" d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" />
 </svg>
 {(post.comments || []).length}
 </button>
 </div>
 </div>
 </div>
 );
}

/* ─── _Component20 – snap embed in feed ─── */
function SnapEmbed({ post, currentUser, handleLike }) {
 const [isVisible, setIsVisible] = useState(false);
 const ref = useRef(null);
 const seGuest = !currentUser;

 useEffect(() => {
 const el = ref.current;
 if (!el) return;
 const obs = new IntersectionObserver(([entry]) => setIsVisible(entry.isIntersecting && entry.intersectionRatio >= 0.6), { threshold: 0.6 });
 obs.observe(el);
 return () => obs.disconnect();
 }, []);

 return (
 <div ref={ref} className="relative w-full border-b border-gray-100 bg-black overflow-hidden" style={{ height: '85vh', maxHeight: 700 }}>
 {SnapPlayer
 ? <SnapPlayer snap={post} username={currentUser} isActive={isVisible} onLike={() => handleLike(post.id)} onProfileClick={u => { if (seGuest) { window.showAuthPrompt?.('Create an account to view profiles'); return; } U.navigate(`/@${u}`); }} />
 : (
 <div className="w-full h-full flex items-center justify-center text-white">
 <p className="text-sm">Snap content</p>
 </div>
 )
 }
 </div>
 );
}

/* ─── _Component23 – skeleton loader ─── */
export function PostSkeleton() {
 return (
 <div className="bg-white border-b border-gray-100 px-4 pt-4 pb-5">
 <div className="flex items-center mb-3 gap-2">
 <div className="w-10 h-10 rounded-full bg-gray-100 animate-pulse flex-shrink-0" />
 <div className="flex-1 space-y-2">
 <div className="h-3 bg-gray-100 rounded-full w-1/3 animate-pulse" />
 <div className="h-2.5 bg-gray-100 rounded-full w-1/5 animate-pulse" />
 </div>
 </div>
 <div className="space-y-2 mb-3">
 <div className="h-3 bg-gray-100 rounded-full animate-pulse" />
 <div className="h-3 bg-gray-100 rounded-full w-4/5 animate-pulse" />
 </div>
 <div className="w-full h-48 bg-gray-100 rounded-lg animate-pulse mb-4" />
 <div className="flex gap-2 border-t border-gray-100 pt-3">
 <div className="w-16 h-6 bg-gray-100 rounded-full animate-pulse" />
 <div className="w-16 h-6 bg-gray-100 rounded-full animate-pulse" />
 <div className="w-12 h-6 bg-gray-100 rounded-full animate-pulse ml-auto" />
 </div>
 </div>
 );
}

/* ─── LinkPreview – server-fetched page metadata (low-data) ─── */
function LinkPreview({ preview, navigate }) {
 if (!preview || !preview.url) return null;
  let host, pathname = '/', search = '';
 try {
 const u = new URL(preview.url);
 host = u.hostname.replace(/^www\./, '');
 pathname = u.pathname;
 search = u.search;
 } catch { return null; }
 const isInternal = /(^|\.)textmob\.web\.app$/i.test(host);
 const open = (e) => {
   e.preventDefault();
   e.stopPropagation();
   if (isInternal) navigate((pathname || '/') + (search || ''));
   else window.open(preview.url, '_blank', 'noopener,noreferrer');
 };
 return (
 <a
   href={preview.url}
   onClick={open}
   target={isInternal ? undefined : '_blank'}
   rel="noopener noreferrer"
   data-no-nav
   className="tm-ripple mt-3 mb-1 block rounded-lg border border-gray-200 overflow-hidden hover:bg-gray-50 transition-colors group/lp"
 >
   {preview.image && (
   <div className="h-44 sm:h-52 bg-gray-100 overflow-hidden border-b border-gray-200 ">
     <img src={preview.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
   </div>
   )}
   <div className="px-3.5 py-2.5">
   <p className="text-[13px] text-gray-500 truncate">{host}</p>
   {preview.title && <p className="mt-0.5 text-[15px] font-bold text-gray-900 leading-snug truncate group-hover/lp:underline">{preview.title}</p>}
   {preview.description && <p className="mt-0.5 text-[14px] leading-[18px] text-gray-500 line-clamp-2">{preview.description}</p>}
   {isInternal && <span className="mt-1 inline-block text-[12px] font-semibold text-brand-600 ">Open in Textmob</span>}
   </div>
 </a>
 );
}

/* ─── Zn – main PostCard component ─── */
const PostCard = ({
 post,
 groupProfiles = {},
 liveCounts = {},
 reactionCountsCache = {},
 reactionsOpenFor,
 setReactionsOpenFor,
 handlePollVote,
 handleComment,
 handleLike,
 handleReact,
 showCommentInput = true,
 showViewButton = true,
 stickyHeader = false,
 onNavigate,
 onNegativeSignal
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [showGiftModal, setShowGiftModal] = useState(false);
  const authorProfile = useProfileCache(post.username);
 const currentUser = localStorage.currentUser;
 const isGuest = !currentUser;
 const navigate = onNavigate || (path => U.navigate(path));
 const authNavigate = (path, msg) => {
 if (isGuest) { window.showAuthPrompt?.(msg || 'Create an account to interact'); return; }
  navigate(path);
  };

  useEffect(() => {
    const onDeleted = (event) => {
      if (String(event?.detail?.id) === String(post.id)) setDeleted(true);
    };
    window.addEventListener('post-deleted', onDeleted);
    return () => window.removeEventListener('post-deleted', onDeleted);
  }, [post.id]);

  // Download post as image - text + image posts only
  const handleDownloadImage = async () => {
    const W = 1080, PAD = 60;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    // Strip HTML tags from text
    const tmpDiv = document.createElement('div');
    tmpDiv.innerHTML = post.text || '';
    const cleanText = tmpDiv.textContent || tmpDiv.innerText || '';

    // Measure text first
    ctx.font = '32px "Inter", system-ui, sans-serif';
    const textLines = wrapText(ctx, cleanText, W - PAD * 2);
    const textHeight = cleanText ? textLines.length * 44 + 10 : 0;

    // Load image if present
    let img = null;
    const imageUrl = post.media?.[0];
    if (imageUrl && /\.(jpg|jpeg|png|gif|webp)/i.test(imageUrl)) {
      img = await loadImage(imageUrl);
    }

    // Load profile pic
    const profilePicUrl = authorProfile?.profile_pic || DEFAULT_PIC;
    const profilePic = await loadImage(profilePicUrl);

    // Format actual date
    const date = new Date(post.created_at);
    const dateStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const timeStr = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

    const imgH = img ? Math.min((img.height / img.width) * (W - PAD * 2), 600) : 0;
    const headerH = 70;
    const footerH = 50;
    const totalH = PAD + headerH + 20 + textHeight + (imgH > 0 ? 20 + imgH : 0) + 20 + footerH + PAD;
    canvas.width = W;
    canvas.height = totalH;

    // Background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, totalH);

    // Profile pic (circle)
    const picSize = 48;
    const picX = PAD;
    const picY = PAD + (headerH - picSize) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(picX + picSize / 2, picY + picSize / 2, picSize / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (profilePic) {
      ctx.drawImage(profilePic, picX, picY, picSize, picSize);
    } else {
      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(picX, picY, picSize, picSize);
    }
    ctx.restore();

    // Name + verified badge + time
    const textX = PAD + picSize + 14;
    const isVerified = isVerifiedBadge(post, authorProfile);
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 24px "Inter", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const nameText = authorProfile?.fullname || post.username;
    ctx.fillText(nameText, textX, PAD + headerH / 2 - 12);
    const nameWidth = ctx.measureText(nameText).width;
    if (isVerified) {
      // Draw blue verified checkmark next to name
      const vx = textX + nameWidth + 8;
      const vy = PAD + headerH / 2 - 12;
      const vr = 9;
      ctx.fillStyle = '#2B3EE8';
      ctx.beginPath();
      ctx.arc(vx + vr, vy, vr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(vx + vr - 4, vy);
      ctx.lineTo(vx + vr - 1, vy + 3);
      ctx.lineTo(vx + vr + 5, vy - 3);
      ctx.stroke();
    }
    ctx.fillStyle = '#9ca3af';
    ctx.font = '20px "Inter", system-ui, sans-serif';
    ctx.fillText(`@${post.username} · ${dateStr} · ${timeStr}`, textX, PAD + headerH / 2 + 14);

    // Divider
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, PAD + headerH);
    ctx.lineTo(W - PAD, PAD + headerH);
    ctx.stroke();

    // Post text
    ctx.fillStyle = '#111827';
    ctx.font = '32px "Inter", system-ui, sans-serif';
    ctx.textBaseline = 'top';
    let y = PAD + headerH + 20;
    for (const line of textLines) {
      ctx.fillText(line, PAD, y);
      y += 44;
    }

    // Image
    if (img) {
      y += 20;
      const drawW = W - PAD * 2;
      const drawH = Math.min((img.height / img.width) * drawW, 600);
      ctx.save();
      roundRect(ctx, PAD, y, drawW, drawH, 12);
      ctx.clip();
      ctx.drawImage(img, PAD, y, drawW, drawH);
      ctx.restore();
      y += drawH;
    }

    // Footer
    y += 20;
    ctx.strokeStyle = '#e5e7eb';
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();
    y += 30;
    ctx.fillStyle = '#2B3EE8';
    ctx.font = 'bold 22px "Inter", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('t..', PAD, y);
    ctx.fillStyle = '#9ca3af';
    ctx.font = '18px "Inter", system-ui, sans-serif';
    ctx.fillText('textmob.web.app', PAD + 50, y);

    // Download
    canvas.toBlob(blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `textmob-${post.username}-${post.id}.png`;
      a.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  };

  // Snap type
 if (deleted) return null;
 if (post.type === 'snap') {
 return <SnapEmbed post={post} currentUser={currentUser} handleLike={handleLike} />;
 }
 // Event type
 if (post.type === 'event') {
  return <EventCard post={post} authorProfile={authorProfile} handleLike={handleLike} menuOpen={menuOpen} setMenuOpen={setMenuOpen} navigate={navigate} onNegativeSignal={onNegativeSignal} />;
 }
 // Live ended
 if (post.type === 'live_ended') {
 return <LiveEndedCard post={post} authorProfile={authorProfile} />;
 }
 // Active live
 if (post.type === 'live') {
 return <LiveCard post={post} authorProfile={authorProfile} liveCounts={liveCounts} handleLike={handleLike} navigate={navigate} />;
 }

 // Default post (text, poll, media)
 const groupId = post.type?.startsWith('group-post-') ? post.type.replace('group-post-', '') : null;
 const gInfo = groupId ? groupProfiles[groupId] : null;
 const openFromCard = (e) => {
   if (e.button !== 0) return;
   if (e.target.closest('button, a, input, textarea, select, [data-no-nav]')) return;
   navigate(`/post/${post.id}`);
 };

 const mediaBlock = (
 <div className={cn('mt-2 mb-1.5 overflow-hidden rounded-2xl border border-gray-200/75 dark:border-white/10', stickyHeader && '-mx-4 md:mx-0 md:rounded-2xl rounded-none')}>
   <MediaGallery media={post.media} poster={authorProfile.profile_pic} />
 </div>
 );

 const headerProps = { post, authorProfile, groupProfiles, menuOpen, setMenuOpen, navigate, onNegativeSignal, onGift: () => currentUser && setShowGiftModal(true), onDownloadImage: handleDownloadImage };

 return (
 <article
   onClick={stickyHeader ? undefined : openFromCard}
   className={cn(
     'tm-post bg-white/95 dark:bg-slate-900/90 border-b border-gray-200/70 dark:border-white/10 transition-colors',
     stickyHeader ? 'px-4 pt-3 pb-3' : 'px-3.5 pt-2.5 pb-2 hover:bg-gray-50/60 dark:hover:bg-slate-800/60 cursor-pointer'
   )}
 >
   {stickyHeader ? (
   <Fragment>
     <PostHeader {...headerProps} sticky />
     {post.text && <PostText text={post.text} contentFormat={post.content_format} postId={post.id} />}
     {post.type === 'poll' && post.options && <PollContent post={post} handlePollVote={handlePollVote} />}
     {post.media?.length > 0 && mediaBlock}
     {post.link_preview && <LinkPreview preview={post.link_preview} navigate={navigate} />}
     {post.quoted_post_id && (
     <div className="mt-3">
       <QuotedPost postId={post.quoted_post_id} navigate={navigate} />
     </div>
     )}
     <div className="mt-2 mb-1 flex items-center gap-1 border-b border-gray-200  pb-2 text-[15px] text-gray-500">
     <span className="hover:underline">{timeAgo(post.created_at)}</span>
     </div>
     <ReactionsBar postId={post.id} reactionCountsCache={reactionCountsCache} reactionsOpenFor={reactionsOpenFor} setReactionsOpenFor={setReactionsOpenFor} handleReact={handleReact} />
     <ActionButtons post={post} currentUser={currentUser} handleLike={handleLike} handleComment={handleComment} showCommentInput={showCommentInput} showViewButton={showViewButton} navigate={navigate} reactionsOpenFor={reactionsOpenFor} setReactionsOpenFor={setReactionsOpenFor} authorProfile={authorProfile} />
   </Fragment>
   ) : (
   <div className="flex gap-2.5">
     {/* Avatar column */}
     <div className="w-9 shrink-0">
     <a href={`/@${post.username}`} data-lexum onClick={e => { e.preventDefault(); e.stopPropagation(); authNavigate(`/@${post.username}`, 'Create an account to view profiles'); }}>
       <img src={authorProfile.profile_pic || `${DEFAULT_PIC}`} alt={authorProfile.fullname || post.username} className="w-9 h-9 rounded-full object-cover" loading="lazy" />
     </a>
     {gInfo && (
       <a href={`/group/${groupId}`} data-lexum onClick={e => { e.preventDefault(); e.stopPropagation(); authNavigate(`/group/${groupId}`, 'Create an account to view groups'); }} className="relative -bottom-2 left-5 block w-5 h-5">
       <img src={gInfo.profile_pic} alt={gInfo.name} className="w-5 h-5 rounded-full object-cover border-2 border-white " loading="lazy" />
       </a>
     )}
     </div>

     {/* Content column */}
     <div className="min-w-0 flex-1">
     <PostHeader {...headerProps} showAvatar={false} />
     {post.text && <PostText text={post.text} contentFormat={post.content_format} postId={post.id} />}
     {post.type === 'poll' && post.options && <PollContent post={post} handlePollVote={handlePollVote} />}
     {post.media?.length > 0 && mediaBlock}
     {post.link_preview && <LinkPreview preview={post.link_preview} navigate={navigate} />}
     {post.quoted_post_id && (
       <div className="mt-3">
       <QuotedPost postId={post.quoted_post_id} navigate={navigate} />
       </div>
     )}
     <ReactionsBar postId={post.id} reactionCountsCache={reactionCountsCache} reactionsOpenFor={reactionsOpenFor} setReactionsOpenFor={setReactionsOpenFor} handleReact={handleReact} />
     <ActionButtons post={post} currentUser={currentUser} handleLike={handleLike} handleComment={handleComment} showCommentInput={showCommentInput} showViewButton={showViewButton} navigate={navigate} reactionsOpenFor={reactionsOpenFor} setReactionsOpenFor={setReactionsOpenFor} authorProfile={authorProfile} />
     </div>
   </div>
   )}
   <GiftCoinsModal open={showGiftModal} onClose={() => setShowGiftModal(false)} recipientUsername={post.username} recipientAvatar={authorProfile?.profile_pic} recipientFullname={authorProfile?.fullname} postId={post.id} />
 </article>
 );
};

export default PostCard;
