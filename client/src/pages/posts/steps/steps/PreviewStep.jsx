import { useMemo } from 'react';
import { renderMarkdown } from '../../../../utils/md';
import LinkPreviewCard from '../../../../components/ui/LinkPreviewCard';

export default function PreviewStep({ text, media, feeling, categories, onBack, onCategories, onPublish, submitting, canPublish, linkPreview }) {
  const content = useMemo(() => {
    if (!text.trim()) return null;
    return { __html: renderMarkdown(text) };
  }, [text]);

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-gray-100 bg-white p-4">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-400">Post preview</p>
        {content ? (
          <div className="prose prose-sm max-w-none text-gray-800" dangerouslySetInnerHTML={{ __html: content.__html }} />
        ) : (
          <p className="text-sm text-gray-400">Nothing to preview yet.</p>
        )}
        {feeling && <p className="mt-2 text-xs text-gray-500">{feeling.emoji} {feeling.name}</p>}
        {media.length > 0 && (
          <div className="mt-3 flex gap-2">
            {media.map((m, i) => (
              <div key={i} className="flex-1">
                {m.type === 'image' ? <img src={m.url} alt="" className="aspect-video w-full rounded-lg object-cover" /> : <video src={m.url} className="aspect-video w-full rounded-lg object-cover" />}
              </div>
            ))}
          </div>
        )}
        {linkPreview && <LinkPreviewCard preview={linkPreview} className="mt-3" />}
      </div>

      <div className="flex flex-wrap gap-2">
        {categories.map((id) => (
          <span key={id} className="rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-700">{id}</span>
        ))}
      </div>

      <div className="flex justify-between">
        <button
          type="button"
          onClick={onBack}
          className="rounded-full border border-gray-200 px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50"
        >
          Back
        </button>
        <button
          type="button"
          onClick={onPublish}
          disabled={submitting}
          className="rounded-full bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {submitting ? 'Posting…' : 'Post'}
        </button>
      </div>
    </div>
  );
}
