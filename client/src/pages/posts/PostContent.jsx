import { DEFAULT_AVATAR } from '../../utils/defaultAvatar.js';
import { useState, useEffect, useRef } from 'react';
import { apiFetch } from '../../config/api';
import { cn } from '../../utils/classNames';
import PostCard from '../../components/ui/PostCard';
import RichText from '../../components/ui/RichText';
import StickerPicker from '../../components/ui/StickerPicker';
import { withSticker } from '../../utils/stickerUtils';
import useProfileCache from '../../utils/useProfileCache';
import { VerifiedBadge } from '../../components/ui/VerifiedBadge';
import { replaceTokenAt } from '../../utils/autocomplete';

function CommentItem({ cmt, postId, postOwner, onReply, onDelete, depth = 0, followingUsernames = [], postRead = true, autoReply = '' }) {
  const profile = useProfileCache(cmt.username);
  const ciGuest = !localStorage.currentUser;
  const currentUser = localStorage.currentUser;
  const [showReplyInput, setShowReplyInput] = useState(() => !!autoReply && String(cmt.id) === String(autoReply));
  const [replyText, setReplyText] = useState('');
  const [showReplySticker, setShowReplySticker] = useState(false);
  const [replyStickerUrl, setReplyStickerUrl] = useState(null);
  const replies = cmt.replies || [];
  const [showReplies, setShowReplies] = useState(() =>
    replies.some(r => followingUsernames.includes(r.username)) ||
    (!!autoReply && replies.some(r => String(r.id) === String(autoReply)))
  );

  if (cmt.deleted && replies.length === 0) return null;

  return (
    <div className={`flex items-start gap-2.5 ${depth > 0 ? 'mt-3' : 'py-3 border-b border-gray-200/60 dark:border-white/10'}`}>
      <div className="flex flex-col items-center flex-shrink-0">
        <img
          src={profile.profile_pic || DEFAULT_AVATAR}
          alt={profile.fullname}
          className="w-8 h-8 rounded-full object-cover border border-gray-200/70 dark:border-white/15 cursor-pointer"
          onClick={() => { if (ciGuest) { window.showAuthPrompt?.('Create an account to view profiles'); return; } window.Lexum?.navigate(`/@${cmt.username}`); }}
          loading="lazy"
        />
        {showReplies && replies.length > 0 && (
          <div className="w-0.5 flex-1 min-h-[18px] bg-gray-200 dark:bg-white/15 mt-1.5 rounded-full" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <p className="text-[13.5px] font-bold text-gray-900 dark:text-slate-100 leading-tight cursor-pointer hover:underline" onClick={() => { if (ciGuest) { window.showAuthPrompt?.('Create an account to view profiles'); return; } window.Lexum?.navigate(`/@${cmt.username}`); }}>
            {profile.fullname || cmt.username}
          </p>
          {(cmt.verified === true || profile.verified === true) && <VerifiedBadge className="w-3.5 h-3.5" />}
          <span className="text-[12px] text-gray-500 dark:text-slate-400">@{cmt.username}</span>
          {cmt.deleted && <span className="text-[10px] text-gray-400 italic">[deleted]</span>}
        </div>
        {!cmt.deleted && (
          <div className="text-[14px] text-gray-800 dark:text-slate-200 leading-[19px] mt-0.5">
            <RichText html={cmt.text} />
          </div>
        )}
        {!cmt.deleted && (
          <div className="flex items-center gap-4 mt-1.5">
            {currentUser && (
              <button onClick={() => setShowReplyInput(!showReplyInput)} className="text-[11px] font-semibold text-gray-500 dark:text-slate-400 hover:text-brand-600 transition-colors">
                Reply
              </button>
            )}
            {(currentUser === cmt.username || currentUser === postOwner) && (
              <button onClick={() => onDelete(cmt.id)} className="text-[11px] font-semibold text-gray-500 dark:text-slate-400 hover:text-red-500 transition-colors">
                Delete
              </button>
            )}
            {replies.length > 0 && (
              <button
                onClick={() => setShowReplies(!showReplies)}
                className="text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer transition-colors"
              >
                {showReplies ? 'Hide' : 'View'} {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
              </button>
            )}
          </div>
        )}
        {showReplyInput && currentUser && (
          <div className="mt-2">
            <div className="relative flex items-center gap-2">
              <input
                type="text"
                value={replyText}
                onChange={e => setReplyText(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { const p = withSticker(replyText, replyStickerUrl); if (p) { onReply(cmt.id, p); setReplyText(''); setReplyStickerUrl(null); setShowReplyInput(false); } } }}
                placeholder={`Reply to @${cmt.username}…`}
                className="flex-1 bg-gray-100/90 dark:bg-white/10 rounded-full px-3.5 py-1.5 text-xs outline-none text-gray-900 dark:text-slate-100 placeholder-gray-400"
                autoFocus
              />
              <button onClick={() => setShowReplySticker(!showReplySticker)} className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 flex-shrink-0 transition-colors" title="Add sticker">
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2"><path d="M15.5 3H7a4 4 0 0 0-4 4v10a4 4 0 0 0 4 4h6l7-7V7a4 4 0 0 0-4-4Z" strokeLinejoin="round" /><path d="M13 21v-4a4 4 0 0 1 4-4h4" strokeLinejoin="round" /></svg>
              </button>
              {(replyText.trim() || replyStickerUrl) && (
                <button onClick={() => { const p = withSticker(replyText, replyStickerUrl); if (!p) return; onReply(cmt.id, p); setReplyText(''); setReplyStickerUrl(null); setShowReplyInput(false); }} className="px-3 py-1 rounded-full bg-brand-600 text-white font-bold text-[11px]">
                  Reply
                </button>
              )}
              {showReplySticker && (
                <StickerPicker
                  onSelect={(url) => { setReplyStickerUrl(url); setShowReplySticker(false); }}
                  onClose={() => setShowReplySticker(false)}
                />
              )}
            </div>
            {replyStickerUrl && (
              <div className="flex items-center gap-2 mt-1.5">
                <img src={replyStickerUrl} alt="" className="w-10 h-10 rounded-lg bg-white object-contain p-0.5 border border-gray-200" />
                <button onClick={() => setReplyStickerUrl(null)} className="text-gray-400 hover:text-gray-600" title="Remove sticker">
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" strokeLinecap="round" /></svg>
                </button>
              </div>
            )}
          </div>
        )}
        {showReplies && replies.map((r, i) => (
          <CommentItem key={r.id || i} cmt={r} postId={postId} postOwner={postOwner} onReply={onReply} onDelete={onDelete} depth={depth + 1} followingUsernames={followingUsernames} postRead={postRead} autoReply={autoReply} />
        ))}
      </div>
    </div>
  );
}

function CommentInput({ onSubmit }) {
  const [text, setText] = useState('');
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [stickerUrl, setStickerUrl] = useState(null);
  const inputRef = useRef(null);

  const [suggestions, setSuggestions] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [queryInfo, setQueryInfo] = useState(null);

  useEffect(() => {
    if (!inputRef.current) return;
    const el = inputRef.current;
    const pos = el.selectionStart || 0;
    const before = text.slice(0, pos);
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
  }, [text]);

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
      onSubmit(payload);
      setText('');
      setStickerUrl(null);
      setSuggestions([]);
    }
  }

  return (
    <div className="relative">
      <div className="flex items-center gap-2.5">
        <img
          src={localStorage.cached_profile_pic || DEFAULT_AVATAR}
          className="w-9 h-9 rounded-full object-cover flex-shrink-0 border border-gray-200/70 dark:border-white/15"
          alt=""
        />
        <div className="flex-1 flex items-center bg-gray-100/90 dark:bg-white/10 rounded-full px-4 py-2 gap-2 transition-all relative border border-transparent focus-within:border-brand-500">
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Post your reply — share your thoughts…"
            className="flex-1 bg-transparent text-[14px] outline-none placeholder-gray-400 text-gray-900 dark:text-slate-100"
          />
          <button onClick={() => setShowStickerPicker(!showStickerPicker)} className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 flex-shrink-0 transition-colors" title="Add sticker">
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2"><path d="M15.5 3H7a4 4 0 0 0-4 4v10a4 4 0 0 0 4 4h6l7-7V7a4 4 0 0 0-4-4Z" strokeLinejoin="round" /><path d="M13 21v-4a4 4 0 0 1 4-4h4" strokeLinejoin="round" /></svg>
          </button>
          {suggestions.length > 0 && (
            <div className="absolute left-0 right-0 bottom-full mb-1 tm-glass-card rounded-2xl z-50 max-h-48 overflow-y-auto">
              {suggestions.map((item, i) => (
                <button
                  key={item.username || item.query || i}
                  onClick={() => selectSuggestion(item)}
                  className={cn(
                    'flex items-center gap-2 w-full text-left px-3 py-2 text-sm transition-colors',
                    i === activeIndex ? 'bg-brand-50 dark:bg-brand-950/40' : 'hover:bg-gray-100 dark:hover:bg-white/10'
                  )}
                >
                  {item.type === 'user' && item.profile_pic && (
                    <img src={item.profile_pic} className="w-6 h-6 rounded-full object-cover" alt="" />
                  )}
                  <span className="font-semibold text-gray-900 dark:text-slate-100">
                    {item.type === 'user' ? `@${item.username}` : item.query}
                  </span>
                  {item.fullname && <span className="text-xs text-gray-400 truncate">{item.fullname}</span>}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={submitComment}
            disabled={!text.trim() && !stickerUrl}
            className="px-4 py-1.5 rounded-full bg-brand-600 hover:bg-brand-700 disabled:opacity-40 text-white font-bold text-xs flex-shrink-0 active:scale-95 transition tm-no-shadow"
          >
            Reply
          </button>
        </div>
      </div>
      {stickerUrl && (
        <div className="flex items-center gap-2 mt-1.5 pl-11">
          <img src={stickerUrl} alt="" className="w-12 h-12 rounded-lg bg-white object-contain p-0.5 border border-gray-200" />
          <button onClick={() => setStickerUrl(null)} className="text-gray-400 hover:text-gray-600" title="Remove sticker">
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" strokeLinecap="round" /></svg>
          </button>
        </div>
      )}
      {showStickerPicker && (
        <StickerPicker
          onSelect={(url) => { setStickerUrl(url); setShowStickerPicker(false); inputRef.current?.focus(); }}
          onClose={() => setShowStickerPicker(false)}
        />
      )}
    </div>
  );
}

function computeReactionData(reactions, currentUser) {
  let counts = {};
  let userReaction = null;
  if (Array.isArray(reactions)) {
    reactions.forEach(r => {
      if (r?.reaction) {
        counts[r.reaction] = (counts[r.reaction] || 0) + 1;
        if (r.username === currentUser) userReaction = r.reaction;
      }
    });
    return { counts, userReaction };
  }
  return { counts: {}, userReaction: null };
}

export default function PostContent() {
  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [group, setGroup] = useState(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [reactionsOpenFor, setReactionsOpenFor] = useState(null);
  const [reactionsCache, setReactionsCache] = useState({});
  const [followingUsernames, setFollowingUsernames] = useState([]);
  const [postRead, setPostRead] = useState(false);
  const [isLiking, setIsLiking] = useState(false);
  const commentsRef = useRef(null);

  const [autoReplyId] = useState(() => {
    try {
      const qs = window.location.search ||
        (window.location.hash && window.location.hash.includes('?') ? '?' + window.location.hash.split('?')[1] : '');
      return new URLSearchParams(qs).get('reply') || '';
    } catch { return ''; }
  });

  useEffect(() => {
    if (!autoReplyId || loading || !post) return;
    const t = setTimeout(() => {
      try { commentsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* noop */ }
    }, 400);
    return () => clearTimeout(t);
  }, [autoReplyId, loading, post]);

  useEffect(() => {
    const cu = localStorage.currentUser;
    if (!cu) return;
    apiFetch(`/get-user-following?username=${encodeURIComponent(cu)}`).then(r => r.ok ? r.json() : []).then(d => setFollowingUsernames(Array.isArray(d) ? d : [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!commentsRef.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setPostRead(true); observer.disconnect(); }
    }, { threshold: 0.1 });
    observer.observe(commentsRef.current);
    return () => observer.disconnect();
  }, [loading]);

  const postId = window.location.pathname.split('/post/')[1] || '';

  async function fetchReactions(id) {
    try {
      let res = await apiFetch(`/get-post-reactions?postId=${encodeURIComponent(id)}`);
      if (!res.ok) return;
      let data = await res.json();
      let result = data.reactions ? computeReactionData(data.reactions, localStorage.currentUser) : { counts: data.counts || {}, userReaction: data.userReaction || null };
      setReactionsCache(c => ({ ...c, [String(id)]: result }));
    } catch { }
  }

  useEffect(() => {
    let active = true;
    async function loadPost() {
      if (!postId) return;
      setLoading(true);
      setError('');
      setGroup(null);
      setAccessDenied(false);

      try {
        let res = await apiFetch(`/get-post?id=${encodeURIComponent(postId)}`);
        if (!res.ok) {
          throw new Error('Post not found');
        }
        let data = await res.json();
        if (!active) return;

        setPost(data);

        if (window.socket && localStorage.currentUser) {
          window.socket.emit('post_view', { postId: data.id, username: localStorage.currentUser });
        }

        if (Array.isArray(data.reactions)) {
          setReactionsCache(c => ({
            ...c,
            [String(data.id)]: computeReactionData(data.reactions, localStorage.currentUser)
          }));
        } else {
          fetchReactions(data.id);
        }

        if (data.type?.startsWith('group-post-')) {
          let groupId = data.type.replace('group-post-', '');
          try {
            let groupRes = await apiFetch(`/groups/${groupId}/light?username=${localStorage.currentUser}`);
            if (groupRes.status === 403) {
              setAccessDenied(true);
              return;
            }
            if (!groupRes.ok) {
              throw new Error('Failed to fetch group');
            }
            if (active) {
              setGroup(await groupRes.json());
            }
          } catch (e) {
            if (e.message === 'Access denied') {
              setAccessDenied(true);
            } else {
              console.error('Group fetch failed:', e);
            }
          }
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadPost();

    function commentExistsInTree(comments, id) {
      return comments.some(c => String(c.id) === String(id) || (c.replies && commentExistsInTree(c.replies, id)));
    }
    const onComment = t => {
      if (t?.postId === postId) {
        setPost(prev => {
          if (!prev || commentExistsInTree(prev.comments, t.id)) return prev;
          return { ...prev, comments: [t, ...prev.comments] };
        });
      }
    };
    window.socket?.on('new-comment', onComment);
    return () => {
      active = false;
      window.socket?.off('new-comment', onComment);
    };
  }, [postId]);

  // Awaited like handler (no fire-and-forget)
  const toggleLike = async (id) => {
    if (!localStorage.currentUser) { window.showAuthPrompt?.('Log in to like posts'); return; }
    if (isLiking) return;
    const username = localStorage.currentUser;
    const wasLiked = post && Array.isArray(post.likes) ? post.likes.includes(username) : false;
    setIsLiking(true);
    try {
      const url = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') ? 'http://localhost:5000/like-post' : 'https://asilfcismail.onrender.com/like-post';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: id, username, action: wasLiked ? 'unlike' : 'like' }),
        keepalive: true
      });
      if (!res.ok) return;
      const data = await res.json();
      const serverLikes = Array.isArray(data.likes) ? data.likes : null;
      setPost(prev => {
        if (!prev || prev.id !== id) return prev;
        if (serverLikes) return { ...prev, likes: serverLikes };
        const liked = prev.likes.includes(username);
        return { ...prev, likes: liked ? prev.likes.filter(u => u !== username) : [...prev.likes, username] };
      });
    } catch {
    } finally {
      setIsLiking(false);
    }
  };

  const handleComment = async (id, text) => {
    if (!localStorage.currentUser) { window.showAuthPrompt?.('Log in to comment'); return; }
    let trimmed = text.trim();
    if (!trimmed || !post) return;
    setPost(prev => ({
      ...prev,
      comments: [...prev.comments, { username: localStorage.currentUser, text: trimmed }]
    }));
    try {
      await apiFetch('/add-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: id, username: localStorage.currentUser, comment: trimmed })
      });
    } catch { }
  };

  function addReplyToCommentTree(comments, parentId, reply) {
    return comments.map(c => {
      if (String(c.id) === String(parentId)) {
        return { ...c, replies: [...(c.replies || []), reply] };
      }
      if (c.replies && c.replies.length > 0) {
        return { ...c, replies: addReplyToCommentTree(c.replies, parentId, reply) };
      }
      return c;
    });
  }

  const handleReply = async (parentId, text) => {
    if (!localStorage.currentUser || !post) return;
    const newReply = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), username: localStorage.currentUser, text, timestamp: new Date().toISOString(), parentId };
    setPost(prev => ({
      ...prev,
      comments: addReplyToCommentTree(prev.comments, parentId, newReply)
    }));
    try {
      await apiFetch('/add-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: post.id, username: localStorage.currentUser, comment: text, parentId })
      });
    } catch {}
  };

  const handleDeleteComment = async (commentId) => {
    if (!localStorage.currentUser || !post) return;
    if (!confirm('Delete this comment?')) return;
    try {
      await apiFetch('/delete-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: post.id, commentId, username: localStorage.currentUser })
      });
      setPost(prev => ({
        ...prev,
        comments: prev.comments.map(c => {
          if (c.id === commentId) {
            if (c.replies && c.replies.length > 0) return { ...c, text: '[deleted]', deleted: true };
            return null;
          }
          if (c.replies) return { ...c, replies: c.replies.filter(r => r.id !== commentId) };
          return c;
        }).filter(Boolean)
      }));
    } catch {}
  };

  const handlePollVote = async (id, optionId) => {
    if (!localStorage.currentUser) { window.showAuthPrompt?.('Log in to vote'); return; }
    if (!post || post.type !== 'poll') return;
    let currentUser = localStorage.currentUser;
    let prevVote = post.options.find(o => o.votes.includes(currentUser))?.id;
    setPost(prev => ({
      ...prev,
      options: prev.options.map(o => {
        let votes = o.votes.filter(v => v !== currentUser);
        if (o.id === optionId && prevVote !== optionId) votes.push(currentUser);
        return { ...o, votes };
      })
    }));
    try {
      await apiFetch('/vote-poll-option', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: id, optionId, username: currentUser })
      });
    } catch (e) { console.error('Poll vote failed', e); }
  };

  const handleReact = (id, reaction, etext) => {
    if (!localStorage.currentUser) { window.showAuthPrompt?.('Log in to react'); return; }
    let currentUser = localStorage.currentUser;
    setPost(prev => {
      if (!prev || prev.id !== id) return prev;
      let filtered = (prev.reactions || []).filter(r => r.username !== currentUser);
      let existing = (prev.reactions || []).find(r => r.username === currentUser);
      if (existing?.reaction === reaction) {
        return { ...prev, reactions: filtered };
      }
      return { ...prev, reactions: [...filtered, { username: currentUser, type: 'emoji', reaction, etext }] };
    });

    setReactionsCache(c => {
      let updated = { ...c };
      let filtered = (post.reactions || []).filter(r => r.username !== currentUser);
      let existing = (post.reactions || []).find(r => r.username === currentUser);
      if (existing?.reaction !== reaction) {
        filtered.push({ username: currentUser, reaction, etext });
      }
      updated[String(id)] = computeReactionData(filtered, currentUser);
      return updated;
    });

    apiFetch('/react-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postId: id, username: currentUser, reaction, etext })
    });
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center p-12">
        <svg className="animate-spin w-8 h-8 text-brand-600" viewBox="0 0 24 24" fill="none">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
        </svg>
      </div>
    );
  }

  if (error) {
    return <div className="p-6 text-center text-sm text-red-500">{error}</div>;
  }

  if (accessDenied) {
    return <div className="p-6 text-center text-sm text-yellow-600">Access denied to this group post.</div>;
  }

  if (!post) {
    return <div className="p-6 text-center text-sm text-gray-400">No post to display.</div>;
  }

  return (
    <div className="min-h-screen tm-canvas md:py-4 md:px-4">
      <div className="max-w-[660px] mx-auto tm-glass-card md:rounded-3xl overflow-hidden min-h-screen md:min-h-0">
        {/* Desktop sticky page bar */}
        <div className="hidden md:flex sticky top-0 z-30 h-12 items-center gap-4 px-4 tm-glass border-b border-gray-200/70 dark:border-white/10">
          <button onClick={() => window.history.back()} className="tm-ripple -ml-2 p-2 rounded-full text-gray-700 dark:text-slate-200 hover:bg-gray-200/60 dark:hover:bg-white/10" aria-label="Back">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-lg font-bold text-gray-900 dark:text-slate-100">Post</h1>
        </div>
        <PostCard
          post={post}
          groupProfiles={group ? { [group.id]: group } : {}}
          liveCounts={{}}
          reactionCountsCache={reactionsCache}
          reactionsOpenFor={reactionsOpenFor}
          setReactionsOpenFor={setReactionsOpenFor}
          handlePollVote={handlePollVote}
          handleComment={handleComment}
          handleLike={toggleLike}
          handleReact={handleReact}
          showCommentInput={false}
          showViewButton={false}
          stickyHeader
        />
        {localStorage.currentUser ? (
          <div className="px-4 py-3 border-b border-gray-200/70 dark:border-white/10">
            <CommentInput onSubmit={text => handleComment(post.id, text)} />
          </div>
        ) : (
          <div className="px-4 py-3 border-b border-gray-200/70 dark:border-white/10">
            <button onClick={() => window.showAuthPrompt?.('Log in to reply')} className="tm-ripple w-full text-left text-sm text-gray-400 bg-gray-100/80 dark:bg-white/10 rounded-full px-4 py-2.5 cursor-pointer">
              Log in to join the conversation…
            </button>
          </div>
        )}
        {post.comments && post.comments.length > 0 ? (
          <div ref={commentsRef} className="px-4 pb-8">
            <div>
              {[...post.comments].reverse().map((c, i) => (
                <CommentItem key={c.id || i} cmt={c} postId={post.id} postOwner={post.username} onReply={handleReply} onDelete={handleDeleteComment} followingUsernames={followingUsernames} postRead={postRead} autoReply={autoReplyId} />
              ))}
            </div>
          </div>
        ) : (
          <div ref={commentsRef} className="px-4 py-10 text-center">
            <p className="text-[15px] font-bold text-gray-900 dark:text-slate-100">No replies yet</p>
            <p className="text-xs text-gray-500 dark:text-slate-400 mt-1">Be the first to say something and spark the thread.</p>
          </div>
        )}
      </div>
    </div>
  );
}
