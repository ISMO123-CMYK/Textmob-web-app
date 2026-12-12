function hostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return String(url || '').replace(/^https?:\/\//, '').split('/')[0];
  }
}

export default function LinkPreviewCard({ preview, loading = false, onRemove, className = '' }) {
  if (loading) {
    return (
      <div className={`mt-3 overflow-hidden rounded-2xl border border-black/[0.07] bg-white/70 backdrop-blur dark:border-white/10 dark:bg-slate-900/60 ${className}`}>
        <div className="flex animate-pulse items-center gap-3 p-3">
          <div className="h-14 w-14 flex-shrink-0 rounded-xl bg-gray-100 dark:bg-white/10" />
          <div className="flex-1 space-y-2">
            <div className="h-2.5 w-24 rounded-full bg-gray-100 dark:bg-white/10" />
            <div className="h-3 w-3/4 rounded-full bg-gray-100 dark:bg-white/10" />
            <div className="h-2.5 w-1/2 rounded-full bg-gray-100 dark:bg-white/10" />
          </div>
        </div>
      </div>
    );
  }

  if (!preview) return null;

  const title = preview.title || preview.site_name || hostname(preview.url);
  const description = preview.description || preview.excerpt || '';
  const image = preview.image || preview.thumbnail || '';
  const provider = (preview.provider || preview.site_name || hostname(preview.url)).toString();
  const isVideo = !!preview.embed_url || preview.type === 'video' || /youtube|vimeo|tiktok|dailymotion/i.test(provider);

  return (
    <div className={`relative mt-3 overflow-hidden rounded-2xl border border-black/[0.07] bg-white/75 backdrop-blur transition-shadow hover:shadow-[0_16px_40px_-30px_rgba(15,23,42,0.6)] dark:border-white/10 dark:bg-slate-900/60 ${className}`}>
      <a href={preview.url} target="_blank" rel="noreferrer" className="flex items-stretch gap-0">
        <div className="min-w-0 flex-1 p-3">
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-brand-600 dark:text-brand-400">
            {isVideo && (
              <svg viewBox="0 0 24 24" className="h-3 w-3 fill-current" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
            <span className="truncate">{provider}</span>
          </p>
          <p className="mt-1 line-clamp-2 text-sm font-bold leading-snug text-gray-900 dark:text-slate-100">{title}</p>
          {description && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-gray-500 dark:text-slate-400">{description}</p>}
        </div>
        {image && (
          <div className="h-[86px] w-[104px] flex-shrink-0 overflow-hidden bg-gray-100 dark:bg-white/5">
            <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" />
          </div>
        )}
      </a>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur transition-colors hover:bg-black/65"
          aria-label="Remove link preview"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2.2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}
