import 'server-only';
import { cookies, headers } from 'next/headers';
import { getLocale } from 'next-intl/server';
import { cache } from 'react';
import { CONSENT_COOKIE, consentOf } from '../consent/consent.ts';
import { apiGet, apiSendWith } from './api.ts';
import { storefrontApiConfig, storefrontHostFor } from './config.ts';
import { categoriesOf } from './home-source.ts';
import { keepInfoAnswer } from './info-page-source.ts';
import { categoriesPath } from './language-query.ts';
import { photoUrls } from './photo-source.ts';
import type { PhotoUrl } from './photos.ts';
import { showcasesOf, type ShowcaseLookups } from './showcase-source.ts';
import { sessionCookieNames } from './session-relay.ts';
import type { ShowcaseView } from './types.ts';

// The cards of a personal showcase (for you, recently viewed; showcases phase 5) for the buyer who
// asked, read on the server while the page streams (`GET search/showcases/:id/personal`). The
// shared answer of the page holds only the showcase's look; these cards are this buyer's and are
// never shared: the read goes past the page-read cache, the page is rendered per request
// (`private, no-store`), and only the session and the engagement guest cookie cross. Nothing is
// read unless the buyer accepted Personalization in the cookie bar and the browser does not send
// Global Privacy Control; the API checks the same again (and a customer's own switch).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Whether this request may read personal cards: Personalization accepted, no `Sec-GPC: 1`. */
export function personalReadAllowed(
  consentCookie: string | undefined,
  globalPrivacyControl: string | null,
): boolean {
  return consentOf(consentCookie)?.personalization === true && globalPrivacyControl !== '1';
}

/** The Cookie header for the read: only the Market's session and engagement guest cookies. */
export function personalCookieHeader(
  all: readonly { readonly name: string; readonly value: string }[],
  marketId: string,
): string | null {
  const names = sessionCookieNames(marketId);
  const kept = all
    .filter(({ name }) => name === names.session || name === names.engagementGuest)
    .map(({ name, value }) => `${name}=${value}`);
  return kept.length === 0 ? null : kept.join('; ');
}

/**
 * The filled showcase of a personal answer (`{ now, timeZone, showcase }`), checked like every
 * other showcase; null when the API shows nothing to this buyer or a card is out of shape.
 */
export function personalShowcaseOf(
  body: unknown,
  id: string,
  lookups: ShowcaseLookups,
  photo: PhotoUrl | null,
  serverNow: number,
): ShowcaseView | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const answer = body as Record<string, unknown>;
  if (typeof answer.showcase !== 'object' || answer.showcase === null) return null;
  const [view] = showcasesOf(
    { now: answer.now, timeZone: answer.timeZone, showcases: [answer.showcase] },
    lookups,
    photo,
    serverNow,
  );
  // Only the showcase asked for, and only with cards: a personal place is never drawn empty.
  if (view === undefined || view.id !== id.toLowerCase() || view.items.length === 0) return null;
  return view;
}

/** The Cookie header of a personal read for this request, or null when no read may be made. */
async function personalRequestCookie(): Promise<string | null> {
  const config = storefrontApiConfig();
  if (config === null) return null;
  const [jar, incoming] = await Promise.all([cookies(), headers()]);
  if (!personalReadAllowed(jar.get(CONSENT_COOKIE)?.value, incoming.get('sec-gpc'))) return null;
  const host = storefrontHostFor(config, incoming.get('host'));
  if (host === undefined) return null;
  // A guest without the behaviour cookie has viewed nothing yet: no read at all.
  return personalCookieHeader(jar.getAll(), host.marketId);
}

/** Whether this buyer may get personal cards, so the page keeps their place while they load. */
export async function personalPlaceExpected(): Promise<boolean> {
  try {
    return (await personalRequestCookie()) !== null;
  } catch {
    return false;
  }
}

async function readPersonalShowcase(id: string): Promise<ShowcaseView | null> {
  if (!UUID.test(id)) return null;
  const config = storefrontApiConfig();
  if (config === null) return null;
  const cookie = await personalRequestCookie();
  if (cookie === null) return null;
  const [incoming, language] = await Promise.all([headers(), getLocale()]);
  const [answer, tree, photo] = await Promise.all([
    apiSendWith<unknown>(config, incoming, `search/showcases/${id.toLowerCase()}/personal`, {
      method: 'GET',
      headers: { cookie, 'engagement-consent': 'granted' },
    }),
    apiGet<unknown>(categoriesPath(language), { share: keepInfoAnswer }),
    photoUrls(),
  ]);
  if (answer.kind !== 'ok') return null;
  return personalShowcaseOf(
    answer.body,
    id,
    categoriesOf(tree.kind === 'ok' ? tree.body : null),
    photo,
    Date.now(),
  );
}

/** {@link readPersonalShowcase}, once per request and showcase. Never throws. */
export const loadPersonalShowcase = cache(async (id: string): Promise<ShowcaseView | null> => {
  try {
    return await readPersonalShowcase(id);
  } catch {
    return null;
  }
});
