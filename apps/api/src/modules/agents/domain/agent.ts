import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

/**
 * The agent profile (ADR-0045 decisions 3 and 8; data design 2.2): one per agent account, written
 * by the join. The business identifier is sealed under the agent account's data key and indexed by
 * an HMAC under the agents key ring; it never reaches an event, an audit row or a log.
 */
export interface AgentRecord {
  readonly agentId: Id<'Agent'>;
  readonly accountId: Id<'Account'>;
  /** As identity accepted it for the account (1 to 120 characters). */
  readonly displayName: string;
  readonly identifier: {
    readonly scheme: string;
    /** The `v1.` envelope of the subject key service. */
    readonly sealed: string;
    readonly hmac: Uint8Array;
    readonly hmacKeyId: string;
  };
  readonly taxRegistered: boolean;
  readonly timeZone: string;
  readonly joinedViaCodeId: Id<'JoinCode'>;
  readonly createdAt: Temporal.Instant;
}

/** The longest IANA zone id agents keeps. */
const MAX_ZONE_LENGTH = 64;

/**
 * An IANA time zone id Temporal resolves to itself (ADR-0005 decision 1), or null: not text, too
 * long, an offset, or unknown. The agent's own zone is for display only.
 */
export function parseAgentTimeZone(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_ZONE_LENGTH) return null;
  if (/^[+-]/u.test(raw)) return null;
  try {
    const resolved =
      Temporal.Instant.from('2026-01-01T00:00:00Z').toZonedDateTimeISO(raw).timeZoneId;
    return !/^[+-]/u.test(resolved) && resolved.toLowerCase() === raw.toLowerCase()
      ? resolved
      : null;
  } catch {
    return null;
  }
}
