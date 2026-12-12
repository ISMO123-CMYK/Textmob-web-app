import { DEFAULT_AVATAR } from '../../../utils/defaultAvatar.js';

'use client';

import { useState, useEffect } from 'react';
import { apiFetch, getCurrentUser } from '../../../config/api';
import { fetchProfile } from '../../../utils/useProfileCache';
import { cn } from '../../../utils/classNames';
import { CATEGORIES as CATEGORY_LIST } from '../../../data/categories';

import TextStep from './steps/TextStep';
import MediaStep from './steps/MediaStep';
import PreviewStep from './steps/PreviewStep';
import PostStep from './steps/PostStep';
import LinkPreviewCard from '../../../components/ui/LinkPreviewCard';

const DEFAULT_PIC = DEFAULT_AVATAR;

export default function MakePostContent(props) {
  const isPlus = !!props.isPlus;
  const [isVerifiedUser, setIsVerifiedUser] = useState(false);

  useEffect(() => {
    const uname = props.username || getCurrentUser() || localStorage.currentUser || '';
    if (!uname) return;
    fetchProfile(uname).then((prof) => {
      if (prof && prof.verified) {
        setIsVerifiedUser(true);
      }
    }).catch(() => { });
  }, [props.username]);

  const [step, setStep] = useState('text');
  const [text, setText] = useState('');
  const [media, setMedia] = useState([]);
  const [feeling, setFeeling] = useState(null);
  const [aiDraft, setAiDraft] = useState('');
  const [aiTone, setAiTone] = useState('natural');
  const [aiLength, setAiLength] = useState('medium');
  const [aiStyle, setAiStyle] = useState('conversational');
  const [aiBusy, setAiBusy] = useState(false);
  const [quotedPostId, setQuotedPostId] = useState(props.quoteId || null);
  const [postCategories, setPostCategories] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [linkPreview, setLinkPreview] = useState(null);
  const [linkPreviewLoading, setLinkPreviewLoading] = useState(false);
  const [dismissedLink, setDismissedLink] = useState('');

  useEffect(() => {
    const match = String(text || '').match(/(?:https?:\/\/|www\.)[^\s<>"']+/i);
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
        .then(data => {
          if (active && data && data.url) setLinkPreview(data);
        })
        .catch(() => { })
        .finally(() => {
          if (active) setLinkPreviewLoading(false);
        });
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [text, dismissedLink]);

  function removeLinkPreview() {
    const match = String(text || '').match(/(?:https?:\/\/|www\.)[^\s<>"']+/i);
    const url = match ? match[0].replace(/[),.!?]+$/, '').replace(/^www\./i, 'https://www.') : '';
    setDismissedLink(url);
    setLinkPreview(null);
  }

  const steps = [
    { id: 'text', label: 'Write', icon: 'M12 4v16m8-8H4' },
    { id: 'media', label: 'Media', icon: 'M12 4v16m8-8H4' },
    { id: 'preview', label: 'Preview', icon: 'M15 12a3 3 0 11-6 0 3 3 0 016 0z M12 2v20M4 12H2a10 10 0 0020 0H4z' },
  ];

  const canGo = { text: false, media: false, preview: false };
  const isBlockDisabled = { media: false, preview: false };

  if (step === 'text') {
    canGo.media = text.trim().length > 0 || aiDraft.trim().length > 0;
  } else if (step === 'media') {
    canGo.preview = media.length > 0 || !isBlockDisabled.preview;
  } else if (step === 'preview') {
    canGo.preview = true;
  }

  async function generateAi(instruction = '') {
    if (aiBusy) return;
    setAiBusy(true);
    setNotice('');
    try {
      const res = await apiFetch('/api/plus/ai-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: localStorage.currentUser || '',
          prompt: (instruction || aiDraft || '').trim(),
          draft: text || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI could not process your request.');
      setText(data.text || '');
      setAiDraft('');
      return true;
    } catch (error) {
      setNotice(error.message || 'AI writing is unavailable.');
      throw error;
    } finally {
      setAiBusy(false);
    }
  }

  async function publish() {
    if (!text.trim() && media.length === 0) {
      setNotice('Write something or add media.');
      return;
    }
    setSubmitting(true);
    setNotice('');
    try {
      const body = new FormData();
      body.append('username', localStorage.currentUser || 'Guest');
      body.append('text', text.trim());
      body.append('content_format', 'markdown');
      body.append('visib', 'public');
      if (quotedPostId) body.append('quoted_post_id', quotedPostId);
      if (feeling) body.append('activities', `${feeling.name} ${feeling.emoji}`);
      media.forEach((m) => body.append('media', m.file));
      if (postCategories.length > 0) body.append('categories', JSON.stringify(postCategories));

      const res = await apiFetch('/create-post', { method: 'POST', body });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Post could not be published.');
      }
      setText('');
      setMedia([]);
      setFeeling(null);
      setAiDraft('');
      setQuotedPostId(null);
      setPostCategories([]);
      setLinkPreview(null);
      setDismissedLink('');
      setNotice('Post is live ✦');
      setTimeout(() => {
        if (window.Lexum) window.Lexum.navigate('/');
        else window.location.hash = '/';
      }, 900);
    } catch (error) {
      setNotice(error.message || 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative w-full max-w-3xl mx-auto">
      <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
        <h1 className="text-lg font-bold text-gray-900">Create post</h1>
        <button
          onClick={() => setStep('text')}
          className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-100 transition-colors"
          aria-label="Back to create"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
        </button>
      </div>

      {/* Progress bar */}
      <div className="flex h-1 overflow-hidden rounded-full bg-gray-100">
        {steps.map((s) => (
          <div
            key={s.id}
            className={cn(
              'h-full transition-all duration-300',
              step === s.id ? 'bg-brand-600 w-1/3' : step === null || s.id === step ? 'bg-gray-300 w-1/3' : 'bg-gray-100'
            )}
          />
        ))}
      </div>

      {notice && <p className="mt-2 text-sm text-red-500">{notice}</p>}

      <div className="px-4 pb-4 pt-3">
        {'text' === step ? (
          <TextStep
            value={text}
            onChange={setText}
            aiDraft={aiDraft}
            onAiDraft={setAiDraft}
            aiTone={aiTone}
            aiLength={aiLength}
            aiStyle={aiStyle}
            onAiTone={setAiTone}
            onAiLength={setAiLength}
            onAiStyle={setAiStyle}
            isBusy={aiBusy}
            onGenerate={generateAi}
            placeholder="Write your post. Use the buttons for basic formatting."
            canNext={true}
            maxLength={isVerifiedUser ? 10000 : 1000}
            isVerified={isVerifiedUser}
            linkPreview={linkPreview}
            linkPreviewLoading={linkPreviewLoading}
            onRemoveLinkPreview={removeLinkPreview}
            onVerificationNeeded={() => {
              if (props.onPlusClick) props.onPlusClick();
              else if (window.Lexum) window.Lexum.navigate('/verification');
              else window.location.hash = '/verification';
            }}
            onRequestNext={(nextStep) => setStep(nextStep || 'media')}
          />
        ) : 'media' === step ? (
          <MediaStep
            media={media}
            images={media.filter((m) => m.type === 'image')}
            videos={media.filter((m) => m.type === 'video')}
            onAdd={(items) => setMedia((previous) => [...previous, ...items])}
            onRemove={(item) => setMedia((previous) => previous.filter((entry) => entry !== item))}
            onNext={() => setStep('preview')}
            maxImages={10}
            maxVideos={1}
          />
        ) : (
          <PreviewStep
            text={text}
            media={media}
            feeling={feeling}
            poll={[]}
            categories={postCategories}
            onBack={(s) => setStep(s)}
            onCategories={setPostCategories}
            onPublish={publish}
            submitting={submitting}
            canPublish={text.trim().length > 0 || media.length > 0}
            linkPreview={linkPreview}
            isPlus={isPlus}
          />
        )}
      </div>
    </div>
  );
}
