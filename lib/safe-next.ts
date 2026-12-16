// ============================================================================
// [AUTH] Where to go after signing in (?next=...). Only paths inside this app
// are allowed ("/invite/abc"), never another website ("//evil.com",
// "https://..."), so a link can't use sign-in to send people elsewhere.
// ============================================================================

export function safeNext(raw: string | null | undefined, fallback = '/projects'): string {
  if (!raw) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  return raw;
}

/** Reads ?next= from the current browser URL (client components only). */
export function nextFromLocation(fallback = '/projects'): string {
  if (typeof window === 'undefined') return fallback;
  return safeNext(new URLSearchParams(window.location.search).get('next'), fallback);
}
