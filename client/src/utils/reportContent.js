import { apiFetch } from '../config/api';

/**
 * Submit a bug/post/account report. The server also relays it to the owner's
 * Louda inbox as a DM from Louda AI.
 */
export async function reportContent({ reporter, target, type = 'profile', reason = 'other', details = '' }) {
  const res = await apiFetch('/report-content', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reporter, target, type, reason, details }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Could not submit report');
  }
  return res.json();
}
