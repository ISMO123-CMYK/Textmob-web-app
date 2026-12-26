// Louda's legacy user directory can miss users who signed up in TextDB.
export async function resolveLoudaProfile(
  username: string,
  response: Response,
  loadTextmob: () => Promise<any>,
) {
  const verified = await response.json().catch(() => null);
  const missing = response.status === 404 &&
    /^Textmob user not found\.?$/i.test(verified?.error || verified?.message || '');
  if (!missing && (!response.ok || !verified || verified.error)) {
    throw new Error(verified?.error || 'Messaging is temporarily unavailable. Try again.');
  }
  const profile = missing ? await loadTextmob() : verified.textmobUser;
  if (!profile || profile.error || profile.username !== username || String(profile.disabled) === 'true') {
    throw new Error('Could not confirm the Textmob profile. Please try again.');
  }
  if (missing) return { textmobUser: profile, alreadyInLouda: false, loudaUserId: null };
  if (verified.alreadyInLouda && !verified.loudaUserId) {
    throw new Error('Could not confirm the messaging account. Please try again.');
  }
  return verified;
}
