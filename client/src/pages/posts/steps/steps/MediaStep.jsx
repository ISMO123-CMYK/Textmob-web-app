import { useRef, useState } from 'react';

export default function MediaStep({ media, images, videos, onAdd, onRemove, onNext, maxImages = 10, maxVideos = 1 }) {
  const inputRef = useRef(null);
  const [error, setError] = useState('');
  const [dragActive, setDragActive] = useState(false);

  function resetInput() {
    if (inputRef.current) inputRef.current.value = '';
  }

  function handleFiles(files) {
    const incoming = Array.from(files || []);
    if (!incoming.length) return;

    const currentImages = media.filter((item) => item.type === 'image');
    const currentVideos = media.filter((item) => item.type === 'video');
    const imageFiles = incoming.filter((file) => file.type && file.type.indexOf('image/') === 0);
    const videoFiles = incoming.filter((file) => file.type && file.type.indexOf('video/') === 0);

    if (imageFiles.length + videoFiles.length !== incoming.length) {
      setError('Choose image or video files only.');
      resetInput();
      return;
    }

    if (imageFiles.length && videoFiles.length) {
      setError('Add photos or a video separately. Mixed media is not supported.');
      resetInput();
      return;
    }

    if (imageFiles.length && currentVideos.length) {
      setError('Remove the selected video before adding photos.');
      resetInput();
      return;
    }

    if (videoFiles.length && currentImages.length) {
      setError('Remove the selected photos before adding a video.');
      resetInput();
      return;
    }

    const addingImages = imageFiles.length > 0;
    const remaining = addingImages
      ? Math.max(0, maxImages - currentImages.length)
      : Math.max(0, maxVideos - currentVideos.length);
    const accepted = (addingImages ? imageFiles : videoFiles).slice(0, remaining);

    if (!accepted.length) {
      setError(addingImages ? 'You have reached the photo limit.' : 'Only one video can be added.');
      resetInput();
      return;
    }

    setError(accepted.length < incoming.length
      ? (addingImages ? 'You can add up to ' + maxImages + ' photos.' : 'Only one video can be added.')
      : '');

    onAdd(accepted.map((file) => ({
      file,
      type: addingImages ? 'image' : 'video',
      url: URL.createObjectURL(file)
    })));

    resetInput();
  }

  function removeMedia(item) {
    if (item && item.url && item.url.indexOf('blob:') === 0) {
      URL.revokeObjectURL(item.url);
    }
    onRemove(item);
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragActive(false);
    handleFiles(event.dataTransfer ? event.dataTransfer.files : []);
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        className={
          'flex w-full cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors ' +
          (dragActive ? 'border-brand-500 bg-brand-50/60' : 'border-gray-200')
        }
        onClick={() => {
          if (inputRef.current) inputRef.current.click();
        }}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setDragActive(false);
        }}
        onDrop={handleDrop}
      >
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-400">
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current" strokeWidth="1.8">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 15l-5-5L5 21" />
          </svg>
        </span>
        <span className="mt-2 text-sm font-semibold text-gray-700">Add photos or video</span>
        <span className="mt-1 text-xs text-gray-400">
          {images.length > 0
            ? images.length + ' of ' + maxImages + ' photos selected. Add more photos.'
            : videos.length > 0
              ? '1 video selected.'
              : 'Up to ' + maxImages + ' photos or one video. JPG, PNG, WebP and MP4 accepted.'}
        </span>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*,video/*"
          className="sr-only"
          onChange={(event) => handleFiles(event.target.files)}
        />
      </button>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-600">
          {error}
        </p>
      )}

      {images.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {images.map((image, index) => (
            <div key={image.url} className="relative overflow-hidden rounded-xl bg-gray-100">
              <img src={image.url} alt={'Selected image ' + (index + 1)} className="aspect-video w-full object-cover" />
              <button
                type="button"
                onClick={() => removeMedia(image)}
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
          {videos.map((video) => (
            <div key={video.url} className="relative flex flex-1 flex-col rounded-xl bg-gray-100">
              <video src={video.url} controls className="aspect-video w-full object-cover" />
              <button
                type="button"
                onClick={() => removeMedia(video)}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
                aria-label="Remove video"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          ))}
        </div>
      )}

      {media.length === 0 && (
        <p className="text-xs text-gray-400">You can continue without adding media.</p>
      )}

      <div className="flex justify-end border-t border-gray-100 pt-3">
        <button
          type="button"
          onClick={() => {
            if (typeof onNext === 'function') onNext();
          }}
          className="rounded-full bg-brand-600 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
        >
          Next
        </button>
      </div>
    </div>
  );
}
