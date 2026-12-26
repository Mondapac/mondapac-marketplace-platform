import { storefrontApiConfig } from '../../../../src/storefront/config.ts';
import { relaySession } from '../../../../src/storefront/session-relay.ts';

export const dynamic = 'force-dynamic';

/**
 * A step of the sign-up popup: `POST /api/popup/sign-up-step` goes to the API's
 * `engagement/sign-up-steps` through the site's one relay, with the rules of `/api/popup/event`.
 * Under Global Privacy Control nothing goes on, whatever the page sent.
 */
export function POST(request: Request) {
  if (request.headers.get('sec-gpc') === '1') return new Response(null, { status: 204 });
  return relaySession(storefrontApiConfig(), request, ['engagement', 'sign-up-steps']);
}
