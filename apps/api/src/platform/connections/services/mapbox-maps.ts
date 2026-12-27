import type { ConnectionAsk, ConnectionProbe } from '../connection-probe';
import type { ConnectionField, ConnectionService } from '../connection-service';

/** Says whether a token is valid (https://docs.mapbox.com/api/accounts/tokens/); fixed in code. */
const TOKENS_URL = 'https://api.mapbox.com/tokens/v2';
/** What it answers, always with 200, for a token that does not work (any more). */
const REFUSALS: ReadonlySet<unknown> = new Set([
  'TokenMalformed',
  'TokenInvalid',
  'TokenExpired',
  'TokenRevoked',
]);

/** The `code` of the answer about one token, or null. */
async function codeOf(token: string, ask: ConnectionAsk): Promise<unknown> {
  const answer = await ask({
    url: `${TOKENS_URL}?${new URLSearchParams({ access_token: token }).toString()}`,
    headers: { accept: 'application/json' },
  });
  if (answer?.status !== 200) return null;
  try {
    return (JSON.parse(answer.text) as { readonly code?: unknown } | null)?.code ?? null;
  } catch {
    return null;
  }
}

/** Both tokens are asked about, one after the other; whether a token allows our hosts is not known. */
const probe: ConnectionProbe = async (values, ask) => {
  const codes: unknown[] = [];
  for (const token of new Set([values['site-token']!, values['panel-token']!])) {
    const code = await codeOf(token, ask);
    if (REFUSALS.has(code)) return 'refused';
    codes.push(code);
  }
  return codes.every((code) => code === 'TokenValid') ? 'working' : 'no-answer';
};

/** A public token (`pk.`) alone: every visitor's browser gets it, so a secret one (`sk.`) never fits. */
const token = (code: string): ConnectionField => ({
  code,
  kind: 'public',
  pattern: /^pk\.[A-Za-z0-9._-]{20,400}$/,
});

const style = (code: string, name: string): ConnectionField => ({
  code,
  kind: 'public',
  pattern: /^mapbox:\/\/styles\/[a-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}$/,
  fallback: `mapbox://styles/mapbox/${name}`,
});

/**
 * The browser tokens of the maps (ADR-0048, ADR-0074): the buyer site's and the admin panel's, and the
 * styles they draw. The site and the panel hold their tokens of before in their own environment, not
 * in the API's, so there is no server value here: `not-set` tells them to use it.
 */
export const MAPBOX_MAPS_CONNECTION: ConnectionService = {
  code: 'mapbox-maps',
  scope: 'site',
  fields: [
    token('site-token'),
    token('panel-token'),
    style('site-style', 'streets-v12'),
    style('panel-light-style', 'light-v11'),
    style('panel-dark-style', 'dark-v11'),
  ],
  highRisk: () => false,
  serverValues: () => null,
  probe,
};
