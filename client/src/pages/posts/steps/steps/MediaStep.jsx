import { useRef } from 'react';

export default function MediaStep({ media, images, videos, onAdd, onRemove, onNext, maxImages, maxVideos }) {
  const inputRef = useRef(null);

  function handleFiles(files) {
    const incoming = Array.from(files || []);
    if (!incoming.length) return;
    onAdd(incoming.map((f) => ({ file: f, type: f.type.startsWith('image/') ? 'image' : 'video', url: URL.createObjectURL(f) })));
    inputRef.current.value = '';
  }

  return (
    <div className="space-y-3">
      <div
        className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-200 px-4 py-10 text-center"
        onClick={() => inputRef.current?.click()}
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-400">
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="1.8">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 15l-5-5L5 21" />
          </svg>
        </div>
        <p className="mt-2 text-sm font-semibold text-gray-700">Add photos or video</p>
        <p className="mt-1 text-xs text-gray-400">
          Up to {maxImages} photos or {maxVideos} video. JPG, PNG, WebP and MP4 accepted.
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*,video/*"
          className="sr-only"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      {images.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {images.map((img, i) => (
            <div key={i} className="relative overflow-hidden rounded-xl bg-gray-100">
              <img src={img.url} alt="" className="aspect-video w-full object-cover" />
              <button
                type="button"
                onClick={() => onRemove(media[i])}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
                aria-label="Remove image"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          ))}
        </div>
      )}

      {videos.length > 0 && (
        <div className="flex gap-2">
          {videos.map((v, i) => (
            <div key={i} className="flex flex-1 flex-col rounded-xl bg-gray-100">
              <video src={v.url} className="aspect-video w-full object-cover" />
              <button
                type="button"
                onClick={() => onRemove(media[i])}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
                aria-label="Remove video"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex justify-between border-t border-gray-100 pt-2">
        <p className="text-xs text-gray-400">Drag photos or video here to add</p>
        <button
          type="button"
          onClick={onNext}
          className="rounded-full bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
        >
          Next
        </button>
      </div>
    </div>
  );
}
