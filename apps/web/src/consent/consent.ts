// The buyer's cookie choice (john, 18 Oct 2026: ask first). Necessary cookies are always on;
// Personalization, the behaviour cookie of the engagement module, and Analytics (Google Analytics,
// only where a measurement ID is set) wait for Accept, and so does remembering the campaign link a
// buyer came by (only where the Market counts links; owner decision 24 Dec 2026), and so does quick
// sign-in with Google (only while One Tap is on; guest sign-up PR 4.1c): Google learns of the visit
// as soon as its script loads. The choice
// is kept per browser in the necessary cookie `sf-consent`; a signed-in customer's choice moves
// to their account when the personalization API offers it.

export const CONSENT_COOKIE = 'sf-consent';

/** Raise when the cookie categories change, so every buyer is asked again. */
export const CONSENT_VERSION = 2;

export const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** The behaviour cookie the engagement API sets, one per Market (`__Host-engagement-guest-AU`). */
export const ENGAGEMENT_COOKIE_PREFIX = '__Host-engagement-guest-';

/** The Google Analytics cookies: `_ga` and one `_ga_<stream>` per measurement ID. */
export const isAnalyticsCookie = (name: string): boolean =>
  name === '_ga' || name.startsWith('_ga_');

/** The cookie Google's One Tap script keeps on this site: when its window was closed. */
export const ONE_TAP_STATE_COOKIE = 'g_state';

export type Consent = {
  readonly personalization: boolean;
  readonly analytics: boolean;
  /** Counting sales of campaign links; absent: this buyer was never asked. */
  readonly campaigns?: boolean;
  /** Quick sign-in with Google (One Tap); absent: this buyer was never asked. */
  readonly google?: boolean;
};

/**
 * `v2.p1.a1` (accepted), `v2.p0.a0` (rejected) or a mix; `.c1` or `.c0` follows only for a buyer
 * who was asked about campaign links, so where the Market counts none nobody is asked again. The same
 * holds for `.g1` or `.g0`, quick sign-in with Google.
 */
export const consentValue = (consent: Consent): string =>
  `v${CONSENT_VERSION}.p${consent.personalization ? 1 : 0}.a${consent.analytics ? 1 : 0}` +
  (consent.campaigns === undefined ? '' : `.c${consent.campaigns ? 1 : 0}`) +
  (consent.google === undefined ? '' : `.g${consent.google ? 1 : 0}`);

/** The saved choice, or null when the buyer has not chosen under the current categories. */
export function consentOf(value: string | undefined): Consent | null {
  // A v1 value (`v1.p1`) has no analytics answer: the buyer is asked again.
  const match = /^v(\d+)\.p([01])\.a([01])(?:\.c([01]))?(?:\.g([01]))?$/.exec(value ?? '');
  if (match === null || Number(match[1]) !== CONSENT_VERSION) return null;
  return {
    personalization: match[2] === '1',
    analytics: match[3] === '1',
    ...(match[4] === undefined ? {} : { campaigns: match[4] === '1' }),
    ...(match[5] === undefined ? {} : { google: match[5] === '1' }),
  };
}

/**
 * Whether the cookie bar must ask: no choice yet, or none about the campaign links counted here or
 * the quick sign-in with Google that is on here.
 */
export const mustAsk = (
  consent: Consent | null,
  campaignsAvailable: boolean,
  googleAvailable = false,
): boolean =>
  consent === null ||
  (campaignsAvailable && consent.campaigns === undefined) ||
  (googleAvailable && consent.google === undefined);
