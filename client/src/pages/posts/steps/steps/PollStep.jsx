export default function PollStep({ options, onChange, isDisabled }) {
  if (isDisabled) {
    return <div className="space-y-3"><p className="text-sm text-gray-400">Media should come first.</p></div>;
  }

  function update(id, text) {
    onChange(options.map((o) => (o.id === id ? { ...o, text } : o)));
  }

  function addOption() {
    onChange([...options, { id: 'opt-' + Date.now(), text: '' }]);
  }

  function removeOption(id) {
    if (options.length <= 2) return;
    onChange(options.filter((o) => o.id !== id));
  }

  const valid = options.filter((o) => o.text.trim()).length;
  const canNext = valid >= 2;

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-gray-800">Poll</p>
      <div className="space-y-2">
        {options.map((opt) => (
          <div key={opt.id} className="flex gap-2">
            <input
              value={opt.text}
              onChange={(e) => update(opt.id, e.target.value)}
              placeholder="Option"
              className="h-10 flex-1 rounded-lg border border-gray-200 px-3 text-sm text-gray-800 focus:border-brand-400 focus:outline-none"
            />
            {options.length > 2 && (
              <button
                type="button"
                onClick={() => removeOption(opt.id)}
                className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-gray-200 text-red-400 hover:bg-red-50"
                aria-label="Remove option"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            )}
          </div>
        ))}
      </div>
      {options.length < 6 && (
        <button type="button" onClick={addOption} className="text-xs font-semibold text-brand-600 hover:underline">
          + Add option
        </button>
      )}
      <div className="flex justify-between border-t border-gray-100 pt-2">
        <p className="text-xs text-gray-400">Poll needs at least 2 options.</p>
        <button
          type="button"
          onClick={() => {}}
          disabled={!canNext}
          className="rounded-full bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}
