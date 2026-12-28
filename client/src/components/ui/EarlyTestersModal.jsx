import { useState } from 'react';
import { apiFetch } from '../../config/api';

const DISMISS_KEY = 'earlyTestersDismissed';

function rememberDismissal() {
  try { localStorage.setItem(DISMISS_KEY, '1'); } catch {}
}

// Web-only early testers prompt: shown on every app open as a bottom sheet on
// mobile and a centered modal on desktop, until the user picks "Don't ask me again"
// or completes signup.
export default function EarlyTestersModal() {
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(DISMISS_KEY) !== '1'; } catch { return true; }
  });
  const [step, setStep] = useState('intro');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  if (!open) return null;

  function dismiss() {
    rememberDismissal();
    setOpen(false);
  }

  async function submit(e) {
    e.preventDefault();
    const value = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      let username = '';
      try { username = localStorage.getItem('currentUser') || ''; } catch {}
      const res = await apiFetch('/api/early-testers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: value, username }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not submit your email.');
      setResult(data);
      rememberDismissal();
      setStep('done');
    } catch (err) {
      setError(err?.message || 'Could not submit your email. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[10000] flex items-end justify-center md:items-center p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Early testers program"
    >
      <div
        className="tm-glass-card rounded-t-3xl md:rounded-3xl w-full max-w-sm p-6 pb-8 md:p-6 border border-gray-200/70 dark:border-white/10 relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close"
          className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 p-1"
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5 fill-none stroke-current" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>

        {step === 'intro' && (
          <>
            <div className="flex items-center justify-center mb-4">
              <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-800 border border-gray-200/80 dark:border-white/10 shadow-sm flex items-center justify-center z-10">
                <svg viewBox="0 0 24 24" className="w-8 h-8" aria-label="Google Play">
                  <path fill="#00D2FF" d="M3.61 1.81L13.79 12 3.61 22.19A1 1 0 0 1 3 21.27V2.73a1 1 0 0 1 .61-.92z" />
                  <path fill="#00E676" d="M17.79 8.21L13.79 12l4 3.79 3.18-1.83a1 1 0 0 0 0-1.92L17.79 8.21z" />
                  <path fill="#FFCE00" d="M17.79 15.79L3.61 22.19A1 1 0 0 1 3 21.27V12l10.79 0 4 3.79z" />
                  <path fill="#FF3A44" d="M3.61 1.81L17.79 8.21 13.79 12 3 12V2.73a1 1 0 0 1 .61-.92z" />
                </svg>
              </div>
              <div className="-mx-1.5 w-7 h-7 rounded-full bg-brand-600 text-white text-sm font-black flex items-center justify-center ring-2 ring-white dark:ring-slate-900 z-20">
                +
              </div>
              <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-800 border border-gray-200/80 dark:border-white/10 shadow-sm flex items-center justify-center z-10">
                <img src="/favicon.svg" alt="Textmob" className="w-9 h-9" />
              </div>
            </div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-brand-600 text-center mb-2">
              Google Play &times; Textmob &middot; Early access
            </p>
            <h2 className="text-lg font-extrabold text-gray-950 dark:text-white text-center leading-snug mb-2">
              Participate in our early testers program for our new mobile app
            </h2>
            <p className="text-xs text-gray-500 dark:text-slate-400 text-center leading-relaxed mb-4">
              Drop your email to get early access to the new app. You&apos;ll get{' '}
              <span className="font-bold text-brand-600">100 Mobcoins</span> for signing up.
            </p>
            <p className="text-[11px] text-gray-400 dark:text-slate-500 text-center mb-4">
              If you already joined before, you can ignore this.
            </p>
            <button
              type="button"
              onClick={() => setStep('email')}
              className="w-full py-3 rounded-full bg-brand-600 hover:bg-brand-700 active:scale-[0.98] text-white text-sm font-bold transition-all tm-no-shadow"
            >
              Next
            </button>
            <button
              type="button"
              onClick={dismiss}
              className="w-full mt-3 py-1 text-xs font-medium text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 transition-colors"
            >
              Don&apos;t ask me again
            </button>
          </>
        )}

        {step === 'email' && (
          <>
            <button
              type="button"
              onClick={() => { setError(''); setStep('intro'); }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-gray-500 hover:text-gray-800 dark:hover:text-slate-200 mb-5"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
              </svg>
              Back
            </button>
            <div className="flex items-center justify-center w-12 h-12 rounded-full bg-brand-600/15 mb-4 mx-auto">
              <svg viewBox="0 0 24 24" className="w-6 h-6 text-brand-600 fill-none stroke-current" strokeWidth="1.75">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
              </svg>
            </div>
            <h2 className="text-lg font-extrabold text-gray-950 dark:text-white text-center mb-1">
              Enter your email
            </h2>
            <p className="text-xs text-gray-500 dark:text-slate-400 text-center mb-5">
              We&apos;ll send your early tester invite there and credit 100 Mobcoins.
            </p>
            <form onSubmit={submit} className="space-y-3">
              <input
                type="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); if (error) setError(''); }}
                placeholder="you@example.com"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                disabled={busy}
                className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-white/15 bg-white dark:bg-slate-900 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              {error && <p className="text-xs text-red-500 text-center">{error}</p>}
              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 rounded-full bg-brand-600 hover:bg-brand-700 active:scale-[0.98] disabled:opacity-60 text-white text-sm font-bold transition-all tm-no-shadow"
              >
                {busy ? 'Submitting…' : 'Submit email'}
              </button>
              <button
                type="button"
                onClick={dismiss}
                className="w-full py-1 text-xs font-medium text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 transition-colors"
              >
                Don&apos;t ask me again
              </button>
            </form>
          </>
        )}

        {step === 'done' && (
          <>
            <div className="flex items-center justify-center w-14 h-14 rounded-full bg-emerald-500/15 mb-5 mx-auto">
              <svg viewBox="0 0 24 24" className="w-7 h-7 text-emerald-600 fill-none stroke-current" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
              </svg>
            </div>
            <h2 className="text-lg font-extrabold text-gray-950 dark:text-white text-center mb-2">
              {result?.alreadySignedUp ? 'You’re already on the list' : 'You’re on the list!'}
            </h2>
            <p className="text-xs text-gray-500 dark:text-slate-400 text-center leading-relaxed mb-5">
              {result?.awarded
                ? '100 Mobcoins have been added to your wallet. Watch out for your early tester invite.'
                : 'Thanks for signing up. Watch out for your early tester invite.'}
            </p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="w-full py-3 rounded-full bg-brand-600 hover:bg-brand-700 active:scale-[0.98] text-white text-sm font-bold transition-all tm-no-shadow"
            >
              Done
            </button>
          </>
        )}
      </div>
    </div>
  );
}
