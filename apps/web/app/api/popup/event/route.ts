import { storefrontApiConfig } from '../../../../src/storefront/config.ts';
import { relaySession } from '../../../../src/storefront/session-relay.ts';

export const dynamic = 'force-dynamic';

/**
 * A popup was shown, used or closed: `POST /api/popup/event` goes to the API's
 * `engagement/popups` through the site's one relay, with its rules (same origin only, a small JSON
 * body, no cookie either way for this path, `Sec-GPC` passed on).
 */
export function POST(request: Request) {
  return relaySession(storefrontApiConfig(), request, ['engagement', 'popups']);
}
