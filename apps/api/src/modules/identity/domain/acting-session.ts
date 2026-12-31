import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';

/**
 * "Login as Seller" (SEL-08, ADR-0088): one opening of an approved seller's panel by one admin,
 * view only. It is never a {@link Session}: a table, a token and a lifetime of its own.
 */

/** Why the admin opens the panel. A closed list, so nobody writes a customer's details into it. */
export const SELLER_PANEL_REASONS = [
  'support-request',
  'fault-check',
  'compliance-check',
  'other',
] as const;
export type SellerPanelReason = (typeof SELLER_PANEL_REASONS)[number];

export function isSellerPanelReason(value: unknown): value is SellerPanelReason {
  return (SELLER_PANEL_REASONS as readonly unknown[]).includes(value);
}

/** Why an opening ended. */
export const ACTING_ENDED_REASONS = [
  /** The admin pressed Close. */
  'closed',
  /** The admin opened a seller's panel again. */
  'replaced',
  /** The admin session it came from ended, or every session of that admin did. */
  'admin-session-ended',
  /** The Seller Owner's sessions were ended (a new password, a second factor change, a disable). */
  'owner-sessions-ended',
  /** The seller was suspended, rejected or erased. */
  'seller-access-changed',
  /** The admin no longer holds the permission. */
  'permission-lost',
  /** Its time ran out. */
  'expired',
] as const;
export type ActingEndedReason = (typeof ACTING_ENDED_REASONS)[number];

/** The hand-over token in the link lives this long and works once. */
export const HANDOVER_SECONDS = 60;
/** An opening ends after this long, whatever the admin does (the table's CHECK holds it too). */
export const ACTING_ABSOLUTE_SECONDS = 30 * 60;
/** And after this long without a request. */
export const ACTING_IDLE_SECONDS = 15 * 60;
/** At most this many openings per admin in one hour. */
export const ACTING_OPENINGS_PER_HOUR = 20;

export interface ActingSession {
  readonly id: Id<'Session'>;
  readonly marketId: MarketId;
  readonly adminAccountId: Id<'Account'>;
  readonly adminSessionId: Id<'Session'>;
  readonly sellerId: Id<'Seller'>;
  readonly ownerAccountId: Id<'Account'>;
  readonly reason: SellerPanelReason;
  readonly handoverExpiresAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly lastSeenAt: Temporal.Instant;
  readonly idleTimeoutSeconds: number;
  readonly absoluteExpiresAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
}

/** Opens one; it never outlives the admin session it comes from. */
export function openActingSession(input: {
  readonly id: Id<'Session'>;
  readonly marketId: MarketId;
  readonly adminAccountId: Id<'Account'>;
  readonly adminSessionId: Id<'Session'>;
  readonly adminSessionExpiresAt: Temporal.Instant;
  readonly sellerId: Id<'Seller'>;
  readonly ownerAccountId: Id<'Account'>;
  readonly reason: SellerPanelReason;
  readonly now: Temporal.Instant;
}): ActingSession {
  const { adminSessionExpiresAt, now, ...rest } = input;
  const longest = now.add({ seconds: ACTING_ABSOLUTE_SECONDS });
  return Object.freeze({
    ...rest,
    handoverExpiresAt: now.add({ seconds: HANDOVER_SECONDS }),
    createdAt: now,
    lastSeenAt: now,
    idleTimeoutSeconds: ACTING_IDLE_SECONDS,
    absoluteExpiresAt:
      Temporal.Instant.compare(adminSessionExpiresAt, longest) < 0
        ? adminSessionExpiresAt
        : longest,
    endedAt: null,
  });
}

/** Whether it may still authenticate a request: not ended, inside both lifetimes. */
export function actingSessionIsLive(session: ActingSession, now: Temporal.Instant): boolean {
  if (session.endedAt !== null) return false;
  if (Temporal.Instant.compare(now, session.absoluteExpiresAt) >= 0) return false;
  const idleEnds = session.lastSeenAt.add({ seconds: session.idleTimeoutSeconds });
  return Temporal.Instant.compare(now, idleEnds) < 0;
}

/**
 * Whether a bulk end of an account's sessions (a new password, a second factor change, a sign-out
 * everywhere) came at or after the opening, so the opening must not go on.
 */
export function endedByAccount(
  session: ActingSession,
  sessionsInvalidatedAt: Temporal.Instant | null,
): boolean {
  return (
    sessionsInvalidatedAt !== null &&
    Temporal.Instant.compare(sessionsInvalidatedAt, session.createdAt) >= 0
  );
}

/** The pages the audit log names, as codes. `other` is a page nobody named yet, never nothing. */
export const SELLER_PANEL_VIEWS = [
  'dashboard',
  'tasks',
  'orders',
  'order',
  'products',
  'product',
  'offers',
  'offer',
  'stock',
  'earnings',
  'payouts',
  'payout',
  'commission',
  'reviews',
  'certificates',
  'certificate',
  'store-profile',
  'store-hours',
  'performance',
  'settings',
  'other',
] as const;
export type SellerPanelView = (typeof SELLER_PANEL_VIEWS)[number];
