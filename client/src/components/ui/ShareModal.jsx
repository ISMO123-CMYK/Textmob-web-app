import { useState, useEffect } from 'react';

/**
 * Trigger the global Textmob Share sheet from anywhere in the app.
 * @param {{ type?: 'link'|'text'|'photo'|'video', title?: string, text?: string, url?: string, mediaUrl?: string }} payload
 */
export function openShare(payload = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('textmob:share', { detail: payload }));
}

export default function ShareModal() {
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onShare = (e) => {
      setPayload(e.detail || {});
      setCopied(false);
      setOpen(true);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('textmob:share', onShare);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('textmob:share', onShare);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (!open) return null;

  const {
    type = payload.url ? 'link' : payload.mediaUrl ? 'photo' : 'text',
    title = '',
    text = '',
    url = '',
    mediaUrl = '',
  } = payload;

  const shareUrl = url || (typeof window !== 'undefined' ? window.location.href : '');
  const shareText = [title, text].filter(Boolean).join(' — ');
  const copyValue = type === 'text' ? (shareText || shareUrl) : (shareUrl || shareText || mediaUrl);
  const encodedUrl = encodeURIComponent(shareUrl);
  const encodedText = encodeURIComponent(shareText ? `${shareText} ${shareUrl}`.trim() : shareUrl);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyValue);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const handleNativeShare = async () => {
    if (!navigator.share) return;
    try {
      await navigator.share({
        title: title || 'TextMob',
        text: text || title || '',
        url: shareUrl || undefined,
      });
      setOpen(false);
    } catch {}
  };

  const externalTargets = [
    {
      name: 'WhatsApp',
      href: `https://wa.me/?text=${encodedText}`,
      bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    },
    {
      name: 'X / Twitter',
      href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodedUrl}`,
      bg: 'bg-gray-100 text-gray-900 border-gray-200',
    },
    {
      name: 'Telegram',
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodeURIComponent(shareText)}`,
      bg: 'bg-sky-50 text-sky-700 border-sky-200',
    },
    {
      name: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      bg: 'bg-blue-50 text-blue-700 border-blue-200',
    },
  ];

  return (
    <div className="fixed inset-0 z-[10050] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-0 sm:p-4" onClick={() => setOpen(false)}>
      <div className="w-full sm:max-w-md tm-glass-card rounded-t-3xl sm:rounded-3xl border border-gray-200/70 dark:border-white/10 p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-gray-900 dark:text-slate-100">Share</h3>
            <p className="text-[11px] text-gray-500 dark:text-slate-400">Share this {type} with others</p>
          </div>
          <button type="button" onClick={() => setOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-white/10 tm-no-shadow">
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5"><path d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {/* Preview */}
        <div className="rounded-2xl border border-gray-200/70 dark:border-white/10 bg-gray-100/70 dark:bg-white/5 p-3 space-y-1.5">
          {type === 'photo' && mediaUrl && (
            <img src={mediaUrl} alt="" className="w-full max-h-40 object-cover rounded-lg border border-gray-200 mb-2" />
          )}
          {type === 'video' && mediaUrl && (
            <video src={mediaUrl} controls className="w-full max-h-40 rounded-lg border border-gray-200 mb-2" />
          )}
          {title && <p className="text-xs font-bold text-gray-900 line-clamp-2">{title}</p>}
          {text && <p className="text-xs text-gray-600 line-clamp-2">{text}</p>}
          {shareUrl && <p className="text-[11px] text-brand-600 truncate font-medium">{shareUrl}</p>}
        </div>

        {/* Copy & Native Share */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="flex-1 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-colors"
          >
            {copied ? 'Copied!' : type === 'text' ? 'Copy Text' : 'Copy Link'}
          </button>
          {typeof navigator !== 'undefined' && navigator.share && (
            <button
              type="button"
              onClick={handleNativeShare}
              className="h-10 px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 transition-colors"
            >
              More…
            </button>
          )}
          {(type === 'photo' || type === 'video') && mediaUrl && (
            <a
              href={mediaUrl}
              download
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700 inline-flex items-center transition-colors"
            >
              Download
            </a>
          )}
        </div>

        {/* External Platforms */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          {externalTargets.map(t => (
            <a
              key={t.name}
              href={t.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className={`h-10 px-3 rounded-xl border text-xs font-bold flex items-center justify-center transition-colors ${t.bg}`}
            >
              {t.name}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
