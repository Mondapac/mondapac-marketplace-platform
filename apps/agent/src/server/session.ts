import 'server-only';
import { REQUESTED_PATH_HEADER, withReturnTo } from '@mondapac/panel-server/return-to';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { panelHostFor, sessionCookieName } from './bff.ts';
import { panelConfig } from './config.ts';
import { serverGet } from './server-fetch.ts';

/** The signed-in agent's own summary (`GET identity/agent/session`): allowed fields only. */
export interface AgentSession {
  readonly accountId: string;
  readonly population: 'agent';
  readonly secondFactorActive: boolean;
  /** The previous successful sign-in (ISO 8601, UTC), or null when none is on record. */
  readonly lastSignInAt: string | null;
  readonly email: string;
  readonly displayName: string;
  /** The holder's own IANA time zone, or null when none was chosen. */
  readonly timezone: string | null;
  /** The holder's panel language code, or null when none was chosen. */
  readonly locale: string | null;
  /** The Market's IANA zone: the fallback for a holder with no zone of their own (ADR-0005). */
  readonly marketTimezone: string;
  readonly csrfToken: string;
}

/**
 * The session read runs before anything of the portal is sent, so a slow API would leave a blank
 * tab. After this long the read counts as `unavailable` and the page shows its error with a retry.
 */
export const SESSION_READ_TIMEOUT_MS = 5_000;

export type SessionRead =
  | { readonly kind: 'signed-in'; readonly session: AgentSession }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

/** Reads the agent's summary for the page being rendered; one read per request (`cache`). */
export const readSession = cache(async (): Promise<SessionRead> => {
  const read = await serverGet<AgentSession>('identity/agent/session', {
    timeoutMs: SESSION_READ_TIMEOUT_MS,
  });
  if (read.kind === 'ok') return { kind: 'signed-in', session: read.body };
  return read.kind === 'signed-out' ? { kind: 'signed-out' } : { kind: 'unavailable' };
});

/**
 * The session for a page that needs one: signed-out visitors are sent to sign-in (through
 * `/session-ended` when the browser held a cookie the API rejected). `unavailable` is for the
 * page to show as an error.
 */
export async function requireSession(): Promise<
  { readonly kind: 'ok'; readonly session: AgentSession } | { readonly kind: 'unavailable' }
> {
  const read = await readSession();
  if (read.kind === 'signed-out') {
    const jar = await cookies();
    const incoming = await headers();
    // Only this host's Market cookie counts: another Market's cookie is not a session that ended.
    const host = panelHostFor(panelConfig(), incoming.get('host'));
    const hadSession = host !== undefined && jar.has(sessionCookieName(host.marketId));
    // Keeps the page asked for, so sign-in can open it again (checked again on the way back).
    const requested = incoming.get(REQUESTED_PATH_HEADER);
    redirect(withReturnTo(hadSession ? '/session-ended' : '/sign-in', requested));
  }
  return read.kind === 'signed-in'
    ? { kind: 'ok', session: read.session }
    : { kind: 'unavailable' };
}
