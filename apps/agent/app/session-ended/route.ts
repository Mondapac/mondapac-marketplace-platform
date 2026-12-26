import { MissingClientAddressError } from '@mondapac/panel-server';
import { RETURN_TO_PARAM, safeReturnTo, withReturnTo } from '@mondapac/panel-server/return-to';
import { panelConfig } from '../../src/server/config.ts';
import { isSessionSetCookie, panelHostFor, upstreamHeaders } from '../../src/server/bff.ts';

/**
 * Where a page lands when the API rejected the session cookie. Server components cannot set
 * cookies, so this handler asks the API once more and relays whatever `Set-Cookie` it answers
 * with (the clearing of the rejected cookie), then sends the browser to the sign-in page with the
 * "session ended" notice (ADR-0034 decision 4).
 */
export async function GET(request: Request): Promise<Response> {
  const config = panelConfig();
  const host = panelHostFor(config, request.headers.get('host'));
  if (host === undefined) return new Response(null, { status: 404 });
  const next = new URL(request.url).searchParams.get(RETURN_TO_PARAM);
  const headers = new Headers({
    location: `${host.origin}${withReturnTo('/sign-in?notice=session-ended', next)}`,
  });
  headers.set('cache-control', 'private, no-store');
  try {
    const upstream = await fetch(`${config.apiBaseUrl}/identity/agent/session`, {
      headers: upstreamHeaders(request, host, config),
      cache: 'no-store',
      redirect: 'manual',
    });
    // Only the portal's own session cookie is relayed (its clearing), as in the relay.
    const cookies = upstream.headers
      .getSetCookie()
      .filter((cookie) => isSessionSetCookie(cookie, host.marketId));
    // The session is fine after all (for example a link followed from another site): no notice.
    if (upstream.ok && cookies.length === 0) {
      return new Response(null, {
        status: 303,
        headers: {
          location: `${host.origin}${safeReturnTo(next) ?? '/'}`,
          'cache-control': 'private, no-store',
        },
      });
    }
    for (const cookie of cookies) headers.append('set-cookie', cookie);
  } catch (error) {
    if (error instanceof MissingClientAddressError) {
      console.log(JSON.stringify({ msg: 'panel.session-ended.client-address-missing' }));
    }
    // The API is unreachable: the notice still tells the truth about the page the user left.
  }
  return new Response(null, { status: 303, headers });
}

/** A form sent before the page's script ran comes here as the POST its page redirected (307). */
export const POST = GET;
