import { DEFAULT_AVATAR } from '../../utils/defaultAvatar.js';
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Disc3, Play, Pause, Volume2, VolumeX, Maximize2, ChevronUp, ChevronDown, MoreHorizontal, Plus, X, Bookmark, Link2, Share2, Gift, Download, EyeOff, Flag } from 'lucide-react';
import { apiFetch, API_BASE_URL } from '../../config/api';
import { cn } from '../../utils/classNames';
import Lexum from '../../router/LexumRouter';
import { openShare } from '../../components/ui/ShareModal';
import { VerifiedBadge } from '../../components/ui/VerifiedBadge';
import LinkPreviewCard from '../../components/ui/LinkPreviewCard';
import FollowButton from '../../components/ui/FollowButton';
import { recognizeSnapMusic } from '../../utils/musicRecognizer';
import RichText from '../../components/ui/RichText';
import GiftCoinsModal from '../../components/ui/GiftCoinsModal';
import StickerPicker from '../../components/ui/StickerPicker';
import { makeStickerText, parseStickerText } from '../../utils/stickerUtils';
import { replaceTokenAt } from '../../utils/autocomplete';
import { useSnapUpload } from '../../utils/SnapUploadContext';
import { CATEGORIES } from '../../data/categories';
import { markSnapViewed } from '../../components/ui/SnapSuggestionsStrip';

// Only one Snap video may own playback across the current page.
let activeSnapPlayback = null;
let snapPlaybackSequence = 0;

// Time formatter function fi
function fi(e) {
 if (!e) return '';
 let t = Math.floor((Date.now() - e) / 1000);
 if (t < 60) {
 return `${t}s`;
 } else if (t < 3600) {
 return `${Math.floor(t / 60)}m`;
 } else if (t < 86400) {
 return `${Math.floor(t / 3600)}h`;
 } else {
 return `${Math.floor(t / 86400)}d`;
 }
}

/* SnapText – truncated snap text with "See more" */
function SnapText({ text }) {
 var [expanded, setExpanded] = useState(false);
 var LIMIT = 150;
 var isLong = text && text.length > LIMIT;
 var display = !expanded && isLong ? text.slice(0, LIMIT) + '…' : text;
 return (
 <>
 <p
 style={{
 color: 'rgba(255,255,255,.9)',
 fontSize: 13,
 lineHeight: 1.5,
 textShadow: '0 1px 3px rgba(0,0,0,.5)'
 }}
 >
 {display}
 </p>
 {isLong && (
 <button onClick={function (e) { e.stopPropagation(); setExpanded(!expanded); }} style={{
 background: 'none',
 border: 'none',
 color: 'rgba(255,255,255,.7)',
 fontSize: 12,
 fontWeight: 600,
 cursor: 'pointer',
 padding: 0,
 marginTop: 2,
 textShadow: '0 1px 3px rgba(0,0,0,.5)'
 }}>
 {expanded ? 'Show less' : 'See more'}
 </button>
 )}
 </>
 );
}

// Color encoder function mi
const pi = ['#2B3EE8', '#7c3aed', '#db2777', '#d97706', '#059669', '#0891b2', '#dc2626'];
function mi(e) {
 let t = 0;
 for (let n = 0; n < (e || '').length; n++) {
 t = t * 31 + e.charCodeAt(n) >>> 0;
 }
 return pi[t % pi.length];
}

// Global user profile cache to avoid repeated queries
const On = new Map();
const kn = new Map();
function An(e) {
 if (!e || e === 'undefined') {
 return {
 fullname: 'Guest',
 profile_pic: DEFAULT_AVATAR,
 notifications: []
 };
 } else {
 return On.get(e);
 }
}
function jn(e, t) {
 if (kn.has(e)) {
 kn.get(e).forEach(cb => cb(t));
 }
}
async function Mn(e) {
 if (!!e && e !== 'undefined') {
 if (On.has(e)) {
 return On.get(e);
 }
 try {
 let t = await apiFetch(`/profile/${e}`);
 if (t.status === 404 && e === localStorage.currentUser) {
 console.error('Current user not found in database. Redirecting to auth.');
 localStorage.removeItem('currentUser');
 localStorage.removeItem('currentUserProfilePic');
 if (window.Lexum) window.Lexum.navigate('/auth');
 else window.location.href = '/auth';
 return;
 }
 if (!t.ok) {
 throw Error('Fetch failed');
 }
 let n = await t.json();
 On.set(e, n);
 jn(e, n);
 return n;
 } catch (t) {
 console.warn('Async profile fetch failed for', e, t);
 let n = {
 fullname: e,
 profile_pic: DEFAULT_AVATAR,
 notifications: []
 };
 On.set(e, n);
 jn(e, n);
 return n;
 }
 }
}

// Hook to retrieve profile info
function Nn(e) {
 let [t, n] = useState(An(e));
 useEffect(() => {
 if (!e || e === 'undefined') {
 return;
 }
 let cached = On.get(e);
 if (cached) {
 n(cached);
 return;
 }
 let r = val => n(val);
 if (!kn.has(e)) {
 kn.set(e, new Set());
 }
 kn.get(e).add(r);
 Mn(e);
 return () => {
 let set = kn.get(e);
 if (set) {
 set.delete(r);
 if (set.size === 0) {
 kn.delete(e);
 }
 }
 };
 }, [e]);
 return t || {
 fullname: e || 'Loading...',
 profile_pic: DEFAULT_AVATAR,
 notifications: []
 };
}

// Suggestions portal component
function SuggestionsDropdown({ items: e, onSelect: t, activeIndex: n }) {
 if (!e || e.length === 0) {
 return null;
 }
 return createPortal(
 <div className="fixed inset-0 z-[2147483647] pointer-events-none flex flex-col justify-end md:justify-start md:items-center">
 <div className="pointer-events-auto w-full md:w-[450px] md:mt-20 bg-white md:bg-white/95 rounded-t-lg md:rounded-lg border-t md:border border-gray-100 shadow-[0_-10px_40px_rgba(0,0,0,0.1)] md:shadow-2xl overflow-hidden max-h-[60vh] md:max-h-[400px] flex flex-col transform transition-transform animate-in slide-in-from-bottom duration-300">
 <div className="p-4 md:p-3 space-y-0.5">
 <div className="flex justify-center mb-4 md:hidden">
 <div className="w-12 h-1.5 rounded-full bg-gray-200 " />
 </div>
 <div className="flex items-center justify-between px-3 pb-2 border-b border-gray-50 mb-2">
 <p className="text-[10px] font-black uppercase tracking-[0.25em] text-brand-600 ">Suggestions</p>
 <span className="text-[9px] text-gray-400 uppercase font-black tracking-widest hidden md:block">{e.length} MATCHES</span>
 </div>
 <div className="space-y-1 overflow-y-auto pr-1">
 {e.map((item, index) => {
 let isSelected = index === n;
 let isUser = item.type === 'user';
 let symbol = isUser ? '@' : item.type === 'phrase' ? '»' : '#';
 return (
 <div
 onMouseDown={evt => {
 evt.preventDefault();
 t(item);
 }}
 className={cn(
 "flex items-center gap-3 px-4 py-3 md:py-2.5 rounded-lg cursor-pointer transition-all duration-200 group",
 isSelected
 ? "bg-brand-600 text-white shadow-lg shadow-brand-600/20"
 : "hover:bg-gray-50 text-gray-800 "
 )}
 key={isUser ? `user-${item.username}-${index}` : `term-${item.query || index}-${index}`}
 >
 <div
 className={cn(
 "w-10 h-10 md:w-8 md:h-8 rounded-full flex items-center justify-center font-bold flex-shrink-0 text-sm overflow-hidden",
 isSelected ? "bg-white/20 text-white" : "bg-gray-100 text-gray-400 "
 )}
 >
 {isUser && item.profile_pic ? (
 <img src={item.profile_pic} className="w-full h-full object-cover" alt="" />
 ) : (
 symbol
 )}
 </div>
 <div className="flex-1 min-w-0">
 <p className="text-sm font-bold truncate">{isUser ? `@${item.username}` : (item.query || '').replace(/^[#@]/, '')}</p>
 {isUser && item.fullname && (
 <p className={cn("text-[10px] truncate opacity-80", isSelected ? "text-brand-100" : "text-gray-400 ")}>
 {item.fullname}
 </p>
 )}
 {!isUser && item.count > 0 && item.type === 'hashtag' && (
 <p className={cn("text-[10px] truncate opacity-80 uppercase font-black tracking-widest", isSelected ? "text-brand-100" : "text-gray-400")}>
 Trending topic
 </p>
 )}
 </div>
 {isSelected && (
 <div className="px-2 py-0.5 rounded-lg bg-white/20 text-[9px] font-black uppercase tracking-widest hidden md:block">
 Keep Typing
 </div>
 )}
 </div>
 );
 })}
 </div>
 </div>
 </div>
 </div>,
 document.body
 );
}

// Hook to handle mentions and hash suggestions
function useMentions(value, inputRef) {
 let [suggestions, setSuggestions] = useState([]);
 let [activeIndex, setActiveIndex] = useState(0);
 let [queryInfo, setQueryInfo] = useState(null);

 useEffect(() => {
 if (!value || !inputRef.current) {
 setSuggestions([]);
 setQueryInfo(null);
 return;
 }
 let selStart = inputRef.current.selectionStart || 0;
 let before = value.slice(0, selStart);
 let mentionMatch = before.match(/@([\w.]*)$/);
 let hashMatch = before.match(/#([\w-]*)$/);

 if (mentionMatch && mentionMatch[1].length >= 1) {
 let q = mentionMatch[0];
 let start = selStart - q.length;
 setQueryInfo({ symbol: '@', start, end: selStart, query: q });
 let timer = setTimeout(async () => {
 try {
 let res = await apiFetch(`/search-users?q=${encodeURIComponent(mentionMatch[1])}&limit=6`);
 if (res.ok) {
 let data = await res.json();
 setSuggestions((Array.isArray(data) ? data : []).map(u => ({ type: 'user', ...u })));
 setActiveIndex(0);
 }
 } catch {}
 }, 100);
 return () => clearTimeout(timer);
 } else if (hashMatch && hashMatch[1].length >= 1) {
 let q = hashMatch[0];
 let start = selStart - q.length;
 setQueryInfo({ symbol: '#', start, end: selStart, query: q });
 let timer = setTimeout(async () => {
 try {
 let res = await apiFetch(`/search-suggest?query=${encodeURIComponent(q)}&currentUsername=${localStorage.currentUser || ''}`);
 if (res.ok) {
 setSuggestions((await res.json()) || []);
 setActiveIndex(0);
 }
 } catch {}
 }, 100);
 return () => clearTimeout(timer);
 } else {
 setSuggestions([]);
 setQueryInfo(null);
 }
 }, [value]);

 return {
 suggestions,
 setSuggestions,
 activeIndex,
 setActiveIndex,
 queryInfo,
 setQueryInfo
 };
}

// Upload Snap Modal Component
function NewSnapModal({ isOpen, onClose, username, onPosted }) {
 const { startUpload, uploads } = useSnapUpload();
 let [caption, setCaption] = useState('');
 let [videoFile, setVideoFile] = useState(null);
 let [videoUrl, setVideoUrl] = useState(null);
 let [errorMsg, setErrorMsg] = useState(null);
 let [uploading, setUploading] = useState(false);
 let [progress, setProgress] = useState(0);
 let [dragActive, setDragActive] = useState(false);
 let [selectedCategory, setSelectedCategory] = useState('');
 let [step, setStep] = useState(1);
 let [linkPreview, setLinkPreview] = useState(null);
 let [linkPreviewLoading, setLinkPreviewLoading] = useState(false);
 let [dismissedLink, setDismissedLink] = useState('');
 let fileInputRef = useRef(null);
 let captionRef = useRef(null);

 useEffect(() => {
 const match = String(caption || '').match(/(?:https?:\/\/|www\.)[^\s<>"']+/i);
 if (!match) {
 setLinkPreview(null);
 setLinkPreviewLoading(false);
 return undefined;
 }
 let url = match[0].replace(/[),.!?]+$/, '');
 if (/^www\./i.test(url)) url = `https://${url}`;
 if (dismissedLink && url === dismissedLink) {
 setLinkPreview(null);
 setLinkPreviewLoading(false);
 return undefined;
 }
 let active = true;
 setLinkPreviewLoading(true);
 const timer = setTimeout(() => {
 apiFetch(`/url-preview?url=${encodeURIComponent(url)}`)
 .then(res => (res.ok && res.status !== 204 ? res.json() : null))
 .then(data => { if (active && data && data.url) setLinkPreview(data); })
 .catch(() => {})
 .finally(() => { if (active) setLinkPreviewLoading(false); });
 }, 450);
 return () => {
 active = false;
 clearTimeout(timer);
 };
 }, [caption, dismissedLink]);

 // Check if there's an ongoing upload
 const currentUpload = useMemo(() => {
 return Object.values(uploads).find(u => u.status === 'uploading');
 }, [uploads]);

 useEffect(() => {
 if (currentUpload) {
 setUploading(true);
 setProgress(currentUpload.progress);
 } else {
 setUploading(false);
 }
 }, [currentUpload]);

 let {
 suggestions,
 setSuggestions,
 activeIndex,
 setActiveIndex,
 queryInfo,
 setQueryInfo
 } = useMentions(caption, captionRef);

  let handleSelectSuggestion = suggestion => {
  let inserted = suggestion.type === 'user' ? `@${suggestion.username}` : suggestion.query;
  setCaption(replaceTokenAt(caption, queryInfo.start, inserted));
  setSuggestions([]);
  setQueryInfo(null);
  setTimeout(() => captionRef.current?.focus(), 10);
  };

 let handleKeyDown = e => {
 if (suggestions.length > 0) {
 if (e.key === 'ArrowDown') {
 e.preventDefault();
 setActiveIndex(idx => (idx + 1) % suggestions.length);
 } else if (e.key === 'ArrowUp') {
 e.preventDefault();
 setActiveIndex(idx => (idx - 1 + suggestions.length) % suggestions.length);
 } else if (e.key === 'Enter' || e.key === 'Tab') {
 e.preventDefault();
 handleSelectSuggestion(suggestions[activeIndex]);
 } else if (e.key === 'Escape') {
 setSuggestions([]);
 setQueryInfo(null);
 }
 }
 };

 useEffect(() => {
 if (!isOpen && !currentUpload) {
 setCaption('');
 setVideoFile(null);
 setErrorMsg(null);
 setUploading(false);
 setProgress(0);
 setStep(1);
 if (videoUrl) {
 URL.revokeObjectURL(videoUrl);
 setVideoUrl(null);
 }
 }
 }, [isOpen, currentUpload]);

 const handleClose = useCallback(() => {
 if (!uploading) onClose();
 }, [uploading, onClose]);

 useEffect(() => {
 if (!isOpen) return;
 let escHandler = e => {
 if (e.key === 'Escape') {
 handleClose();
 }
 };
 window.addEventListener('keydown', escHandler);
 return () => window.removeEventListener('keydown', escHandler);
 }, [isOpen, handleClose]);

 function handleVideoFile(file) {
 if (file) {
 if (file.size > 104857600) {
 setErrorMsg('Video must be under 100 MB');
 return;
 }
 if (!file.type.startsWith('video/')) {
 setErrorMsg('Please upload a video file');
 return;
 }
 setErrorMsg(null);
 setVideoFile(file);
 setVideoUrl(URL.createObjectURL(file));
 }
 }

 async function handlePost(e) {
 e?.preventDefault();
 if (!videoFile) {
 setErrorMsg('Please attach a video first.');
 return;
 }
 if (uploading) return;
 setErrorMsg(null);
 
 let formData = new FormData();
 formData.append('username', username);
 formData.append('text', caption || '');
 formData.append('visibility', 'public');
 formData.append('categories', JSON.stringify(selectedCategory ? [selectedCategory] : []));
 formData.append('media', videoFile);

 setUploading(true);
 try {
 await startUpload(formData, (result) => {
 onPosted?.(result);
 setVideoFile(null);
 setVideoUrl(null);
 setCaption('');
 onClose();
 }, (err) => {
 setErrorMsg(err.message || 'Upload failed. Try again.');
 });
 } catch (err) {
 setErrorMsg(err.message || 'Upload failed. Try again.');
 }
 }

 if (!isOpen) return null;

 let radius = 17;
 let strokeDasharray = Math.PI * 2 * radius;
 let strokeDashoffset = strokeDasharray - (progress / 100) * strokeDasharray;

 return (
 <div className="fixed inset-0 z-[200] flex items-end md:items-center justify-center snap-fade">
 <div className="absolute inset-0 bg-black/70" onClick={handleClose} />
 <div className="relative z-10 w-full md:max-w-lg bg-white rounded-t-lg md:rounded-lg snap-slide md:animate-none flex flex-col max-h-[90vh]">
 {/* Header */}
 <div className="flex-shrink-0 flex items-center justify-between px-4 pt-4 pb-3 border-b border-gray-100 ">
 <div className="w-10">
 {step > 1 && !uploading && (
 <button
 onClick={() => setStep(s => s - 1)}
 className="w-8 h-8 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 transition-colors"
 >
 <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5">
 <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
 </svg>
 </button>
 )}
 </div>
 <div className="text-center">
 <div className="text-sm font-bold text-gray-900 ">New Snap</div>
 <div className="flex items-center justify-center gap-1 mt-1">
 {[1,2,3].map(s => (
 <div key={s} className={`h-1 rounded-full transition-all duration-300 ${s <= step ? 'bg-brand-600 w-6' : 'bg-gray-200 w-4'}`} />
 ))}
 </div>
 </div>
 <button
 onClick={handleClose}
 className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-100 transition-colors"
 >
 <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5">
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </div>

 <div className="overflow-y-auto px-5 py-5 space-y-4" style={{ overscrollBehavior: 'contain' }}>
 {uploading && (
 <div className="px-3 py-4 bg-brand-50 rounded-lg space-y-3">
 <div className="flex items-center gap-3">
 <svg viewBox="0 0 44 44" className="w-10 h-10 flex-shrink-0">
 <circle cx="22" cy="22" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="3.5" />
 <circle
 cx="22"
 cy="22"
 r={radius}
 fill="none"
 stroke="#2B3EE8"
 strokeWidth="3.5"
 strokeLinecap="round"
 strokeDasharray={strokeDasharray}
 strokeDashoffset={strokeDashoffset}
 className="snap-progress-ring"
 />
 <text x="22" y="27" textAnchor="middle" fontSize="9" fontWeight="700" fill="#2B3EE8">{progress}%</text>
 </svg>
 <div className="flex-1 min-w-0">
 <p className="text-xs font-bold text-brand-700 ">Uploading your snap…</p>
 <p className="text-[11px] text-brand-500">Please don't leave this page until the upload finishes.</p>
 </div>
 </div>
 <div className="w-full h-2 bg-brand-100 rounded-full overflow-hidden">
 <div
 className="h-full bg-gradient-to-r from-brand-500 to-brand-600 transition-all duration-300 ease-out"
 style={{ width: `${progress}%` }}
 />
 </div>
 </div>
 )}

 {errorMsg && !uploading && (
 <div className="flex items-center gap-2 px-3 py-2 bg-red-50 rounded-lg">
 <svg viewBox="0 0 24 24" className="w-4 h-4 text-red-500 flex-shrink-0 fill-none stroke-current" strokeWidth="2">
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
 </svg>
 <p className="text-xs text-red-600 font-semibold">{errorMsg}</p>
 </div>
 )}

 {/* Step 1: Upload Video */}
 {step === 1 && !uploading && (
 <div className="space-y-3">
 <p className="text-sm font-bold text-gray-700 ">Choose a video</p>
 {videoUrl ? (
 <div>
 <div className="relative rounded-lg overflow-hidden bg-black" style={{ aspectRatio: '9/16', maxHeight: 300 }}>
 <video src={videoUrl} className="w-full h-full object-contain" playsInline muted />
 <button
 onClick={() => { setVideoFile(null); setVideoUrl(null); }}
 className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 flex items-center justify-center text-white"
 >
 <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2.5">
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent px-3 py-2">
 <p className="text-white text-xs font-semibold truncate">{videoFile?.name}</p>
 <p className="text-white/50 text-[10px]">{videoFile ? `${(videoFile.size / 1048576).toFixed(1)} MB` : ''}</p>
 </div>
 </div>
 <button
 onClick={() => setStep(2)}
 className="w-full mt-3 py-3 rounded-lg text-sm font-black text-white bg-brand-600 hover:bg-brand-700 active:scale-[0.98] transition-all"
 >
 Next
 </button>
 </div>
 ) : (
 <div
 onClick={() => !uploading && fileInputRef.current?.click()}
 onDragOver={e => { e.preventDefault(); if (!uploading) setDragActive(true); }}
 onDragLeave={() => setDragActive(false)}
 onDrop={e => { e.preventDefault(); setDragActive(false); if (!uploading) handleVideoFile(e.dataTransfer?.files?.[0]); }}
 className={cn(
 "h-56 md:h-72 flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed cursor-pointer transition-colors",
 dragActive
 ? "border-brand-500 bg-brand-50 "
 : "border-gray-200 bg-gray-50 hover:border-brand-400 hover:bg-gray-100 "
 )}
 >
 <input ref={fileInputRef} type="file" accept="video/*" className="hidden" onChange={e => handleVideoFile(e.target.files?.[0])} />
 <div className="w-16 h-16 rounded-lg bg-brand-50 flex items-center justify-center">
 <svg viewBox="0 0 24 24" className="w-8 h-8 text-brand-600 fill-none stroke-current" strokeWidth="1.5">
 <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
 </svg>
 </div>
 <div className="text-center">
 <p className="text-sm font-bold text-gray-700 ">{dragActive ? 'Drop it here' : 'Upload your video'}</p>
 <p className="text-xs text-gray-400 mt-1">MP4 · MOV · WebM, max 100 MB</p>
 </div>
 </div>
 )}
 </div>
 )}

 {/* Step 2: Caption */}
 {step === 2 && !uploading && (
 <div className="space-y-3">
 <p className="text-sm font-bold text-gray-700 ">Add a caption</p>
 <div className="relative">
 <textarea
 ref={captionRef}
 value={caption}
 onChange={e => setCaption(e.target.value)}
 onKeyDown={handleKeyDown}
 placeholder="Write something…"
 rows={4}
 maxLength={280}
 className="w-full bg-gray-50 rounded-lg px-4 py-3 text-sm text-gray-800 placeholder-gray-400 outline-none focus:ring-2 focus:ring-brand-200 transition-all resize-none"
 />
 <SuggestionsDropdown items={suggestions} onSelect={handleSelectSuggestion} activeIndex={activeIndex} />
 <p className="text-right text-[11px] text-gray-400 mt-1">{caption.length}/280</p>
 </div>
 <LinkPreviewCard
 preview={linkPreview}
 loading={linkPreviewLoading && !linkPreview}
 onRemove={() => {
 const match = String(caption || '').match(/(?:https?:\/\/|www\.)[^\s<>"']+/i);
 const url = match ? match[0].replace(/[),.!?]+$/, '').replace(/^www\./i, 'https://www.') : '';
 setDismissedLink(url);
 setLinkPreview(null);
 }}
 />
 <button
 onClick={() => setStep(3)}
 className="w-full py-3 rounded-lg text-sm font-black text-white bg-brand-600 hover:bg-brand-700 active:scale-[0.98] transition-all"
 >
 Next
 </button>
 </div>
 )}

 {/* Step 3: Category */}
 {step === 3 && !uploading && (
 <div className="space-y-3">
 <p className="text-sm font-bold text-gray-700 ">Pick a category</p>
 <p className="text-xs text-gray-400">Helps us show your snap to the right audience</p>
 <div className="flex flex-wrap gap-2">
 {CATEGORIES.map(cat => (
 <button
 key={cat.id}
 type="button"
 onClick={() => setSelectedCategory(selectedCategory === cat.id ? '' : cat.id)}
 className={cn(
 "px-4 py-2 rounded-full text-xs font-bold transition-all border",
 selectedCategory === cat.id
 ? "bg-brand-600 text-white border-brand-600 shadow-sm"
 : "bg-gray-50 text-gray-500 border-gray-200 hover:border-brand-300"
 )}
 >
 {cat.emoji} {cat.name}
 </button>
 ))}
 </div>
 <div className="flex gap-2 pt-2">
 <button
 onClick={() => setStep(2)}
 className="flex-1 py-3 rounded-lg text-sm font-semibold text-gray-500 bg-gray-50 hover:bg-gray-100 active:scale-[0.98] transition-all"
 >
 Back
 </button>
 <button
 onClick={handlePost}
 disabled={!videoFile}
 className="flex-1 py-3 rounded-lg text-sm font-black text-white bg-brand-600 hover:bg-brand-700 active:scale-[0.98] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
 >
 Post Snap
 </button>
 </div>
 </div>
 )}
 </div>
 </div>
 </div>
 );
}

// Comments Sheet Panel Component
// Comment row component for TikTok-style comments
function CommentRow({ comment, snapUsername }) {
 let profile = Nn(comment.username);
 return (
 <div
 style={{
 display: 'flex',
 gap: 10,
 marginBottom: 16,
 alignItems: 'flex-start',
 cursor: 'pointer'
 }}
 onClick={() => Lexum.navigate(`/@${comment.username}`)}
 >
 {profile?.profile_pic ? (
 <img
 src={profile.profile_pic}
 alt={comment.username}
 style={{
 width: 32,
 height: 32,
 borderRadius: '50%',
 objectFit: 'cover',
 flexShrink: 0
 }}
 />
 ) : (
 <div
 style={{
 width: 32,
 height: 32,
 borderRadius: '50%',
 background: mi(comment.username),
 flexShrink: 0,
 display: 'flex',
 alignItems: 'center',
 justifyContent: 'center',
 fontSize: 11,
 fontWeight: 800,
 color: '#fff',
 letterSpacing: '.5px'
 }}
 >
 {(profile?.fullname || comment.username || '?').slice(0, 2).toUpperCase()}
 </div>
 )}
 <div style={{ flex: 1, minWidth: 0 }}>
 <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
 <span
 style={{
 color: '#fff',
 fontSize: 12,
 fontWeight: 700
 }}
 >
 {profile?.fullname || comment.username}
 </span>
 {comment.username === snapUsername && (
 <span
 style={{
 fontSize: 9,
 fontWeight: 800,
 color: '#2B3EE8',
 background: 'rgba(43, 62, 232,.2)',
 padding: '1px 5px',
 borderRadius: 4,
 letterSpacing: '.5px'
 }}
 >
 CREATOR
 </span>
 )}
 <span
 style={{
 color: 'rgba(255,255,255,.35)',
 fontSize: 11,
 marginLeft: 'auto'
 }}
 >
 {fi(comment.createdAt)}
 </span>
 </div>
  {(() => {
  const s = parseStickerText(comment.text);
  if (s.isSticker) {
  return <img src={s.url} alt="sticker" style={{ maxHeight: 128, borderRadius: 8, objectFit: 'contain', marginTop: 3 }} loading="lazy" />;
  }
  // Raw text skipped the parser, so @mentions/#hashtags/links stayed inert.
  return (
  <div style={{ color: 'rgba(255,255,255,.85)', fontSize: 13, marginTop: 3, lineHeight: 1.45 }}>
  <RichText html={comment.text} />
  </div>
  );
  })()}
 </div>
 </div>
 );
}

function CommentsPanel({ snap, username, onClose, onAddComment }) {
 let [commentText, setCommentText] = useState('');
 let [showStickerPicker, setShowStickerPicker] = useState(false);
 let commentInputRef = useRef(null);
 let commentListRef = useRef(null);

 let {
 suggestions,
 setSuggestions,
 activeIndex,
 setActiveIndex,
 queryInfo,
 setQueryInfo
 } = useMentions(commentText, commentInputRef);

  let handleSelectSuggestion = suggestion => {
  let inserted = suggestion.type === 'user' ? `@${suggestion.username}` : suggestion.query;
  setCommentText(replaceTokenAt(commentText, queryInfo.start, inserted));
  setSuggestions([]);
  setQueryInfo(null);
  setTimeout(() => commentInputRef.current?.focus(), 10);
  };

 let handleKeyDown = e => {
 if (suggestions.length > 0) {
 if (e.key === 'ArrowDown') {
 e.preventDefault();
 setActiveIndex(idx => (idx + 1) % suggestions.length);
 } else if (e.key === 'ArrowUp') {
 e.preventDefault();
 setActiveIndex(idx => (idx - 1 + suggestions.length) % suggestions.length);
 } else if (e.key === 'Enter' || e.key === 'Tab') {
 e.preventDefault();
 handleSelectSuggestion(suggestions[activeIndex]);
 } else if (e.key === 'Escape') {
 setSuggestions([]);
 setQueryInfo(null);
 }
 } else if (e.key === 'Enter') {
 handleSubmitComment();
 }
 };

 let comments = snap?.comments || [];

 useEffect(() => {
 let t = setTimeout(() => commentInputRef.current?.focus(), 300);
 return () => clearTimeout(t);
 }, []);

 useEffect(() => {
 let keyHandler = e => {
 if (e.key === 'Escape') {
 onClose();
 }
 };
 window.addEventListener('keydown', keyHandler);
 return () => window.removeEventListener('keydown', keyHandler);
 }, []);

 async function handleSubmitComment() {
 let text = commentText.trim();
 if (text) {
 setCommentText('');
 onAddComment(text);
 setTimeout(() => {
 if (commentListRef.current) {
 commentListRef.current.scrollTop = commentListRef.current.scrollHeight;
 }
 }, 50);
 }
 }

 return (
 <div
 className="fixed inset-0 z-[300] flex flex-col justify-end snap-fade md:items-center md:justify-center"
 style={{ WebkitTapHighlightColor: 'transparent' }}
 >
 <div className="absolute inset-0 bg-black/50" onClick={onClose} />
 <div
 className="relative z-10 flex flex-col snap-slide md:rounded-lg md:max-w-lg md:max-h-[70vh] md:w-full"
 style={{
 background: '#111',
 borderRadius: '20px 20px 0 0',
 maxHeight: '75vh',
 minHeight: 320
 }}
 onClick={e => e.stopPropagation()}
 >
 <div className="flex justify-center pt-3 pb-1">
 <div
 style={{
 width: 36,
 height: 4,
 borderRadius: 9,
 background: 'rgba(255,255,255,0.2)'
 }}
 />
 </div>
 <div
 style={{
 display: 'flex',
 alignItems: 'center',
 justifyContent: 'space-between',
 padding: '8px 16px 12px'
 }}
 >
 <p
 style={{
 color: '#fff',
 fontSize: 14,
 fontWeight: 800
 }}
 >
 {comments.length} {comments.length === 1 ? 'Comment' : 'Comments'}
 </p>
 <button
 onClick={onClose}
 style={{
 width: 28,
 height: 28,
 borderRadius: '50%',
 background: 'rgba(255,255,255,0.1)',
 display: 'flex',
 alignItems: 'center',
 justifyContent: 'center',
 border: 'none',
 cursor: 'pointer'
 }}
 >
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 14,
 height: 14,
 fill: 'none',
 stroke: '#fff',
 strokeWidth: 2.5
 }}
 >
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </div>
 <div
 ref={commentListRef}
 className="snap-noscroll"
 style={{
 flex: 1,
 overflowY: 'auto',
 padding: '0 16px',
 paddingBottom: 8
 }}
 >
 {comments.length === 0 ? (
 <div
 style={{
 textAlign: 'center',
 padding: '40px 0',
 color: 'rgba(255,255,255,0.3)',
 fontSize: 13
 }}
 >
 No comments yet, be the first!
 </div>
 ) : (
 comments.map((comment, index) => (
 <CommentRow
 key={comment.id || index}
 comment={comment}
 snapUsername={snap?.username}
 />
 ))
 )}
 </div>
 <div
 style={{
 padding: '10px 12px',
 borderTop: '1px solid rgba(255,255,255,0.07)',
 display: 'flex',
 alignItems: 'center',
 gap: 8,
 background: '#111'
 }}
 >
 <div
 style={{
 width: 32,
 height: 32,
 borderRadius: '50%',
 background: mi(username),
 flexShrink: 0,
 display: 'flex',
 alignItems: 'center',
 justifyContent: 'center',
 fontSize: 11,
 fontWeight: 800,
 color: '#fff'
 }}
 >
 {(username || '?').slice(0, 2).toUpperCase()}
 </div>
 <div
 style={{
 flex: 1,
 display: 'flex',
 alignItems: 'center',
 background: 'rgba(255,255,255,0.08)',
 borderRadius: 12,
 padding: '0 14px',
 border: '1px solid rgba(255,255,255,0.1)',
 position: 'relative'
 }}
 >
 <input
 ref={commentInputRef}
 value={commentText}
 onChange={e => setCommentText(e.target.value)}
 onKeyDown={handleKeyDown}
 placeholder="Add a comment…"
 style={{
 flex: 1,
 background: 'transparent',
 border: 'none',
 outline: 'none',
 color: '#fff',
 fontSize: 13,
 padding: '10px 0',
 WebkitAppearance: 'none'
 }}
 />
 <SuggestionsDropdown items={suggestions} onSelect={handleSelectSuggestion} activeIndex={activeIndex} />
 <button onClick={() => setShowStickerPicker(!showStickerPicker)} style={{ color: 'rgba(255,255,255,0.4)', padding: '0 4px', flexShrink: 0, cursor: 'pointer', background: 'none', border: 'none' }} title="Add sticker">
 <svg viewBox="0 0 24 24" style={{ width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 2 }}><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor" stroke="none" /><circle cx="15.5" cy="8.5" r="1.5" fill="currentColor" stroke="none" /><path d="M8 14s1.5 2 4 2 4-2 4-2" strokeLinecap="round" /></svg>
 </button>
 </div>
 {showStickerPicker && (
 <StickerPicker
 onSelect={(url) => { setCommentText(prev => prev + (prev ? ' ' : '') + makeStickerText(url)); setShowStickerPicker(false); commentInputRef.current?.focus(); }}
 onClose={() => setShowStickerPicker(false)}
 />
 )}
 <button
 onClick={handleSubmitComment}
 disabled={!commentText.trim()}
 style={{
 width: 36,
 height: 36,
 borderRadius: '50%',
 background: commentText.trim() ? '#2B3EE8' : 'rgba(255,255,255,0.08)',
 border: 'none',
 cursor: commentText.trim() ? 'pointer' : 'default',
 display: 'flex',
 alignItems: 'center',
 justifyContent: 'center',
 flexShrink: 0,
 transition: 'background .15s'
 }}
 aria-label="Post comment"
 >
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 16,
 height: 16,
 fill: 'none',
 stroke: '#fff',
 strokeWidth: 2.5
 }}
 >
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
 </svg>
 </button>
 </div>
 </div>
 </div>
 );
}

// Export SnapPlayer wrapper for PostCard
export function SnapPlayer({ snap, username, isActive, onLike, onProfileClick }) {
 return (
 <SnapItem
 snap={snap}
 username={username}
 isActive={isActive}
 onLike={onLike}
 onProfileClick={onProfileClick}
 onOpenComments={() => {
 if (window.Lexum) window.Lexum.navigate('/snaps');
 else window.location.href = '/snaps';
 }}
 isFeed={true}
 />
 );
}

// Individual Snap Item Player
function SnapItem({ snap, username, isActive, onLike, onProfileClick, onOpenComments, onGift, onNegativeSignal, isFeed }) {
 let videoRef = useRef(null);
 let containerRef = useRef(null);
 let [currentSnap, setCurrentSnap] = useState(snap);
 let [isPlaying, setIsPlaying] = useState(false);
 let [isInViewport, setIsInViewport] = useState(false);
 const mediaSrc = Array.isArray(currentSnap?.media)
   ? currentSnap.media[0]
   : (currentSnap?.media || currentSnap?.video || '');
 let [isMuted, setIsMuted] = useState(false);
 let [progressPercent, setProgressPercent] = useState(0);
 let [hearts, setHearts] = useState([]);
 let [likePop, setLikePop] = useState(false);
 let [cntPop, setCntPop] = useState(false);
 let [showPauseIc, setShowPauseIc] = useState(false);

 let tapTimer = useRef(null);
 let tapCount = useRef(0);
 let pauseTimer = useRef(null);
 let [musicScanning, setMusicScanning] = useState(false);
 let [recognizedMusic, setRecognizedMusic] = useState(null);
 let musicAttemptedRef = useRef(false);
 let [menuOpen, setMenuOpen] = useState(false);

 // Do not start playback while the card is clipped or off-screen.
 useEffect(() => {
   const element = containerRef.current;
   if (!element) return undefined;
   if (typeof IntersectionObserver === 'undefined') {
     setIsInViewport(true);
     return undefined;
   }
   const observer = new IntersectionObserver(entries => {
     const entry = entries && entries[0];
     setIsInViewport(!!(entry && entry.isIntersecting && entry.intersectionRatio >= 0.6));
   }, { threshold: [0, 0.6, 1] });
   observer.observe(element);
   return () => observer.disconnect();
 }, []);

 useEffect(() => {
   setRecognizedMusic(null);
   setMusicScanning(false);
   setMenuOpen(false);
   musicAttemptedRef.current = false;
 }, [currentSnap?.id]);

 useEffect(() => {
   if (!isActive) setMenuOpen(false);
 }, [isActive]);

 // Background music detection — listens automatically while a snap is active.
 useEffect(() => {
   if (isFeed || !isActive || !currentSnap?.id || !currentSnap?.video) return;
   let cancelled = false;
   let timer = setTimeout(async () => {
     if (cancelled || musicAttemptedRef.current) return;
     musicAttemptedRef.current = true;
     setMusicScanning(true);
     try {
       const res = await recognizeSnapMusic(videoRef.current, currentSnap);
       if (!cancelled && res?.match) {
         setRecognizedMusic({ ...res.match, measured: res.measured });
       }
     } catch {
       // Silent — recognition is a background nicety, never blocks playback.
     } finally {
       if (!cancelled) setMusicScanning(false);
     }
   }, 1400);
   return () => {
     cancelled = true;
     clearTimeout(timer);
   };
 }, [isActive, isFeed, currentSnap?.id]);

 let isLiked = (currentSnap?.likes || []).includes(username);
 let profileInfo = Nn(currentSnap?.username);
 let [isSavedSnap, setIsSavedSnap] = useState(() => {
   try {
     const s = JSON.parse(localStorage.getItem('textmob_saved_posts') || '[]');
     return Array.isArray(s) && s.map(String).includes(String(snap?.id));
   } catch { return false; }
 });

 useEffect(() => {
   try {
     const s = JSON.parse(localStorage.getItem('textmob_saved_posts') || '[]');
     setIsSavedSnap(Array.isArray(s) && s.map(String).includes(String(currentSnap?.id)));
   } catch { setIsSavedSnap(false); }
 }, [currentSnap?.id]);

 const fmtSnapCount = (n) => {
   n = Number(n) || 0;
   if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
   if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
   return String(n);
 };

 useEffect(() => {
 setCurrentSnap(snap);
  }, [snap]);

  // Track view when snap becomes active
  useEffect(() => {
    if (isActive && username && currentSnap?.id) {
      if (window.socket) window.socket.emit('post_view', { postId: currentSnap.id, username });
    }
  }, [isActive, currentSnap?.id, username]);

  // Record the snap as watched so the home feed strip shows "Viewed".
  useEffect(() => {
    if (isActive && username && currentSnap?.id) markSnapViewed(currentSnap.id);
  }, [isActive, currentSnap?.id, username]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return undefined;

    let cancelled = false;
    let ownerToken = 0;

    const canPlay = () => (
      !!isActive &&
      !!isInViewport &&
      !!mediaSrc &&
      !document.hidden &&
      document.visibilityState !== 'hidden'
    );

    const stop = (clearSource, updateState) => {
      if (
        activeSnapPlayback &&
        activeSnapPlayback.video === videoEl &&
        (!ownerToken || activeSnapPlayback.token === ownerToken)
      ) {
        activeSnapPlayback = null;
        snapPlaybackSequence += 1;
      }
      try { videoEl.pause(); } catch (_) {}
      if (clearSource) {
        videoEl.removeAttribute('src');
        try { videoEl.load(); } catch (_) {}
      }
      if (updateState !== false) setIsPlaying(false);
    };

    const start = () => {
      if (!canPlay()) {
        stop(false, true);
        return;
      }

      // A newly active card takes ownership and pauses the previous one.
      if (activeSnapPlayback && activeSnapPlayback.video !== videoEl) {
        try { activeSnapPlayback.video.pause(); } catch (_) {}
      }

      ownerToken = ++snapPlaybackSequence;
      activeSnapPlayback = { video: videoEl, token: ownerToken };

      if (videoEl.getAttribute('src') !== mediaSrc) {
        try { videoEl.pause(); } catch (_) {}
        videoEl.setAttribute('src', mediaSrc);
        try { videoEl.load(); } catch (_) {}
      }

      videoEl.muted = isMuted;
      const playRequest = videoEl.play();
      if (playRequest && typeof playRequest.then === 'function') {
        playRequest.then(() => {
          const stillOwnsPlayback = (
            !cancelled &&
            canPlay() &&
            activeSnapPlayback &&
            activeSnapPlayback.video === videoEl &&
            activeSnapPlayback.token === ownerToken
          );
          if (!stillOwnsPlayback) {
            try { videoEl.pause(); } catch (_) {}
            return;
          }
          setIsPlaying(true);
        }).catch(() => {
          if (!cancelled) setIsPlaying(false);
        });
      } else {
        setIsPlaying(true);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden || document.visibilityState === 'hidden') {
        stop(false, true);
      } else {
        start();
      }
    };
    const onPageHide = () => stop(false, true);
    const onPageShow = () => start();

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    if (canPlay()) start();
    else stop(true, true);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);

      if (
        activeSnapPlayback &&
        activeSnapPlayback.video === videoEl &&
        activeSnapPlayback.token === ownerToken
      ) {
        activeSnapPlayback = null;
        snapPlaybackSequence += 1;
      }
      try { videoEl.pause(); } catch (_) {}
      videoEl.removeAttribute('src');
      try { videoEl.load(); } catch (_) {}
    };
  }, [isActive, isInViewport, currentSnap?.id, mediaSrc]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (videoEl) videoEl.muted = isMuted;
  }, [isMuted]);

 useEffect(() => {
 if (videoRef.current) {
 videoRef.current.muted = isMuted;
 }
 }, [isMuted]);

 useEffect(() => {
 let videoEl = videoRef.current;
 if (!videoEl) return;
 let timeUpdateHandler = () => {
 if (videoEl.duration) {
 setProgressPercent((videoEl.currentTime / videoEl.duration) * 100);
 }
 };
 videoEl.addEventListener('timeupdate', timeUpdateHandler);
 return () => videoEl.removeEventListener('timeupdate', timeUpdateHandler);
 }, []);

 function togglePlayPause() {
 let videoEl = videoRef.current;
 if (videoEl) {
 if (videoEl.paused) {
   if (!isActive || !isInViewport || document.hidden) return;
   if (activeSnapPlayback && activeSnapPlayback.video !== videoEl) {
     try { activeSnapPlayback.video.pause(); } catch (_) {}
   }
   const token = ++snapPlaybackSequence;
   activeSnapPlayback = { video: videoEl, token };
   videoEl.play()
   .then(() => {
     if (!activeSnapPlayback || activeSnapPlayback.video !== videoEl || activeSnapPlayback.token !== token || document.hidden) {
       try { videoEl.pause(); } catch (_) {}
       return;
     }
     setIsPlaying(true);
   })
   .catch(() => setIsPlaying(false));
 } else {
 videoEl.pause();
 if (activeSnapPlayback && activeSnapPlayback.video === videoEl) activeSnapPlayback = null;
 setIsPlaying(false);
 clearTimeout(pauseTimer.current);
 setShowPauseIc(true);
 pauseTimer.current = setTimeout(() => setShowPauseIc(false), 750);
 }
 }
 }

 function handleVideoClick(e) {
 tapCount.current++;
 if (tapCount.current === 1) {
 tapTimer.current = setTimeout(() => {
 if (tapCount.current === 1) {
 togglePlayPause();
 }
 tapCount.current = 0;
 }, 230);
 } else if (tapCount.current >= 2) {
 clearTimeout(tapTimer.current);
 tapCount.current = 0;
 handleDoubleTap(e);
 }
 }

 function handleDoubleTap(e) {
 let rect = containerRef.current?.getBoundingClientRect();
 if (!rect) return;
 let heartId = Date.now() + Math.random();
 setHearts(prev => [...prev, {
 id: heartId,
 x: e.clientX - rect.left,
 y: e.clientY - rect.top
 }]);
 setTimeout(() => setHearts(prev => prev.filter(h => h.id !== heartId)), 950);

 if (!isLiked) {
 setCurrentSnap(prev => ({
 ...prev,
 likes: [...(prev.likes || []), username]
 }));
 setLikePop(true);
 setCntPop(true);
 setTimeout(() => setLikePop(false), 400);
 setTimeout(() => setCntPop(false), 300);
 onLike(currentSnap.id);
 }
 }

 function handleSingleLikeClick() {
 let liked = isLiked;
 setCurrentSnap(prev => ({
 ...prev,
 likes: liked
 ? (prev.likes || []).filter(u => u !== username)
 : [...(prev.likes || []), username]
 }));
 if (!liked) {
 setLikePop(true);
 setCntPop(true);
 setTimeout(() => setLikePop(false), 400);
 setTimeout(() => setCntPop(false), 300);
 }
 onLike(currentSnap.id);
 }

 async function handleShareClick() {
 let url = window.location.origin + '/snaps/' + (currentSnap?.id || '');
 openShare({
  type: currentSnap?.video ? 'video' : 'link',
  title: currentSnap?.caption || 'Check this snap on Textmob',
  url,
  mediaUrl: currentSnap?.video || undefined,
 });
 }

 function toggleSaveSnap(e) {
 e?.stopPropagation?.();
 if (!username) { window.showAuthPrompt?.('Log in to save snaps'); return; }
 try {
 let saved = [];
 try { saved = JSON.parse(localStorage.getItem('textmob_saved_posts') || '[]'); } catch {}
 if (!Array.isArray(saved)) saved = [];
 const idStr = String(currentSnap?.id);
 const idx = saved.indexOf(idStr);
 if (idx >= 0) saved.splice(idx, 1);
 else saved.push(idStr);
 localStorage.setItem('textmob_saved_posts', JSON.stringify(saved));
 setIsSavedSnap(idx < 0);
 window.dispatchEvent(new CustomEvent('saved-posts-changed', { detail: { id: idStr, saved: idx < 0 } }));
 } catch {}
 }

 return (
 <div ref={containerRef} className="relative w-full h-full bg-slate-950 select-none">
 <video
 ref={videoRef}
 poster={currentSnap?.poster || currentSnap?.thumbnail || ''}
 preload="metadata"
 playsInline
 loop
 muted={isMuted}
 className={cn("absolute inset-0 w-full h-full", isFeed ? "object-contain" : "object-cover")}
 onClick={handleVideoClick}
 onPlay={() => setIsPlaying(true)}
 onPause={() => setIsPlaying(false)}
 aria-label={`Snap by ${currentSnap?.username}`}
 />
 <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/60 pointer-events-none" />

 {/* Top Overlay inside Snap Card (matches reference photo: avatar + name + verified + time | Follow + ⋯) */}
 <div className="absolute inset-x-0 top-0 z-20 p-3.5 flex items-center justify-between gap-2" onClick={e => e.stopPropagation()}>
 <button
 onClick={() => onProfileClick?.(currentSnap?.username)}
 className="flex items-center gap-2 min-w-0 text-left"
 >
 {profileInfo?.profile_pic ? (
 <img
 src={profileInfo.profile_pic}
 alt={currentSnap?.username}
 className="w-8 h-8 rounded-full object-cover border border-white/75 shrink-0"
 />
 ) : (
 <div
 className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-white border border-white/70 shrink-0"
 style={{ background: mi(currentSnap?.username) }}
 >
 {(currentSnap?.username || '?').slice(0, 2).toUpperCase()}
 </div>
 )}
 <div className="flex items-center gap-1 min-w-0">
 <span className="text-[13.5px] font-bold text-white truncate">
 {profileInfo?.fullname || currentSnap?.username}
 </span>
 {(currentSnap?.verified === true || profileInfo?.verified === true) && (
 <VerifiedBadge className="w-3.5 h-3.5" />
 )}
 {currentSnap?.created_at && (
 <span className="text-[11px] text-white/75 whitespace-nowrap">
 · {fi(new Date(currentSnap.created_at).getTime())}
 </span>
 )}
 </div>
 </button>

 <div className="flex items-center gap-1.5 shrink-0">
 {username !== currentSnap?.username && (
 <div className="scale-90 origin-right">
 <FollowButton targetUsername={currentSnap?.username} currentUsername={username} onUpdate={() => {}} />
 </div>
 )}
 <button
 onClick={() => setMenuOpen(true)}
 className="w-8 h-8 rounded-full bg-black/35 backdrop-blur-md text-white/90 hover:bg-black/55 flex items-center justify-center transition tm-no-shadow"
 aria-label="Snap options"
 >
 <MoreHorizontal className="w-4 h-4" />
 </button>
 </div>
 </div>

 {hearts.map(h => (
 <div
 className="absolute pointer-events-none snap-heart"
 style={{ left: h.x, top: h.y }}
 key={h.id}
 >
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 88,
 height: 88,
 filter: 'drop-shadow(0 2px 8px rgba(0,0,0,.4))'
 }}
 fill="#ef4444"
 >
 <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
 </svg>
 </div>
 ))}
 {showPauseIc && (
 <div className="absolute inset-0 flex items-center justify-center pointer-events-none snap-pause-ic">
 <div className="w-16 h-16 rounded-full bg-black/45 backdrop-blur-md flex items-center justify-center text-white">
 <Pause className="w-7 h-7 fill-white" />
 </div>
 </div>
 )}
 {!isPlaying && !showPauseIc && (
 <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
 <div className="w-16 h-16 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center text-white">
 <Play className="w-8 h-8 fill-white ml-0.5" />
 </div>
 </div>
 )}

 {/* Bottom-left Author Name + Caption + Recognized Track Pill */}
 <div
 className="absolute z-20 pointer-events-none"
 style={{
 bottom: 44,
 left: 16,
 right: 72
 }}
 >
 <div className="flex items-center gap-1.5 mb-1 pointer-events-auto cursor-pointer" onClick={e => { e.stopPropagation(); onProfileClick?.(currentSnap?.username); }}>
 <span className="text-[14px] font-bold text-white truncate">
 {profileInfo?.fullname || currentSnap?.username}
 </span>
 {(currentSnap?.verified === true || profileInfo?.verified === true) && (
 <VerifiedBadge className="w-3.5 h-3.5" />
 )}
 {(currentSnap?.boost_score || 0) > 0 && (
 <span className="text-[9px] font-extrabold text-amber-400 bg-amber-500/20 px-1.5 py-0.5 rounded-full ml-1">BOOSTED</span>
 )}
 </div>
 {currentSnap?.text && (
 <div className="pointer-events-auto">
 <SnapText text={currentSnap.text} />
 </div>
 )}
 {(musicScanning || recognizedMusic) && (
 <div className="snap-music-pill mt-2 pointer-events-auto inline-flex items-center gap-2.5 max-w-full bg-white/10 backdrop-blur-xl border border-white/20 rounded-2xl px-2.5 py-2 relative overflow-hidden">
 <div className="absolute inset-0 bg-gradient-to-r from-fuchsia-500/25 via-sky-400/10 to-emerald-400/25 pointer-events-none" />
 {recognizedMusic?.artwork ? (
 <img src={recognizedMusic.artwork} alt="" className="relative w-8 h-8 rounded-full object-cover ring-2 ring-white/40 shrink-0" />
 ) : (
 <div className="relative w-8 h-8 rounded-full bg-black/40 ring-1 ring-white/20 flex items-center justify-center shrink-0">
 <Disc3 className="w-4 h-4 text-brand-300 snap-disc-spin" />
 </div>
 )}
 <div className="relative min-w-0 flex-1">
 <p className="text-[12px] font-extrabold text-white truncate leading-tight tracking-tight">
 {recognizedMusic ? recognizedMusic.name : 'Listening for music…'}
 </p>
 <p className="text-[10px] text-white/70 truncate leading-tight mt-0.5">
 {recognizedMusic
 ? `${recognizedMusic.artist_name || 'Unknown artist'}${recognizedMusic.measured?.bpm ? ` · ${recognizedMusic.measured.bpm} BPM` : ''}`
 : 'Auto-detecting in the background'}
 </p>
 </div>
 <div className="relative flex items-end gap-[2px] h-3.5 shrink-0 mr-0.5">
 <span className="snap-eq-bar" style={{ animationDelay: '0ms' }} />
 <span className="snap-eq-bar" style={{ animationDelay: '140ms' }} />
 <span className="snap-eq-bar" style={{ animationDelay: '280ms' }} />
 <span className="snap-eq-bar" style={{ animationDelay: '420ms' }} />
 </div>
 {recognizedMusic && (
 <button
 onClick={(e) => { e.stopPropagation(); setRecognizedMusic(null); }}
 className="relative p-1 -mr-0.5 rounded-full text-white/50 hover:text-white transition shrink-0"
 aria-label="Dismiss track"
 >
 <X className="w-3 h-3" />
 </button>
 )}
 </div>
 )}
 </div>

 {/* Right-side vertical TikTok action stack */}
 <div
 className="absolute z-20 flex flex-col items-center gap-3.5"
 style={{
 right: 12,
 bottom: 52
 }}
 >
 <button
 onClick={e => {
 e.stopPropagation();
 handleSingleLikeClick();
 }}
 className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform tm-no-shadow"
 aria-label={isLiked ? 'Unlike' : 'Like'}
 >
 <div className={likePop ? 'snap-like-pop' : ''}>
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 28,
 height: 28,
 filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.5))'
 }}
 fill={isLiked ? '#ef4444' : '#fff'}
 stroke={isLiked ? '#ef4444' : 'none'}
 >
 <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
 </svg>
 </div>
 <span
 className={cn("text-white text-[11px] font-bold leading-none", cntPop ? 'snap-cnt-pop' : '')}
 style={{ textShadow: '0 1px 3px rgba(0,0,0,.6)' }}
 >
 {fmtSnapCount((currentSnap?.likes || []).length)}
 </span>
 </button>
 <button
 onClick={e => {
 e.stopPropagation();
 onOpenComments?.(currentSnap);
 }}
 className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform tm-no-shadow"
 aria-label="Comments"
 >
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 27,
 height: 27,
 fill: '#fff',
 filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.5))'
 }}
 >
 <path d="M20.25 8.511c.884.284 1.5 1.128 1.5 2.097v4.286c0 1.136-.847 2.1-1.98 2.193-.34.027-.68.052-1.02.072v3.091l-3-3c-1.354 0-2.694-.055-4.02-.163a2.115 2.115 0 01-.825-.242m9.345-8.334a2.126 2.126 0 00-.476-.095 48.64 48.64 0 00-8.048 0c-1.131.094-1.976 1.057-1.976 2.192v4.286c0 .837.46 1.58 1.155 1.951m9.345-8.334V6.637c0-1.621-1.152-3.026-2.76-3.235A48.455 48.455 0 0011.25 3c-2.115 0-4.198.137-6.24.402-1.608.209-2.76 1.614-2.76 3.235v6.226c0 1.621 1.152 3.026 2.76 3.235.577.075 1.157.14 1.74.194V21l4.155-4.155" />
 </svg>
 <span
 className="text-white text-[11px] font-bold leading-none"
 style={{ textShadow: '0 1px 3px rgba(0,0,0,.6)' }}
 >
 {fmtSnapCount((currentSnap?.comments || []).length)}
 </span>
 </button>
 <button
 onClick={e => {
 e.stopPropagation();
 handleShareClick();
 }}
 className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform tm-no-shadow"
 aria-label="Share"
 >
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 26,
 height: 26,
 fill: 'none',
 stroke: '#fff',
 strokeWidth: 2,
 filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.5))'
 }}
 >
 <path strokeLinecap="round" strokeLinejoin="round" d="M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z" />
 </svg>
 <span className="text-white text-[10px] font-bold leading-none">Share</span>
 </button>
 <button
 onClick={toggleSaveSnap}
 className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform tm-no-shadow"
 aria-label={isSavedSnap ? 'Unsave' : 'Save'}
 >
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 26,
 height: 26,
 fill: isSavedSnap ? '#3ecf8e' : '#fff',
 stroke: isSavedSnap ? '#3ecf8e' : '#fff',
 strokeWidth: isSavedSnap ? 0 : 1.5,
 filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.5))'
 }}
 >
 <path d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
 </svg>
 <span className="text-white text-[10px] font-bold leading-none">{isSavedSnap ? 'Saved' : 'Save'}</span>
 </button>
 <button
 onClick={e => {
 e.stopPropagation();
 if (!username) { window.showAuthPrompt?.('Log in to send gifts'); return; }
 onGift?.(currentSnap);
 }}
 className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform tm-no-shadow"
 aria-label="Gift Mobcoins"
 >
 <svg
 viewBox="0 0 24 24"
 style={{
 width: 25,
 height: 25,
 fill: '#fcd34d',
 filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.5))'
 }}
 >
 <path d="M9.375 3a1.875 1.875 0 0 0 0 3.75h1.875v4.5H3.375A1.875 1.875 0 0 1 1.5 9.375v-.75c0-1.036.84-1.875 1.875-1.875h3.193A3.375 3.375 0 0 1 12 2.753a3.375 3.375 0 0 1 5.432 3.997h3.943c1.035 0 1.875.84 1.875 1.875v.75c0 1.036-.84 1.875-1.875 1.875H12.75v-4.5h1.875a1.875 1.875 0 1 0-1.875-1.875V6.75h-1.5V4.875C11.25 3.839 10.41 3 9.375 3ZM11.25 12.75H3v6.75a2.25 2.25 0 0 0 2.25 2.25h6v-9ZM12.75 12.75v9h6.75a2.25 2.25 0 0 0 2.25-2.25v-6.75h-9Z" />
 </svg>
 </button>
 {/* Author circular disc at bottom of stack (matches reference photo) */}
 <button
 onClick={e => { e.stopPropagation(); onProfileClick?.(currentSnap?.username); }}
 className="w-8 h-8 rounded-full overflow-hidden border-2 border-white active:scale-90 transition-transform"
 title={`@${currentSnap?.username}`}
 >
 <img src={profileInfo?.profile_pic || DEFAULT_AVATAR} alt="" className="w-full h-full object-cover" />
 </button>
 </div>

 {/* Bottom Player Bar: Play/Pause + Scrubber + Mute + Fullscreen */}
 <div
 className="absolute inset-x-0 bottom-0 z-20 px-4 pb-3 pt-1 flex items-center gap-2.5 text-white"
 onClick={e => e.stopPropagation()}
 >
 <button onClick={togglePlayPause} className="p-0.5 hover:opacity-80 transition tm-no-shadow" aria-label={isPlaying ? 'Pause' : 'Play'}>
 {isPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
 </button>
 <div className="flex-1 h-1 bg-white/30 rounded-full overflow-hidden">
 <div
 className="h-full bg-white rounded-full"
 style={{ width: `${progressPercent}%`, transition: 'width .1s linear' }}
 />
 </div>
 <button onClick={() => setIsMuted(m => !m)} className="p-0.5 hover:opacity-80 transition tm-no-shadow" aria-label={isMuted ? 'Unmute' : 'Mute'}>
 {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
 </button>
 <button
 onClick={() => {
 const el = containerRef.current;
 if (!el) return;
 if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
 else el.requestFullscreen?.().catch(() => {});
 }}
 className="p-0.5 hover:opacity-80 transition tm-no-shadow"
 aria-label="Fullscreen"
 >
 <Maximize2 className="w-3.5 h-3.5" />
 </button>
 </div>

 <SnapOptionsMenu
 open={menuOpen}
 onClose={() => setMenuOpen(false)}
 snap={currentSnap}
 profileInfo={profileInfo}
 username={username}
 isSaved={isSavedSnap}
 onToggleSave={toggleSaveSnap}
 onShare={handleShareClick}
 onGift={() => onGift?.(currentSnap)}
 onNegativeSignal={onNegativeSignal}
 />
 </div>
 );
}

// Snap options menu — desktop modal, mobile bottom sheet (mirrors the feed's ⋯ menu)
function SnapOptionsMenu({ open, onClose, snap, profileInfo, username, isSaved, onToggleSave, onShare, onGift, onNegativeSignal }) {
 useEffect(() => {
 if (!open) return;
 const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
 window.addEventListener('keydown', onKey);
 return () => window.removeEventListener('keydown', onKey);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [open]);

 if (!open || !snap) return null;

 const snapUrl = `${window.location.origin}/snaps/${snap.id}`;
 const mediaUrl = snap.video || snap.poster || snap.thumbnail;
 const isOwn = username && snap.username === username;

 async function copyLink(e) {
 e?.stopPropagation?.();
 try {
 await navigator.clipboard.writeText(snapUrl);
 window.showNotification?.({ title: 'Link copied', message: 'Snap link copied to clipboard.', type: 'success' });
 } catch {}
 onClose?.();
 }

 async function download(e) {
 e?.stopPropagation?.();
 if (!mediaUrl) return;
 try {
 const res = await fetch(mediaUrl);
 const blob = await res.blob();
 const ext = (blob.type.split('/')[1] || 'mp4').replace('quicktime', 'mov').split(';')[0];
 const a = document.createElement('a');
 a.href = URL.createObjectURL(blob);
 a.download = `textmob-snap-${snap.id}.${ext}`;
 document.body.appendChild(a);
 a.click();
 a.remove();
 setTimeout(() => URL.revokeObjectURL(a.href), 2000);
 } catch {
 window.open(mediaUrl, '_blank');
 }
 onClose?.();
 }

 function act(e, action) {
 e?.stopPropagation?.();
 action?.();
 }

 const items = [
 { key: 'save', label: isSaved ? 'Unsave snap' : 'Save snap', icon: Bookmark, iconFill: isSaved, onClick: () => { onToggleSave?.(); onClose?.(); } },
 { key: 'share', label: 'Share snap', icon: Share2, onClick: () => { onClose?.(); onShare?.(); } },
 { key: 'copy', label: 'Copy link', icon: Link2, onClick: copyLink },
 ...(mediaUrl ? [{ key: 'download', label: 'Download', icon: Download, onClick: download }] : []),
 ...(!isOwn ? [{ key: 'gift', label: 'Gift Mobcoins', icon: Gift, gold: true, onClick: () => { onClose?.(); onGift?.(); } }] : []),
 ...(onNegativeSignal ? [
 { key: 'divider-1', divider: true },
 { key: 'not_interested', label: 'Not interested', icon: EyeOff, muted: true, onClick: () => { onClose?.(); onNegativeSignal?.(snap.id, 'not_interested'); window.showNotification?.({ title: 'Got it', message: "You'll see fewer snaps like this.", type: 'info' }); } },
 { key: 'report', label: 'Report', icon: Flag, danger: true, onClick: () => { onClose?.(); onNegativeSignal?.(snap.id, 'report'); window.showNotification?.({ title: 'Reported', message: 'Thanks — our team will review this snap.', type: 'success' }); } },
 ] : []),
 ];

 function renderItems(sheet) {
 return items.map((item) => {
 if (item.divider) return <div key={item.key} className="border-t border-gray-100 my-1.5 mx-4" />;
 const Icon = item.icon;
 return (
 <button
 key={item.key}
 onClick={(e) => act(e, item.onClick)}
 className={cn(
 'flex items-center gap-3.5 w-full text-left px-5 transition active:bg-gray-50',
 sheet ? 'py-3.5 text-[15px]' : 'py-3 text-sm hover:bg-gray-50',
 item.danger ? 'text-red-500' : item.muted ? 'text-gray-500' : item.gold ? 'text-amber-600' : 'text-gray-800'
 )}
 >
 <Icon className={cn('w-[18px] h-[18px] shrink-0', item.iconFill ? 'fill-current' : '')} strokeWidth={item.iconFill ? 0 : 2} />
 <span className="font-semibold">{item.label}</span>
 </button>
 );
 });
 }

 const header = (
 <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-gray-100">
 <div className="flex items-center gap-2.5 min-w-0">
 {profileInfo?.profile_pic ? (
 <img src={profileInfo.profile_pic} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
 ) : (
 <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0" style={{ background: mi(snap.username) }}>
 {(snap.username || '?').slice(0, 2).toUpperCase()}
 </div>
 )}
 <div className="min-w-0">
 <p className="text-sm font-bold text-gray-900 truncate">@{snap.username}</p>
 <p className="text-[11px] text-gray-500 truncate">Snap options</p>
 </div>
 </div>
 <button onClick={onClose} className="p-1.5 rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition shrink-0" aria-label="Close menu">
 <X className="w-4 h-4" />
 </button>
 </div>
 );

 return createPortal(
 <div className="fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-label="Snap options">
 <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" style={{ animation: 'tmSnapBackdropIn .18s ease-out' }} onClick={onClose} />

 {/* Mobile: bottom sheet */}
 <div
 className="md:hidden absolute inset-x-0 bottom-0 bg-white rounded-t-3xl overflow-hidden shadow-2xl"
 style={{ animation: 'tmSnapSheetUp .28s cubic-bezier(.22,.68,0,1)' }}
 onClick={(e) => e.stopPropagation()}
 >
 <div className="w-10 h-1 rounded-full bg-gray-300 mx-auto mt-3" />
 {header}
 <div className="py-2 pb-safe">{renderItems(true)}</div>
 </div>

 {/* Desktop: centered modal */}
 <div className="hidden md:flex absolute inset-0 items-center justify-center p-4" onClick={onClose}>
 <div
 className="w-[380px] max-w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
 style={{ animation: 'tmSnapModalIn .2s cubic-bezier(.22,.68,0,1)' }}
 onClick={(e) => e.stopPropagation()}
 >
 {header}
 <div className="py-1.5">{renderItems(false)}</div>
 </div>
 </div>
 </div>,
 document.body
 );
}

// Snaps vertical carousel component
function SnapsCarousel({ snaps: initialSnaps, startIndex = 0, onClose, username, onLike, onCreateSnap, onLoadMore, onSnapViewed, embedded = false }) {
 let [s, c] = useState(startIndex);
 let [l, u] = useState(null);
 let [giftTarget, setGiftTarget] = useState(null);
 let [d, f] = useState(initialSnaps);
 let [searchOpen, setSearchOpen] = useState(false);
 let [searchQuery, setSearchQuery] = useState('');
 let [searchResults, setSearchResults] = useState([]);
 let [searchLoading, setSearchLoading] = useState(false);
 let searchInputRef = useRef(null);
 let p = useRef(null);
 let m = useRef({ y: 0, t: 0 });

 function handleIndexChange(newIndex) {
 c(newIndex);
 if (d[newIndex]) {
 onSnapViewed?.([d[newIndex].id]);
 // Update URL to /snaps/:id for shareable links (Facebook-style)
 var snapId = d[newIndex].id;
 if (window.history && window.location.pathname !== '/snaps/' + snapId) {
 window.history.replaceState(null, '', '/snaps/' + snapId);
 }
 }
 }

 function handleOpenGift(snapObj) {
 if (!snapObj) return;
 setGiftTarget(d.find(item => item.id === snapObj.id) || snapObj);
 }

 function handleNegativeSnap(snapId, signalType) {
 if (!snapId) return;
 apiFetch('/negative-signal', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ username, postId: snapId, signalType, contentType: 'snap' })
 }).catch(() => {});
 const remaining = d.filter(item => String(item.id) !== String(snapId));
 f(remaining);
 if (s > remaining.length - 1) c(Math.max(0, remaining.length - 1));
 }

 useEffect(() => {
 f(initialSnaps);
 }, [initialSnaps]);

 useEffect(() => {
 if (s >= d.length - 2 && d.length > 0) {
 onLoadMore?.();
 }
 }, [s, d.length]);

 useEffect(() => {
 let keyHandler = e => {
 if (l) return;
 const tag = document.activeElement?.tagName;
 if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
 if (e.key === 'ArrowDown' && s < d.length - 1) {
 e.preventDefault();
 handleIndexChange(s + 1);
 } else if (e.key === 'ArrowUp' && s > 0) {
 e.preventDefault();
 handleIndexChange(s - 1);
 } else if (e.key === ' ') {
 e.preventDefault();
 const vid = p.current?.querySelector('video');
 if (vid) { if (vid.paused) vid.play().catch(() => {}); else vid.pause(); }
 } else if (e.key === 'm' || e.key === 'M') {
 const vid = p.current?.querySelector('video');
 if (vid) vid.muted = !vid.muted;
 } else if (e.key === 'Escape') {
 onClose?.();
 }
 };
 window.addEventListener('keydown', keyHandler);
 return () => window.removeEventListener('keydown', keyHandler);
 }, [s, d.length, l]);

 useEffect(() => {
 let container = p.current;
 if (!container) return;
 let lastWheelTime = 0;
 let wheelHandler = e => {
 if (l) return;
 e.preventDefault();
 let now = Date.now();
 if (!(now - lastWheelTime < 550)) {
 lastWheelTime = now;
 if (e.deltaY > 0 && s < d.length - 1) {
 handleIndexChange(s + 1);
 } else if (e.deltaY < 0 && s > 0) {
 handleIndexChange(s - 1);
 }
 }
 };
 container.addEventListener('wheel', wheelHandler, { passive: false });
 return () => container.removeEventListener('wheel', wheelHandler);
 }, [s, d.length, l]);

 function handleTouchStart(e) {
 if (!l) {
 m.current = {
 y: e.touches[0].clientY,
 t: Date.now()
 };
 }
 }

 function handleTouchEnd(e) {
 if (l) return;
 let deltaY = m.current.y - e.changedTouches[0].clientY;
 let velocity = Math.abs(deltaY) / Math.max(1, Date.now() - m.current.t);
 if (Math.abs(deltaY) > 55 || velocity > 0.4) {
 if (deltaY > 0 && s < d.length - 1) {
 handleIndexChange(s + 1);
 } else if (deltaY < 0 && s > 0) {
 handleIndexChange(s - 1);
 }
 }
 }

 useEffect(() => {
 if (embedded) return;
 document.body.style.overflow = 'hidden';
 return () => {
 document.body.style.overflow = '';
 };
 }, [embedded]);

 // Search with debounce
 useEffect(() => {
 if (!searchQuery.trim()) { setSearchResults([]); return; }
 let active = true;
 setSearchLoading(true);
 let timer = setTimeout(async () => {
 try {
  let res = await apiFetch(`/snaps-search?query=${encodeURIComponent(searchQuery.trim())}&limit=24`);
 if (active && res.ok) {
 let data = await res.json();
 setSearchResults(data.snaps || []);
 }
 } catch {} finally {
 if (active) setSearchLoading(false);
 }
 }, 300);
 return () => { active = false; clearTimeout(timer); };
 }, [searchQuery]);

 function handleOpenComments(snapObj) {
 u(d.find(item => item.id === snapObj.id) || snapObj);
 }

 function handleAddComment(text) {
 if (!l) return;
 let commentObj = {
 username: username,
 text: text,
 createdAt: Date.now()
 };
 f(list => list.map(snap => snap.id === l.id ? {
 ...snap,
 comments: [...(snap.comments || []), commentObj]
 } : snap));
 u(snap => ({
 ...snap,
 comments: [...(snap.comments || []), commentObj]
 }));
 apiFetch('/add-comment', {
 method: 'POST',
 headers: {
 'Content-Type': 'application/json'
 },
 body: JSON.stringify({
 postId: l.id,
 username: username,
 comment: text
 })
 }).catch(() => {});
 }

 let b = Math.max(0, s - 2);
 let x = Math.min(d.length - 1, s + 2);

 return (
 <div className={embedded ? 'relative w-full h-[calc(100dvh-140px)] md:h-[calc(100vh-84px)] flex items-center justify-center px-3 py-1 bg-transparent' : 'fixed inset-0 z-50 tm-canvas'}>
 <div className="h-full w-full flex items-center justify-center gap-4">
 <div
 ref={p}
 className={cn(
   'relative overflow-hidden bg-slate-950 border border-gray-300/60 dark:border-white/15',
   embedded
     ? 'w-full max-w-[400px] aspect-[9/16] max-h-[calc(100dvh-156px)] md:max-h-[calc(100vh-116px)] rounded-[28px]'
     : 'w-full md:max-w-[400px] h-full md:aspect-[9/16] md:max-h-[calc(100vh-48px)] md:rounded-[28px]'
 )}
 onTouchStart={handleTouchStart}
 onTouchEnd={handleTouchEnd}
 >
 <div
 className="absolute inset-0 transition-transform duration-[200ms] cubic-bezier(.22,.68,0,1)"
 style={{ transform: `translateY(-${s * 100}%)` }}
 >
 {d.map((snap, index) => (
 <div
 className="absolute w-full h-full"
 style={{ top: `${index * 100}%` }}
 key={snap.id}
 >
 {index >= b && index <= x ? (
 <SnapItem
 snap={snap}
 username={username}
 isActive={index === s && !l && !searchOpen}
 onLike={onLike}
 onProfileClick={target => Lexum.navigate(`/@${target}`)}
 onOpenComments={handleOpenComments}
 onGift={handleOpenGift}
 onNegativeSignal={handleNegativeSnap}
 />
 ) : (
 <div className="w-full h-full bg-slate-950" />
 )}
 </div>
 ))}
 </div>
 {!embedded && (
 <div className="absolute top-0 left-0 right-0 z-30 pointer-events-none">
 <div className="flex items-center justify-between px-3 pt-4 pb-1">
 <a
 href="/"
 data-lexum
 className="pointer-events-auto text-lg md:text-2xl font-black tracking-tight select-none"
 style={{ color: 'dodgerblue' }}
 >
 textmob
 </a>
 <div className="flex items-center gap-2.5 ml-auto">
 <button
 onClick={() => window.dispatchEvent(new CustomEvent('open-search-modal'))}
 className="pointer-events-auto w-9 h-9 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center text-white"
 aria-label="Search snaps"
 >
 <svg viewBox="0 0 24 24" style={{ width: 18, height: 18, fill: 'none', stroke: '#fff', strokeWidth: 2.5 }}>
 <circle cx="11" cy="11" r="7" /><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35" />
 </svg>
 </button>
 <button
 onClick={() => onCreateSnap?.()}
 className="pointer-events-auto flex items-center gap-1.5 bg-black/45 backdrop-blur-md border border-white/15 rounded-full px-3.5 py-1.5 text-white text-xs font-bold"
 aria-label="Create Snap"
 >
 <Plus className="w-4 h-4" />
 <span>Create</span>
 </button>
 </div>
 </div>
 </div>
 )}
 </div>

 {/* Desktop Controls & Up Next Rail (frosted, zero shadows) */}
 <div className="hidden md:flex flex-col justify-center gap-4 w-56 py-4">
 <div className="flex items-center gap-2">
 <button
 onClick={() => onCreateSnap?.()}
 className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold active:scale-95 transition tm-no-shadow"
 >
 <Plus className="w-4 h-4" />
 <span>Create Snap</span>
 </button>
 </div>
 <div className="flex items-center gap-2">
 <button
 onClick={() => s > 0 && handleIndexChange(s - 1)}
 disabled={s <= 0}
 className="w-10 h-10 rounded-full tm-glass border border-gray-200/70 dark:border-white/10 flex items-center justify-center text-gray-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/20 disabled:opacity-30 active:scale-90 transition tm-no-shadow"
 aria-label="Previous snap"
 >
 <ChevronUp className="w-5 h-5" />
 </button>
 <button
 onClick={() => s < d.length - 1 && handleIndexChange(s + 1)}
 disabled={s >= d.length - 1}
 className="w-10 h-10 rounded-full tm-glass border border-gray-200/70 dark:border-white/10 flex items-center justify-center text-gray-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/20 disabled:opacity-30 active:scale-90 transition tm-no-shadow"
 aria-label="Next snap"
 >
 <ChevronDown className="w-5 h-5" />
 </button>
 <span className="text-xs font-bold text-gray-500 dark:text-slate-400 ml-1">{s + 1} / {d.length}</span>
 </div>
 <div className="tm-glass-card rounded-2xl p-3 space-y-2.5">
 <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Up next</p>
 {d.slice(s + 1, s + 4).map((snap, index) => (
 <div
 className="cursor-pointer flex items-center gap-2.5 opacity-80 hover:opacity-100 transition-opacity"
 onClick={() => handleIndexChange(s + 1 + index)}
 key={snap.id}
 >
 <div className="w-9 h-12 rounded-xl bg-slate-900 overflow-hidden shrink-0">
 {snap.thumbnail || snap.poster ? (
 <img src={snap.thumbnail || snap.poster} className="w-full h-full object-cover" alt="" />
 ) : (
 <div className="w-full h-full flex items-center justify-center text-white/40"><Play className="w-3.5 h-3.5" /></div>
 )}
 </div>
 <div className="min-w-0 flex-1">
 <p className="text-xs font-bold text-gray-900 dark:text-slate-100 truncate flex items-center gap-1">
 @{snap.username}
 {snap.verified === true && <VerifiedBadge className="w-3 h-3" />}
 </p>
 <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate mt-0.5">{snap.text || 'Watch snap'}</p>
 </div>
 </div>
 ))}
 </div>
 </div>
 </div>
 {searchOpen && (
 <div className="fixed inset-0 z-[100] bg-black flex flex-col">
 <div className="flex items-center gap-3 px-3 pt-12 pb-2">
 <button onClick={() => { setSearchOpen(false); setSearchQuery(''); setSearchResults([]); }} style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(255,255,255,.1)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
 <svg viewBox="0 0 24 24" style={{ width: 18, height: 18, fill: 'none', stroke: '#fff', strokeWidth: 2.5 }}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
 </button>
 <div className="flex-1 flex items-center gap-2 bg-white/10 rounded-lg px-4 py-3 border border-white/15">
 <svg viewBox="0 0 24 24" style={{ width: 18, height: 18, fill: 'none', stroke: 'rgba(255,255,255,.4)', strokeWidth: 2.5, flexShrink: 0 }}>
 <circle cx="11" cy="11" r="7" /><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35" />
 </svg>
 <input
 ref={searchInputRef}
 value={searchQuery}
 onChange={e => setSearchQuery(e.target.value)}
 placeholder="Search snaps…"
 style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', color: '#fff', fontSize: 15 }}
 autoComplete="off"
 />
 {searchQuery && (
 <button onClick={() => { setSearchQuery(''); setSearchResults([]); }} style={{ width: 22, height: 22, borderRadius: '50%', background: 'rgba(255,255,255,.15)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
 <svg viewBox="0 0 24 24" style={{ width: 12, height: 12, fill: 'none', stroke: '#fff', strokeWidth: 3 }}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
 </button>
 )}
 </div>
 </div>
 <div className="flex-1 overflow-y-auto px-1 pt-2">
 {!searchQuery.trim() && (
 <div className="flex flex-col items-center justify-center pt-24 text-center px-6">
 <div style={{ width: 64, height: 64, borderRadius: 12, background: 'rgba(43, 62, 232,.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
 <svg viewBox="0 0 24 24" style={{ width: 28, height: 28, fill: 'none', stroke: '#6E7CF7', strokeWidth: 1.5 }}>
 <circle cx="11" cy="11" r="7" /><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35" />
 </svg>
 </div>
 <p style={{ color: 'rgba(255,255,255,.6)', fontSize: 15, fontWeight: 600 }}>Discover snaps</p>
 <p style={{ color: 'rgba(255,255,255,.3)', fontSize: 13, marginTop: 6 }}>Search by caption or hashtag</p>
 </div>
 )}
 {searchLoading && (
 <div className="grid grid-cols-3 gap-1.5 px-1">
 {[1,2,3,4,5,6].map(i => <div key={i} style={{ aspectRatio: '3/4', background: 'rgba(255,255,255,.04)', borderRadius: 12 }} className="animate-pulse" />)}
 </div>
 )}
 {!searchLoading && searchResults.length > 0 && (
 <div className="grid grid-cols-3 gap-1.5 px-1 pb-4">
 {searchResults.map(snap => (
 <div
 key={snap.id}
  onClick={() => {
  setSearchOpen(false);
  setSearchQuery('');
  setSearchResults([]);
  let idx = d.findIndex(item => String(item.id) === String(snap.id));
  if (idx >= 0) { handleIndexChange(idx); }
  else {
    let newSnap = { ...snap, likes: Array.isArray(snap.likes) ? snap.likes : [], comments: Array.isArray(snap.comments) ? snap.comments : [] };
    f(prev => [newSnap, ...prev]);
    c(0);
    onSnapViewed?.([newSnap.id]);
    if (window.history && window.location.pathname !== '/snaps/' + newSnap.id) {
      window.history.replaceState(null, '', '/snaps/' + newSnap.id);
    }
  }
  }}
 style={{ borderRadius: 12, overflow: 'hidden', cursor: 'pointer', position: 'relative' }}
 >
 {snap.media?.[0] ? (
 <div style={{ position: 'relative' }}>
 <video src={snap.media[0]} style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover', display: 'block', background: '#111' }} muted preload="metadata" />
 <div style={{ position: 'absolute', top: 6, left: 6, background: 'rgba(0,0,0,.7)', borderRadius: 6, padding: '2px 6px', display: 'flex', alignItems: 'center', gap: 3 }}>
 <svg viewBox="0 0 24 24" style={{ width: 11, height: 11, fill: 'none', stroke: '#fff', strokeWidth: 2 }}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" /></svg>
 <span style={{ color: '#fff', fontSize: 9, fontWeight: 700 }}>HD</span>
 </div>
 <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'linear-gradient(transparent, rgba(0,0,0,.85))', padding: '32px 8px 8px' }}>
  <p style={{ color: '#fff', fontSize: 10, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>@{snap.username}</p>
  {(snap.verified === true) && <svg viewBox="0 0 24 24" style={{ width: 11, height: 11, fill: '#4555F2', flexShrink: 0 }}><path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>}
  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3 }}>
  <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
  <svg viewBox="0 0 24 24" style={{ width: 11, height: 11, fill: '#fff' }}><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" /></svg>
  <span style={{ color: '#fff', fontSize: 10, fontWeight: 700 }}>{(snap.likes || []).length}</span>
  </div>
  <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
  <svg viewBox="0 0 24 24" style={{ width: 11, height: 11, fill: '#fff' }}><path d="M20.25 8.511c.884.284 1.5 1.128 1.5 2.097v4.286c0 1.136-.847 2.1-1.98 2.193-.34.027-.68.052-1.02.072v3.091l-3-3c-1.354 0-2.694-.055-4.02-.163a2.115 2.115 0 01-.825-.242m9.345-8.334a2.126 2.126 0 00-.476-.095 48.64 48.64 0 00-8.048 0c-1.131.094-1.976 1.057-1.976 2.192v4.286c0 .837.46 1.58 1.155 1.951m9.345-8.334V6.637c0-1.621-1.152-3.026-2.76-3.235A48.455 48.455 0 0011.25 3c-2.115 0-4.198.137-6.24.402-1.608.209-2.76 1.614-2.76 3.235v6.226c0 1.621 1.152 3.026 2.76 3.235.577.075 1.157.14 1.74.194V21l4.155-4.155" /></svg>
  <span style={{ color: '#fff', fontSize: 10, fontWeight: 700 }}>{(snap.comments || []).length}</span>
  </div>
  </div>
 </div>
 </div>
 ) : (
 <div style={{ width: '100%', aspectRatio: '3/4', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#111' }}>
 <svg viewBox="0 0 24 24" style={{ width: 20, height: 20, fill: 'rgba(255,255,255,.15)' }}><path d="M8 5v14l11-7z" /></svg>
 </div>
 )}
 </div>
 ))}
 </div>
 )}
 {!searchLoading && searchQuery.trim() && searchResults.length === 0 && (
 <div className="flex flex-col items-center justify-center pt-24 text-center px-6">
 <div style={{ width: 56, height: 56, borderRadius: 12, background: 'rgba(255,255,255,.05)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
 <svg viewBox="0 0 24 24" style={{ width: 24, height: 24, fill: 'none', stroke: 'rgba(255,255,255,.2)', strokeWidth: 1.5 }}><circle cx="11" cy="11" r="7" /><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35" /></svg>
 </div>
 <p style={{ color: 'rgba(255,255,255,.4)', fontSize: 14, fontWeight: 600 }}>No results for "{searchQuery}"</p>
 <p style={{ color: 'rgba(255,255,255,.2)', fontSize: 13, marginTop: 4 }}>Try a different search term</p>
 </div>
 )}
 </div>
 </div>
 )}
 {l && (
 <CommentsPanel
 snap={l}
 username={username}
 onClose={() => u(null)}
 onAddComment={handleAddComment}
 />
 )}
 {giftTarget && (
 <GiftCoinsModal
 open={!!giftTarget}
 onClose={() => setGiftTarget(null)}
 recipientUsername={giftTarget.username}
 postId={giftTarget.id}
 />
 )}
 </div>
 );
}

// Main exported SnapsContent Component
export default function SnapsContent({ startSnapId, embedded = false, feedMode = 'foryou', refreshKey = 0, createSnapRequest = 0 }) {
 let [snaps, setSnaps] = useState([]);
 let [snapPage, setSnapPage] = useState(1);
 let [hasMoreSnaps, setHasMoreSnaps] = useState(true);
 let [loading, setLoading] = useState(true);
 let [errorMsg, setErrorMsg] = useState('');
 let [isCreatorOpen, setIsCreatorOpen] = useState(false);
 let [startIndex, setStartIndex] = useState(0);
 let currentUser = localStorage.getItem('currentUser') || '';

 useEffect(() => {
 if (!createSnapRequest) return;
 if (!currentUser) {
 if (window.showAuthPrompt) window.showAuthPrompt('Log in to create snaps');
 return;
 }
 setIsCreatorOpen(true);
 }, [createSnapRequest, currentUser]);

 // Seen-posts tracking (localStorage)
 const SEEN_KEY = '__tmob_viewed_ids';
 function getSeenIds() {
 try { let e = localStorage.getItem(SEEN_KEY); return new Set(e ? JSON.parse(e) : []); } catch { return new Set(); }
 }
 function markSeen(ids) {
 try { let s = getSeenIds(); ids.forEach(id => s.add(String(id))); let arr = Array.from(s); localStorage.setItem(SEEN_KEY, JSON.stringify(arr.slice(-1000))); } catch {}
 }
 function getSeenParam() {
 try { return Array.from(getSeenIds()).join(','); } catch { return ''; }
 }

 useEffect(() => {
 if (!startSnapId) {
 setLoading(true);
 loadSnaps(1);
 } else {
 loadFeedAroundSnap(startSnapId);
 }
 }, [currentUser, startSnapId, feedMode, refreshKey]);

 async function loadFeedAroundSnap(snapId) {
 try {
 // Fetch the target snap directly
 let res = await apiFetch(`/get-snap/${encodeURIComponent(snapId)}`);
 if (!res.ok) {
 setErrorMsg('Snap not found');
 setLoading(false);
 return;
 }
 let targetSnap = await res.json();
 targetSnap.likes = Array.isArray(targetSnap.likes) ? targetSnap.likes : [];
 targetSnap.comments = Array.isArray(targetSnap.comments) ? targetSnap.comments : [];

 // Load feed
 let seen = getSeenParam();
 let feedRes = await apiFetch('/snaps-feed', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 username: currentUser || undefined,
 page: 1,
 limit: 10,
 seenIds: seen || undefined,
 }),
 });
 let feedData = await feedRes.json();
 let feedList = (feedData.snaps || []).map(snap => ({
 ...snap,
 likes: Array.isArray(snap.likes) ? snap.likes : [],
 comments: Array.isArray(snap.comments) ? snap.comments : []
 }));

 // Check if target snap is already in the feed
 let idx = feedList.findIndex(s => String(s.id) === String(snapId));
 if (idx === -1) {
 feedList = [targetSnap, ...feedList];
 idx = 0;
 }

 setSnaps(feedList);
 setStartIndex(idx);
 setHasMoreSnaps(feedData.hasMore !== false);
 setSnapPage(1);
 markSeen([snapId]);
 setLoading(false);
 } catch (err) {
 setErrorMsg(String(err));
 setLoading(false);
 }
 }

 // Inject CSS styles for animations
 useEffect(() => {
 if (document.getElementById('snap-styles')) return;
 let style = document.createElement('style');
 style.id = 'snap-styles';
 style.textContent = `
 @keyframes snapHeartBurst {
 0% { opacity:1; transform:translate(-50%,-50%) scale(.3) rotate(-15deg); }
 25% { opacity:1; transform:translate(-50%,-60%) scale(1.4) rotate(8deg); }
 50% { opacity:.9; transform:translate(-50%,-80%) scale(1.15) rotate(-3deg); }
 100% { opacity:0; transform:translate(-50%,-120%) scale(.8) rotate(2deg); }
 }
 @keyframes snapHeartFloat {
 0% { opacity:0; transform:translateY(0) scale(0) rotate(0deg); }
 15% { opacity:1; transform:translateY(-10px) scale(1.1) rotate(-8deg); }
 50% { opacity:1; transform:translateY(-30px) scale(1) rotate(5deg); }
 100% { opacity:0; transform:translateY(-60px) scale(.6) rotate(15deg); }
 }
 @keyframes snapLikePop {
 0% { transform:scale(1); }
 30% { transform:scale(1.6); }
 60% { transform:scale(.85); }
 100% { transform:scale(1); }
 }
 @keyframes snapCountPop {
 0% { transform:translateY(0) scale(1); }
 40% { transform:translateY(-6px) scale(1.3); }
 100% { transform:translateY(0) scale(1); }
 }
 @keyframes snapSlideUp {
 from { transform:translateY(100%); }
 to { transform:translateY(0); }
 }
 @keyframes snapFadeIn {
 from { opacity:0; }
 to { opacity:1; }
 }
 @keyframes snapPauseFade {
 0% { opacity:1; transform:scale(1); }
 60% { opacity:.8; transform:scale(1.1); }
 100% { opacity:0; transform:scale(1.2); }
 }
 @keyframes snapSlideIn {
 from { opacity:0.3; transform:translateY(15px) scale(0.97); }
 to { opacity:1; transform:translateY(0) scale(1); }
 }
 .snap-heart { animation: snapHeartBurst .75s cubic-bezier(.22,.68,0,1) forwards; }
 .snap-heart-fl { animation: snapHeartFloat .6s cubic-bezier(.25,.46,.45,.94) forwards; }
 .snap-like-pop { animation: snapLikePop .3s cubic-bezier(.34,1.56,.64,1) forwards; }
 .snap-cnt-pop { animation: snapCountPop .22s ease forwards; }
 .snap-slide { animation: snapSlideUp .28s cubic-bezier(.32,.72,0,1) forwards; }
 .snap-fade { animation: snapFadeIn .15s ease forwards; }
 .snap-pause-ic { animation: snapPauseFade .6s ease forwards; }
 .snap-slide-in { animation: snapSlideIn .2s cubic-bezier(.22,.68,0,1) forwards; }
 .snap-noscroll::-webkit-scrollbar { display:none; }
 .snap-noscroll { -ms-overflow-style:none; scrollbar-width:none; }
 .snap-progress-ring {
 transform-origin:center;
 transform:rotate(-90deg);
 transition:stroke-dashoffset .08s linear;
 }
 `;
 document.head.appendChild(style);
 }, []);

 async function loadSnaps(pg) {
 try {
 let seen = getSeenParam();
 let res = await apiFetch('/snaps-feed', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 username: currentUser || undefined,
 page: pg,
 limit: 5,
 seenIds: seen || undefined,
 }),
 });
 let data = await res.json();
 if (data.snaps) {
 let snapList = data.snaps.map(snap => ({
 ...snap,
 likes: Array.isArray(snap.likes) ? snap.likes : [],
 comments: Array.isArray(snap.comments) ? snap.comments : []
 }));
 setSnaps(prev => {
 let prevIds = new Set(prev.map(s => s.id));
 let newSnaps = snapList.filter(s => !prevIds.has(s.id));
 return pg === 1 ? newSnaps : [...prev, ...newSnaps];
 });
 setHasMoreSnaps(data.hasMore !== false);
 setSnapPage(pg);
 }
 } catch (err) {
 setErrorMsg(String(err));
 } finally {
 setLoading(false);
 }
 }

 let handleLoadMore = async () => {
 if (!hasMoreSnaps || loading) return;
 await loadSnaps(snapPage + 1);
 };

 async function handleLike(snapId) {
 if (!currentUser) { window.showAuthPrompt?.('Log in to like snaps'); return; }
 const target = snaps.find(s => s.id === snapId);
 const wasLiked = target ? (target.likes || []).includes(currentUser) : false;
 const url = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') ? 'http://localhost:5000/like-post' : 'https://asilfcismail.onrender.com/like-post';
 try {
 const res = await fetch(url, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ postId: snapId, username: currentUser, action: wasLiked ? 'unlike' : 'like' }),
 keepalive: true
 });
 if (!res.ok) return;
 const data = await res.json();
 if (Array.isArray(data.likes)) {
 setSnaps(prev => prev.map(s => (s.id === snapId ? { ...s, likes: data.likes } : s)));
 }
 } catch {}
 }

 function handlePosted(newSnap) {
 if (newSnap?.snap) {
 setSnaps(prev => [
 {
 ...newSnap.snap,
 likes: newSnap.snap.likes || [],
 comments: newSnap.snap.comments || []
 },
 ...prev
 ]);
 }
 }

 function handleSnapViewed(ids) {
 markSeen(ids);
 }

 if (loading) {
 return (
 <>
 <div className={embedded ? 'flex flex-col items-center justify-center py-20 gap-3' : 'fixed inset-0 tm-canvas flex flex-col items-center justify-center gap-4'}>
 <div className="w-10 h-10 rounded-full border-2 border-gray-300 dark:border-white/20 border-t-brand-600 animate-spin" />
 <p className="text-xs font-semibold text-gray-500 dark:text-slate-400">Loading Snaps…</p>
 </div>
 <NewSnapModal
 isOpen={isCreatorOpen}
 onClose={() => setIsCreatorOpen(false)}
 username={currentUser}
 onPosted={handlePosted}
 />
 </>
 );
 }

 if (errorMsg) {
 return (
 <>
 <div className={embedded ? 'flex flex-col items-center justify-center py-20 gap-4 px-6' : 'fixed inset-0 tm-canvas flex flex-col items-center justify-center gap-4 px-6'}>
 <p className="text-xs text-gray-500 dark:text-slate-400 text-center">{errorMsg}</p>
 <button
 onClick={() => loadSnaps(1)}
 className="px-5 py-2 rounded-full bg-brand-600 text-white text-xs font-bold active:scale-95 transition tm-no-shadow"
 >
 Retry
 </button>
 </div>
 <NewSnapModal
 isOpen={isCreatorOpen}
 onClose={() => setIsCreatorOpen(false)}
 username={currentUser}
 onPosted={handlePosted}
 />
 </>
 );
 }

 if (snaps.length === 0) {
 return (
 <div className={embedded ? 'flex flex-col items-center justify-center py-16 gap-3 px-6 text-center' : 'fixed inset-0 tm-canvas flex flex-col items-center justify-center gap-4 px-6 text-center'}>
 <div className="w-14 h-14 rounded-2xl bg-brand-600/15 flex items-center justify-center">
 <svg viewBox="0 0 24 24" className="w-7 h-7 fill-none stroke-brand-600" strokeWidth="1.75">
 <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
 </svg>
 </div>
 <p className="text-sm font-bold text-gray-900 dark:text-slate-100">No Snaps Yet</p>
 <p className="text-xs text-gray-500 dark:text-slate-400">
 {currentUser ? 'Be the first to share a moment' : 'Log in to see snaps from people you know'}
 </p>
 {currentUser ? (
 <button
 onClick={() => setIsCreatorOpen(true)}
 className="mt-1 px-6 py-2.5 rounded-full bg-brand-600 text-white text-xs font-bold active:scale-95 transition tm-no-shadow"
 >
 ✦ Create First Snap
 </button>
 ) : (
 <button
 onClick={() => { window.Lexum?.navigate('/auth'); }}
 className="mt-1 px-6 py-2.5 rounded-full bg-brand-600 text-white text-xs font-bold active:scale-95 transition tm-no-shadow"
 >
 Log in
 </button>
 )}
 <NewSnapModal
 isOpen={isCreatorOpen}
 onClose={() => setIsCreatorOpen(false)}
 username={currentUser}
 onPosted={handlePosted}
 />
 </div>
 );
 }

 return (
 <>
 <SnapsCarousel
 snaps={snaps}
 startIndex={startIndex}
 embedded={embedded}
 onClose={() => window.history.back()}
 username={currentUser}
 onLike={handleLike}
 onCreateSnap={() => { if (!currentUser) { window.showAuthPrompt?.('Log in to create snaps'); return; } setIsCreatorOpen(true); }}
 onLoadMore={handleLoadMore}
 onSnapViewed={handleSnapViewed}
 />
 <NewSnapModal
 isOpen={isCreatorOpen}
 onClose={() => setIsCreatorOpen(false)}
 username={currentUser}
 onPosted={newSnap => {
 handlePosted(newSnap);
 setIsCreatorOpen(false);
 }}
 />
 </>
 );
}
