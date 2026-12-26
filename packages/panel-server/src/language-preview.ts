// The staff preview of a language in a panel (ADR-0057 decision 10, translation plan 1.3 and 1.4),
// as the buyer site has it: an admin opens `/language-preview?token=…` from Settings > Languages,
// the panel's server swaps the one-time token for a preview cookie and sends the browser on to `/`
// without it. The preview changes the words and the direction only: whoever looks signs in to the
// panel as usual and sees what that account may see.
//
// Every answer is a 303 with `no-store` and `no-referrer`, so the token stays in no cache, leaves in
// no Referer header and does not remain in the address bar. No token or cookie is ever logged.

/** Where a preview link lands, and where Exit posts. */
export const PREVIEW_PATH = '/language-preview';
export const PREVIEW_EXIT_PATH = '/language-preview/exit';
/** The header the API reads the cookie value from (never a query: a query reaches logs). */
export const PREVIEW_HEADER = 'x-language-preview';

const COOKIE_VALUE = /^mlc1_[A-Za-z0-9_-]{43}$/u;
const LINK_TOKEN = /^mlp1_[A-Za-z0-9_-]{43}$/u;

/** The preview cookie of a Market (host-only, path `/`, Secure: the `__Host-` prefix). */
export const previewCookieName = (marketId: string): string =>
  `__Host-language-preview-${marketId}`;

/** A well-formed preview cookie value, or null. */
export const previewCookieValue = (value: string | null | undefined): string | null =>
  typeof value === 'string' && COOKIE_VALUE.test(value) ? value : null;

/** One POST to the preview routes of the API, without the visitor's session. Null: no answer. */
export type PreviewPost = (
  step: 'redeem' | 'end',
  body: Readonly<Record<string, string>> | null,
  headers: Readonly<Record<string, string>>,
) => Promise<{ readonly status: number; readonly body: unknown } | null>;

export interface PreviewHost {
  readonly origin: string;
  readonly marketId: string;
}

const onward = (host: PreviewHost, cookie?: string): Response =>
  new Response(null, {
    status: 303,
    headers: {
      location: `${host.origin}/`,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      ...(cookie === undefined ? {} : { 'set-cookie': cookie }),
    },
  });

const cookieLine = (marketId: string, value: string, maxAge: number): string =>
  `${previewCookieName(marketId)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

/** `GET /language-preview?token=…`: spend the link, set the preview cookie, go on to `/`. */
export async function answerPreviewLink(
  host: PreviewHost,
  url: URL,
  post: PreviewPost,
  now: () => number = Date.now,
): Promise<Response> {
  const token = url.searchParams.get('token');
  // A spent, expired or foreign link: no preview; an older preview of this browser stays.
  if (token === null || !LINK_TOKEN.test(token)) return onward(host);
  const answer = await post('redeem', { token }, {});
  if (answer?.status !== 200 || typeof answer.body !== 'object' || answer.body === null) {
    return onward(host);
  }
  const { cookie, expiresAt } = answer.body as { cookie?: unknown; expiresAt?: unknown };
  const value = previewCookieValue(typeof cookie === 'string' ? cookie : null);
  const ends = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
  const seconds = Math.floor((ends - now()) / 1000);
  if (value === null || !(seconds >= 1)) return onward(host);
  return onward(host, cookieLine(host.marketId, value, seconds));
}

/** `POST /language-preview/exit`: end the preview on the API, drop the cookie, go on to `/`. */
export async function answerPreviewExit(
  host: PreviewHost,
  request: { readonly headers: { get(name: string): string | null } },
  cookie: string | null | undefined,
  post: PreviewPost,
): Promise<Response> {
  // Only the panel's own Exit button. A browser sends both headers with a form; one that is absent
  // (an old browser) does not stop somebody from leaving a preview.
  const site = request.headers.get('sec-fetch-site');
  const origin = request.headers.get('origin');
  if ((site !== null && site !== 'same-origin') || (origin !== null && origin !== host.origin)) {
    return onward(host);
  }
  const value = previewCookieValue(cookie);
  if (value !== null) await post('end', null, { [PREVIEW_HEADER]: value });
  return onward(host, cookieLine(host.marketId, '', 0));
}
