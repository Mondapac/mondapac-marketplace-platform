import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** One more application an admin allowed a seller (sellers design R-7; data design 3.17). */
export interface ReapplyAllowance {
  readonly id: Id<'ReapplyAllowance'>;
  readonly sellerId: Id<'Seller'>;
  /** The admin's reason, already parsed (`parseAccessReason`). Personal: for admins only. */
  readonly reason: string;
  readonly allowedByAccountId: Id<'Account'>;
  readonly allowedAt: Temporal.Instant;
}

/** An allowance as read: `reason` is null once the seller's subject key is destroyed (R-9). */
export type StoredReapplyAllowance = Omit<ReapplyAllowance, 'reason'> & {
  readonly reason: string | null;
};

/**
 * `identity.reapply_allowances`: insert and read only. The reason is sealed under the seller's
 * key and never in clear in a row. Every method runs in the caller's open unit.
 */
export interface ReapplyAllowanceRepository {
  add(market: MarketContext, allowance: ReapplyAllowance): Promise<void>;

  /** Up to `limit` allowances of the seller, newest first. */
  listOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly StoredReapplyAllowance[]>;
}

/** Nest token of the {@link ReapplyAllowanceRepository}. */
export const REAPPLY_ALLOWANCE_REPOSITORY = Symbol('REAPPLY_ALLOWANCE_REPOSITORY');
