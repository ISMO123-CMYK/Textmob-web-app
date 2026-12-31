import { useState } from 'react';
import FormInput from '../../components/ui/FormInput';
import PasswordStrengthIndicator from '../../components/ui/PasswordStrengthIndicator';
import { apiFetch } from '../../config/api';
import { provisionLoudaSession } from '../../bridge/connector.js';

export default function LoginForm({
  switchToSignup,
  switchToForgotPassword,
  savedAccounts,
  onAutoLogin,
  onRemoveAccount,
  redirect,
}) {
  const [identifier, setIdentifier] = useState(() => {
    try { return sessionStorage.getItem('textmob:loginHint') || ''; } catch { return ''; }
  });
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleLogin(id, pw) {
    setLoading(true);
    try {
      const res = await apiFetch('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: id, password: pw, remember: rememberMe }),
      });
      const data = await res.json();
      if (!res.ok) {
        window.showNotification({
          title: 'Login Failed',
          message: data.error || "Please try again.",
          type: 'error',
        });
        return;
      }
      provisionLoudaSession(); // auto-log in Louda in the background (page redirects right after)
      
      // Reset feed state to prevent "failed to fetch" or stale posts from previous user
      window.__feedState = {
        activeTab: 'foryou',
        foryou: { posts: [], page: 1, hasMore: true, scrollY: 0 },
        following: { posts: [], page: 1, hasMore: true, scrollY: 0 }
      };

      // Wipe API response cache so cached posts/suggestions from the previous user never render
      try {
        Object.keys(localStorage).filter(k => k.startsWith('tmob_cache_')).forEach(k => localStorage.removeItem(k));
      } catch {}

      try { localStorage.removeItem('pendingRedirect'); } catch {}
      window.location.href = redirect || '/';
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  function onSubmit() {
    if (!identifier || !password) {
      window.showNotification({ title: 'Incomplete', message: 'Please fill in all fields', type: 'error' });
      return;
    }
    handleLogin(identifier, password);
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Welcome back</h2>
        <p className="text-xs text-gray-400 mt-0.5">Sign in to continue to Textmob</p>
      </div>

      <div className="flex flex-col gap-3">
        <FormInput placeholder="Email, username, or phone" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
        <FormInput type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <div
            onClick={() => setRememberMe((v) => !v)}
            className={`w-4 h-4 rounded border flex items-center justify-center transition-colors cursor-pointer ${rememberMe ? 'bg-brand-600 border-brand-600' : 'bg-white border-gray-300'}`}
          >
            {rememberMe && (
              <svg viewBox="0 0 24 24" className="w-3 h-3 text-white" fill="none" stroke="currentColor" strokeWidth="3">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            )}
          </div>
          <span className="text-xs text-gray-600 font-medium">Remember me</span>
        </label>
        <button type="button" onClick={switchToForgotPassword} disabled={loading} className="text-xs font-semibold text-brand-600 hover:underline">
          Forgot password?
        </button>
      </div>

      <button onClick={onSubmit} disabled={loading} className="w-full h-11 rounded-full bg-brand-600 text-white text-sm font-bold active:scale-[0.98] disabled:opacity-50 transition-colors">
        {loading ? 'Signing in…' : 'Sign in'}
      </button>

      <div className="flex items-center gap-3">
        <div className="flex-1 h-px bg-gray-100" />
        <span className="text-[11px] text-gray-400 font-medium">or</span>
        <div className="flex-1 h-px bg-gray-100" />
      </div>

      <button onClick={switchToSignup} className="w-full h-11 rounded-full border border-gray-200 text-sm font-bold text-gray-700 hover:bg-gray-50 active:scale-[0.98] active:bg-gray-100 transition-colors">
        Create account
      </button>

      {savedAccounts.length > 0 && (
        <button
          onClick={() => window.dispatchEvent(new CustomEvent('show-manage-accounts'))}
          className="lg:hidden text-xs text-gray-400 text-center active:opacity-70 transition-opacity"
        >
          Switch account ({savedAccounts.length} saved)
        </button>
      )}
    </div>
  );
}
