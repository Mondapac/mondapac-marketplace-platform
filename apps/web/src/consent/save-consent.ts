'use server';

import { cookies, headers } from 'next/headers';
import {
  CAMPAIGN_COOKIE,
  CAMPAIGN_COOKIE_OPTIONS,
  CAMPAIGN_MAX_AGE_SECONDS,
  isLinkSlug,
  rememberedLink,
} from '../campaign-link/campaign-link.ts';
import { loadLinkCounting } from '../campaign-link/link-counting.ts';
import { analyticsIdOf } from '../analytics/ga4-config.ts';
import { loadOneTapAvailable } from '../one-tap/one-tap-source.ts';
import { loadSiteSeo } from '../seo/seo-settings.ts';
import {
  CONSENT_COOKIE,
  CONSENT_MAX_AGE_SECONDS,
  ENGAGEMENT_COOKIE_PREFIX,
  ONE_TAP_STATE_COOKIE,
  consentValue,
  isAnalyticsCookie,
} from './consent.ts';

/**
 * Keeps the buyer's choice. Without Personalization the behaviour cookie goes too: it is
 * HttpOnly, so only a response can remove it, and the engagement API sets it only on a call
 * that carries the consent header (src/storefront/engagement.ts). Without Analytics the Google
 * cookies (`_ga`, `_ga_*`) go in the same response; the tag sets them host-only
 * (src/analytics/ga4.tsx), so expiring them here removes them. Analytics is kept off where the
 * Market has no measurement ID: there is nothing to agree to. The same holds for campaign links
 * where the Market counts none. Agreeing to them keeps the link the buyer came by (`link`, from the
 * page's memory; the API checks it at checkout); refusing removes one kept before. Quick sign-in with
 * Google is kept the same way, only while it is on; refusing removes the cookie of Google's window.
 * `google` is null when the buyer was not asked: the page was drawn while it was off. Then no answer is
 * kept, and the bar asks later.
 */
export async function saveConsent(
  personalization: boolean,
  analytics: boolean,
  campaigns = false,
  link: string | null = null,
  google: boolean | null = null,
): Promise<void> {
  if (
    [personalization, analytics, campaigns, google ?? false].some(
      (choice) => typeof choice !== 'boolean',
    )
  ) {
    throw new TypeError('consent');
  }
  const [jar, incoming, site, counting, oneTap] = await Promise.all([
    cookies(),
    headers(),
    loadSiteSeo(),
    loadLinkCounting(),
    loadOneTapAvailable(),
  ]);
  const analyticsOn = analytics && analyticsIdOf(site, incoming.get('host')) !== null;
  const choice = {
    personalization,
    analytics: analyticsOn,
    ...(counting ? { campaigns } : {}),
    ...(oneTap && google !== null ? { google } : {}),
  };
  jar.set(CONSENT_COOKIE, consentValue(choice), {
    path: '/',
    maxAge: CONSENT_MAX_AGE_SECONDS,
    sameSite: 'lax',
    secure: true,
    httpOnly: true,
  });
  const campaignsOn = counting && campaigns;
  if (campaignsOn && isLinkSlug(link) && incoming.get('sec-gpc') !== '1') {
    jar.set(CAMPAIGN_COOKIE, rememberedLink(link, Date.now()), {
      ...CAMPAIGN_COOKIE_OPTIONS,
      maxAge: CAMPAIGN_MAX_AGE_SECONDS,
    });
  }
  for (const { name } of jar.getAll()) {
    const goes =
      (!personalization && name.startsWith(ENGAGEMENT_COOKIE_PREFIX)) ||
      (!analyticsOn && isAnalyticsCookie(name)) ||
      (!campaignsOn && name === CAMPAIGN_COOKIE) ||
      (!(oneTap && google === true) && name === ONE_TAP_STATE_COOKIE);
    if (goes)
      jar.set(name, '', { path: '/', maxAge: 0, sameSite: 'lax', secure: true, httpOnly: true });
  }
}
