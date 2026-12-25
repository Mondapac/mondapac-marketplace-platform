import type { Id, Temporal } from '@mondapac/shared-kernel';

/**
 * One customer as the admin Customers pages list them: the `customers.customer_directory` row.
 * PERSONAL DATA (the sign-in address and the display name): never logged, never in an event, an
 * audit row or an error.
 */
export interface CustomerDirectoryEntry {
  readonly accountId: Id<'Account'>;
  readonly email: string;
  readonly displayName: string | null;
  readonly status: 'active' | 'disabled';
  readonly emailVerified: boolean;
  readonly signedUpAt: Temporal.Instant;
}

/** What one customer's orders add up to: the `customers.customer_stats` row. No personal data. */
export interface CustomerStatsEntry {
  readonly accountId: Id<'Account'>;
  readonly firstOrderAt: Temporal.Instant | null;
  readonly lastOrderAt: Temporal.Instant | null;
  readonly orderCount: number;
  /** Minor units of `currency`. */
  readonly spentMinor: bigint;
  readonly currency: string | null;
  readonly refundCount: number;
  readonly refundedMinor: bigint;
}

/** The lower-cased, trimmed sign-in address: the prefix-search key. */
export function emailSearchKey(email: string): string {
  return email.trim().toLowerCase();
}

/** True when a stats row carries nothing (no confirmed order and no refund). */
export function isEmptyStats(stats: CustomerStatsEntry): boolean {
  return stats.orderCount === 0 && stats.refundCount === 0;
}

/**
 * What a customer's orders of the last year say beside the totals, for the rule-based groups
 * (marketing plan PR 5.2). No amount, no address.
 */
export interface CustomerOrderFacts {
  readonly accountId: Id<'Account'>;
  /** When the newest orders were paid, newest first, at most 20. */
  readonly orderedAt: readonly Temporal.Instant[];
  readonly marks: readonly CustomerOrderMark[];
}

/** A ServiceArea delivered to (its code) or a category bought from (its id), with the newest order. */
export interface CustomerOrderMark {
  readonly kind: 'area' | 'category';
  readonly key: string;
  readonly lastOrderedAt: Temporal.Instant;
}
