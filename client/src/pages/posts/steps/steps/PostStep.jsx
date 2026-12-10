export default function PostStep({ onBack }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-green-600">
        <svg viewBox="0 0 24 24" className="h-6 w-6 fill-none stroke-current" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
      </div>
      <h2 className="mt-4 text-lg font-bold text-gray-900">Post shared</h2>
      <p className="mt-1 max-w-sm text-sm text-gray-500">Your post is now live on Textmob.</p>
      <button type="button" onClick={onBack} className="mt-4 rounded-full bg-brand-600 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-700">
        Back to feed
      </button>
    </div>
  );
}
