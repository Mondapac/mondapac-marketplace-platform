/** Where the panel goes when a visit is over: the page says that it has ended. */
export const SUPPORT_CLOSED_PATH = '/support-session?closed=1';

const KEY = 'mondapac.support-visit';

/**
 * This tab shows a support visit ("Login as Seller", SEL-08). Kept for the tab only, and it holds
 * nothing but that: when the server ends the visit (15 minutes without use), the sign-in page can
 * send the admin to "The visit has ended" instead of asking for a seller's password.
 */
export function rememberSupportVisit(): void {
  try {
    window.sessionStorage.setItem(KEY, '1');
  } catch {
    // Storage is off: the sign-in page shows, which is only less clear.
  }
}

/** Forgets the visit; answers whether there was one. */
export function forgetSupportVisit(): boolean {
  try {
    const was = window.sessionStorage.getItem(KEY) !== null;
    window.sessionStorage.removeItem(KEY);
    return was;
  } catch {
    return false;
  }
}
