const MOODS = [
  { emoji: '😊', name: 'Happy' },
  { emoji: '😢', name: 'Sad' },
  { emoji: '🎉', name: 'Excited' },
  { emoji: '😣', name: 'Angry' },
  { emoji: '🥰', name: 'Loved' },
  { emoji: '🙏', name: 'Grateful' },
  { emoji: '😴', name: 'Tired' },
  { emoji: '😕', name: 'Confused' },
  { emoji: '😬', name: 'Nervous' },
  { emoji: '🌟', name: 'Hopeful' },
  { emoji: '🏆', name: 'Proud' },
  { emoji: '✨', name: 'Inspired' },
  { emoji: '😔', name: 'Lonely' },
  { emoji: '😓', name: 'Stressed' },
  { emoji: '😌', name: 'Relaxed' },
];

export default function MoodStep({ selected, onSelect, onNext }) {
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-gray-800">How are you feeling?</p>
      <div className="grid grid-cols-4 gap-2">
        {MOODS.map((m) => (
          <button
            key={m.name}
            type="button"
            onClick={() => onSelect(m)}
            className={`flex flex-col items-center gap-1 rounded-xl px-2 py-2 text-xs font-semibold transition-colors ${
              selected?.name === m.name ? 'bg-brand-50 text-brand-600' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
            }`}
          >
            <span className="text-xl leading-none">{m.emoji}</span>
            <span>{m.name}</span>
          </button>
        ))}
      </div>
      <div className="flex justify-between border-t border-gray-100 pt-2">
        <p className="text-xs text-gray-400">Select a mood to continue</p>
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
