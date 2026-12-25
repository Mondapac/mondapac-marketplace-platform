// Storefront feature switches. Each one stays off until john decides; change it here, nowhere else.

/**
 * The seller page's three performance rings (Satisfied, Arrived OK, As described), reviews v2
 * phase 2. On: a ring set shows only for a seller the reviews API answers a summary for, which it
 * does only while the Market's reviews switch is on and the seller has the Market minimum of rated
 * orders (10 in AU); otherwise nothing shows. Sample sellers keep their sample figures.
 */
export const SELLER_RATINGS_SHOWN = true;

/**
 * The "Top rated" order of the search results (reviews v2 phase 2). Off until john turns on the
 * Market's `search.ratingBoost` (AU.json, off) together with the reviews switch: the API refuses
 * `sort=top-rated` while the boost is off, so this switch and that setting go on together.
 */
export const TOP_RATED_SORT_SHOWN = false;

/**
 * The order page's "Tax invoice (PDF)" button. Off: it shows only when tax invoices are switched on
 * (tax stage 4 ships switched off), and that is not decided for buyers (handoffs/account.md).
 */
export const TAX_INVOICE_SHOWN = false;

/**
 * Log in or create an account with Google or Facebook (buyer sign-in phase 1, PR 3; john chose Google only on
 * 3 Dec). On: live, the button still shows only when the Market's providers read names Google,
 * which needs john's Google Cloud client (GOOGLE_SIGN_IN_CLIENT_ID and _SECRET) and the Market's
 * `identity.socialSignIn.google.redirectUri`. Without them nothing shows.
 */
export const SOCIAL_SIGN_IN_SHOWN = true;

/**
 * Log in with an emailed six-digit code first (buyer sign-in redesign, phase 2; john chose it on
 * 3 Dec). The password form stays one link away. A Market without the server feature answers
 * `email-code.unavailable` and the password form shows by itself.
 */
export const EMAIL_CODE_SIGN_IN_SHOWN = true;
