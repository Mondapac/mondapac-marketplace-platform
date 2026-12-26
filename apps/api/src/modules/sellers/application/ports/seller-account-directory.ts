import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AccessState } from '../../domain/seller-status';

/**
 * One seller as `identity`'s admin read answers it (identity design 8.1 `sellerAccountSummaries`;
 * design 7.8; slice 6b): the access state and the Seller Owner. The owner's name and address are
 * PERSONAL DATA for the admin who asked: never logged, cached, or put in an event, an audit row,
 * an outbox or an error body; rendered as escaped text only.
 */
export interface SellerAccountEntry {
  readonly state: AccessState;
  /** Rejected with no re-application left; null while the Market configures no limit. */
  readonly reapplyLimitReached: boolean | null;
  /** Null while the seller has no owner (an owner invitation not accepted yet). */
  readonly owner: { readonly displayName: string | null; readonly email: string } | null;
}

/** The access state of a seller that is not rejected, and since when. */
export interface SellerAccessNow {
  readonly state: Exclude<AccessState, 'rejected'>;
  readonly since: Temporal.Instant;
}

/** The Market's registered sellers per access state (R-6 counts). */
export type SellerStateCounts = Readonly<Record<AccessState, number>>;

/**
 * The admin reads of `identity` the seller list needs (design 7.8; R-6 and 8.1; slice 6b), with
 * the admin's `CallContext` unchanged, outside any unit of work. Both need
 * `identity.seller-access.view`. They throw {@link SellerAccountAccessRefused} when `identity`
 * refuses the actor (the caller answers `access.denied`), and another error when it cannot
 * answer (`sellers.unavailable`, never a guess).
 */
export interface SellerAccountDirectory {
  /** State and owner of up to 100 sellers; a seller `identity` does not know is absent. */
  accountsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerAccountEntry>>;

  /**
   * Up to `limit` (0 to 100) ids of registered sellers in `state`, newest first, below `before`,
   * and the counts per state; `state` null with `limit` 0 for the counts only.
   */
  idsByState(
    context: CallContext,
    query: {
      readonly state: AccessState | null;
      readonly before: Id<'Seller'> | null;
      readonly limit: number;
      /** Only with state `rejected`: the "Not approved" (true) or "Changes needed" (false) tab. */
      readonly reapplyLimitReached: boolean | null;
    },
  ): Promise<{
    readonly sellerIds: readonly Id<'Seller'>[];
    readonly next: Id<'Seller'> | null;
    readonly counts: SellerStateCounts;
    /** Of the rejected sellers, those with no re-application left. */
    readonly rejectedLimitReached: number;
  }>;
}

/** `identity`'s access states of the whole Market, for the reports that count every seller. */
export interface SellerAccessStateSource {
  /**
   * Every registered seller that is not rejected, in one read. Throws
   * {@link SellerAccountAccessRefused} when the actor may not see access states.
   */
  statesNotRejected(context: CallContext): Promise<ReadonlyMap<Id<'Seller'>, SellerAccessNow>>;
}

export const SELLER_ACCESS_STATE_SOURCE = Symbol('SELLER_ACCESS_STATE_SOURCE');

/** `identity` refused the actor (for example an admin who lost the key since the gate ran). */
export class SellerAccountAccessRefused extends Error {
  override readonly name = 'SellerAccountAccessRefused';
}

/**
 * The answer of a read of `identity` that threw: its refusal of the actor is `access.denied`
 * (403), anything else `sellers.unavailable` (503), so a refused read is never told as an outage
 * (Hassan, low 4).
 */
export function identityReadFailure(
  error: unknown,
): { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' } {
  return error instanceof SellerAccountAccessRefused
    ? { code: 'access.denied' }
    : { code: 'sellers.unavailable' };
}

export const SELLER_ACCOUNT_DIRECTORY = Symbol('SELLER_ACCOUNT_DIRECTORY');
