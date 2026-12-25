import 'server-only';
import { consentOf } from '../consent/consent.ts';
import { apiSendWith } from '../storefront/api.ts';
import type { StorefrontApiConfig } from '../storefront/config.ts';
import {
  CAMPAIGN_COOKIE,
  CAMPAIGN_COOKIE_OPTIONS,
  CAMPAIGN_MAX_AGE_SECONDS,
  PENDING_LINK_PARAM,
  isLinkSlug,
  rememberedLink,
} from './campaign-link.ts';

/** Where a link sends the browser, and the cookie to set with it, if any. */
export interface OpenedLink {
  /** A path of this site; never another host. */
  readonly location: string;
  readonly cookie: {
    readonly name: string;
    readonly value: string;
    readonly options: typeof CAMPAIGN_COOKIE_OPTIONS & { readonly maxAge: number };
  } | null;
}

const HOME: OpenedLink = { location: '/', cookie: null };

/** A person who opened the address: not a prefetch, an embedded frame, an image or a script. */
const isVisit = (headers: Headers): boolean =>
  headers.get('sec-fetch-mode') === 'navigate' &&
  headers.get('sec-fetch-dest') === 'document' &&
  !/prefetch|preview/iu.test(`${headers.get('sec-purpose')} ${headers.get('purpose')}`);

/** The path of an answer with `param` added, or null when it would leave this site. */
function pathOf(path: unknown, param: string | null): string | null {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  const base = 'http://site.invalid';
  if (!URL.canParse(path, base)) return null;
  const url = new URL(path, base);
  if (url.origin !== base || url.pathname.startsWith('//')) return null;
  if (param !== null) url.searchParams.set(PENDING_LINK_PARAM, param);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Opens `/go/<slug>`: asks the API for its page and counts the visit. A buyer who agreed gets the
 * link remembered; one who has not chosen gets it in the address, until the cookie bar is answered;
 * one who refused, or whose browser sends Global Privacy Control, gets only the page. A link that
 * is not known, or an API that does not answer, leads to the home page: a printed code never
 * shows an error.
 */
export async function openLink(
  config: StorefrontApiConfig | null,
  headers: Headers,
  consentCookie: string | undefined,
  slug: string,
  nowMilliseconds: () => number = Date.now,
): Promise<OpenedLink> {
  if (!isLinkSlug(slug)) return HOME;
  const privacy = headers.get('sec-gpc') === '1';
  const answer = await apiSendWith<{ readonly path?: unknown; readonly counts?: unknown }>(
    config,
    headers,
    'marketing/campaign-links/open',
    {
      method: 'POST',
      body: { slug, count: isVisit(headers) },
      ...(privacy ? { headers: { 'sec-gpc': '1' } } : {}),
    },
    nowMilliseconds,
  );
  if (answer.kind !== 'ok') return HOME;
  const counts = answer.body.counts === true && !privacy;
  const agreed = consentOf(consentCookie)?.campaigns;
  const location = pathOf(answer.body.path, counts && agreed === undefined ? slug : null);
  if (location === null) return HOME;
  if (!counts || agreed !== true) return { location, cookie: null };
  return {
    location,
    cookie: {
      name: CAMPAIGN_COOKIE,
      value: rememberedLink(slug, nowMilliseconds()),
      options: { ...CAMPAIGN_COOKIE_OPTIONS, maxAge: CAMPAIGN_MAX_AGE_SECONDS },
    },
  };
}
