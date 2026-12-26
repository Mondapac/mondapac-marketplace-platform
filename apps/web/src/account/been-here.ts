// A yes or no in this browser: somebody logged in here before. The sign-up popup then speaks to a
// buyer who may have an account already ("Log in or create an account") and leaves the browser out
// of the comparison (../popup/comparison-group.ts). It names nobody, is never sent anywhere, is
// written only by a log-in, ends after 90 days, and goes at log-out and when the buyer asks for
// their account to be deleted.

export const BEEN_HERE_KEY = 'mp-been-here';
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

export function rememberBeenHere(): void {
  try {
    window.localStorage.setItem(BEEN_HERE_KEY, JSON.stringify({ at: Date.now() }));
  } catch {
    // Storage is blocked: the popup speaks as to anybody.
  }
}

export function forgetBeenHere(): void {
  try {
    window.localStorage.removeItem(BEEN_HERE_KEY);
  } catch {
    // Nothing to forget.
  }
}

export function beenHere(): boolean {
  try {
    const raw = window.localStorage.getItem(BEEN_HERE_KEY);
    if (raw === null) return false;
    const { at } = (JSON.parse(raw) ?? {}) as { at?: unknown };
    const age = typeof at === 'number' ? Date.now() - at : -1;
    if (age >= 0 && age < KEEP_MS) return true;
  } catch {
    // Damaged or blocked: dropped below.
  }
  forgetBeenHere();
  return false;
}
