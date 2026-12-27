import type { ConnectionAsk, ConnectionCheckOutcome, ConnectionRequest } from '../connection-probe';

/** A record no courier has: asking for it changes nothing and reads nobody's data. */
export const UNKNOWN_RECORD = '00000000-0000-4000-8000-000000000000';

const denied = (status: number | undefined): boolean => status === 401 || status === 403;

/**
 * Tests a key by asking for a record that does not exist: "not found" means that the key was accepted.
 * A wrong address answers the same to everyone, so the question is repeated with a key that cannot be
 * right: only a service that refuses that one has really looked at ours.
 */
export async function probeByUnknownRecord(
  ask: ConnectionAsk,
  request: ConnectionRequest,
  withWrongKey: ConnectionRequest,
): Promise<ConnectionCheckOutcome> {
  const answer = await ask(request);
  if (denied(answer?.status)) return 'refused';
  if (answer?.status !== 404) return 'no-answer';
  return denied((await ask(withWrongKey))?.status) ? 'working' : 'no-answer';
}

/** The object in a JSON answer, or an empty one. */
export function jsonObject(text: string): Readonly<Record<string, unknown>> {
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** The Market's own value of an environment map, or undefined. */
export const ownValue = (
  map: Readonly<Record<string, string>>,
  marketId: string,
): string | undefined => (Object.hasOwn(map, marketId) ? map[marketId] : undefined);
