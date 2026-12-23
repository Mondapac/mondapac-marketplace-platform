/**
 * The page a buyer goes back to once they are signed in, kept in this browser while they are away
 * (at Google, or in their mailbox). A path of this site only, used once and never after its age.
 */

/**
 * A path of this site only: one slash first, never `//` or `/\` (those leave the site), and read
 * as a URL it stays here (a URL drops tabs and line breaks, so `/<tab>/host` is another site).
 */
function isLocalPath(path: string): boolean {
  if (!/^\/(?![/\\])/.test(path)) return false;
  const { origin } = window.location;
  return new URL(path, origin).origin === origin;
}

/** Which browser storage holds a path; a function, since reading a blocked storage throws. */
type Store = () => Storage;

/** Keeps the page the buyer is on, or forgets an earlier one when `usable` refuses this page. */
export function keepPath(store: Store, key: string, usable: (path: string) => boolean): void {
  try {
    const path = `${window.location.pathname}${window.location.search}`;
    if (!isLocalPath(path) || !usable(window.location.pathname)) {
      store().removeItem(key);
      return;
    }
    store().setItem(key, JSON.stringify({ path, at: Date.now() }));
  } catch {
    // Storage is blocked: the flow sends the buyer to its own fallback page.
  }
}

/** The kept page, once; null when there is none, it is too old or it is not a path of this site. */
export function takePath(store: Store, key: string, maxAgeMs: number): string | null {
  try {
    const raw = store().getItem(key);
    store().removeItem(key);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { path, at } = parsed as { path?: unknown; at?: unknown };
    if (typeof path !== 'string' || !isLocalPath(path)) return null;
    if (typeof at !== 'number') return null;
    const age = Date.now() - at;
    if (!(age >= 0 && age <= maxAgeMs)) return null;
    return path;
  } catch {
    return null;
  }
}

/** The page Create account was pressed on, for after the mailed confirmation link. */
const SIGN_UP_KEY = 'mp.sign-up-return';
/** The mailed link lives 24 hours; the rest leaves time to ask for a new one after it expired. */
const SIGN_UP_MAX_AGE_MS = 48 * 60 * 60 * 1000;
/** Pages of the mailed links and the sign-in redirect: nothing to go back to. */
const LINK_PAGE = /^\/account\/(confirm-email|confirm-email-change|reset-password|sign-in)\/?$/;

// localStorage, not this tab's session storage: the mailed link opens in a new tab.
const signUpStore: Store = () => window.localStorage;

/** Keeps the page a buyer creates an account on, until the mailed link is confirmed. */
export function keepSignUpPath(): void {
  // On a link page the earlier page stays kept: a buyer asking for a new link still goes back.
  if (LINK_PAGE.test(window.location.pathname)) return;
  keepPath(signUpStore, SIGN_UP_KEY, () => true);
}

/** The page the sign-up started on, once; null on another device or browser. */
export function takeSignUpPath(): string | null {
  return takePath(signUpStore, SIGN_UP_KEY, SIGN_UP_MAX_AGE_MS);
}
