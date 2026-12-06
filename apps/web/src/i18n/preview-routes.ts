import 'server-only';
import { NextResponse } from 'next/server';
import { storefrontApiConfig, type StorefrontApiConfig } from '../storefront/config.ts';
import {
  endPreviewWith,
  previewCookieName,
  previewCookieValue,
  previewLinkToken,
  previewMarketOf,
  redeemPreviewWith,
} from './preview-source.ts';

// The two routes of a staff preview (ADR-0057 decision 10). Both answer a 303 to `/` (a relative
// Location: the host the buyer site sees never matters), `Cache-Control: no-store` and
// `Referrer-Policy: no-referrer`, so the link token never travels on in a Referer header or stays in
// a cache, and the address bar never keeps it.

interface Incoming {
  get(name: string): string | null;
}

export interface PreviewRouteDeps {
  readonly config: StorefrontApiConfig | null;
  readonly now: () => number;
}

export const previewRouteDeps = (): PreviewRouteDeps => ({
  config: storefrontApiConfig(),
  now: Date.now,
});

function onward(): NextResponse {
  const response = new NextResponse(null, { status: 303, headers: { location: '/' } });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

const clear = (response: NextResponse, name: string): void => {
  response.cookies.set({
    name,
    value: '',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
};

/** `GET /language-preview?token=…`: spend the link, set the preview cookie, go on to `/`. */
export async function answerPreviewLink(
  deps: PreviewRouteDeps,
  incoming: Incoming,
  url: URL,
): Promise<NextResponse> {
  const response = onward();
  const market = previewMarketOf(deps.config, incoming);
  if (market === undefined) return response;
  const name = previewCookieName(market);
  const token = previewLinkToken(url.searchParams.get('token'));
  const redeemed =
    token === null ? null : await redeemPreviewWith(deps.config, incoming, token, deps.now);
  if (redeemed === null) {
    // A spent, expired or foreign link: no preview; an older preview cookie of this browser stays.
    return response;
  }
  response.cookies.set({
    name,
    value: redeemed.cookie,
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(1, Math.floor((redeemed.expiresAt - deps.now()) / 1000)),
  });
  return response;
}

/** `POST /language-preview/exit`: end the preview on the API, drop the cookie, go on to `/`. */
export async function answerPreviewExit(
  deps: PreviewRouteDeps,
  incoming: Incoming,
  cookieValue: (name: string) => string | undefined,
): Promise<NextResponse> {
  const response = onward();
  // Only the site's own Exit button: a form posted from another site changes nothing.
  const site = incoming.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return response;
  const market = previewMarketOf(deps.config, incoming);
  if (market === undefined) return response;
  const name = previewCookieName(market);
  const cookie = previewCookieValue(cookieValue(name));
  if (cookie !== null) await endPreviewWith(deps.config, incoming, cookie, deps.now);
  clear(response, name);
  return response;
}

export { clear as clearPreviewCookie };
