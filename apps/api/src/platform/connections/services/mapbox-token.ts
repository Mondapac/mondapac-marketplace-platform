import type { ConnectionAsk } from '../connection-probe';

/** Says whether a token is valid (https://docs.mapbox.com/api/accounts/tokens/); fixed in code. */
const TOKENS_URL = 'https://api.mapbox.com/tokens/v2';
/** What it answers, always with 200, for a token that does not work (any more). */
const REFUSALS: ReadonlySet<unknown> = new Set([
  'TokenMalformed',
  'TokenInvalid',
  'TokenExpired',
  'TokenRevoked',
]);

/** Asks Mapbox about one token; what the token may be used for is not part of the answer. */
export async function mapboxTokenOutcome(
  token: string,
  ask: ConnectionAsk,
): Promise<'working' | 'refused' | 'no-answer'> {
  const answer = await ask({
    url: `${TOKENS_URL}?${new URLSearchParams({ access_token: token }).toString()}`,
    headers: { accept: 'application/json' },
  });
  if (answer?.status !== 200) return 'no-answer';
  let code: unknown;
  try {
    code = (JSON.parse(answer.text) as { readonly code?: unknown } | null)?.code;
  } catch {
    return 'no-answer';
  }
  if (REFUSALS.has(code)) return 'refused';
  return code === 'TokenValid' ? 'working' : 'no-answer';
}
