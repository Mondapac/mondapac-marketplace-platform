import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/** A buyer's points: `available` is usable and below zero after a refund of points that were used. */
export interface CustomerPoints {
  readonly available: bigint;
  readonly pending: bigint;
}

type Failure = { readonly code: string };

/**
 * What `customers` asks for the points on its admin list and page (marketing PR 6.6). Each method runs
 * one use case with the caller's `CallContext` unchanged; rule `permissions [loyalty.member.view]`.
 * `loyalty.disabled` while the Market's points program is not open. Not exposed over HTTP.
 */
export interface LoyaltyMembersFacade {
  /** Every asked account is answered, one without points with zeros. At most 500 ids. */
  adminCustomerPoints(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<ReadonlyMap<string, CustomerPoints>, Failure>>;
  /** Open accounts with usable points, at most `limit`; `more` when there are others. */
  adminCustomersWithPoints(
    context: CallContext,
    limit: number,
  ): Promise<
    Result<{ readonly accountIds: readonly Id<'Account'>[]; readonly more: boolean }, Failure>
  >;
}

/** Nest token of the {@link LoyaltyMembersFacade}, provided and exported by `LoyaltyModule`. */
export const LOYALTY_MEMBERS_FACADE = Symbol('LOYALTY_MEMBERS_FACADE');
