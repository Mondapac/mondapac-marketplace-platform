import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { SellerProgressTimes } from '../../domain/seller-sign-ups';

/** A sign-up as identity knows it: ids and times only. */
export interface StartedSellerSignUp {
  readonly signUpId: string;
  readonly startedAt: Temporal.Instant;
  readonly emailProvenAt: Temporal.Instant | null;
  readonly sellerId: Id<'Seller'> | null;
  /** The address had an account: not a sign-up. */
  readonly hadAccount: boolean;
}

/** An owner did not answer: `<module>:<code>`. */
export interface SellerSignUpsUnavailable {
  readonly code: string;
}

/** The owners behind the seller sign-up funnel (seller sign-up 4.2). */
export interface SellerSignUpSources {
  /** Hands the sign-ups started at `since` or later to `keep`, page by page, oldest first. */
  startedSince(
    context: CallContext,
    since: Temporal.Instant,
    keep: (page: readonly StartedSellerSignUp[]) => Promise<void>,
  ): Promise<Result<void, SellerSignUpsUnavailable>>;
  /**
   * What sellers and catalog know of at most 100 sellers. A seller whose file is gone has no times
   * of sellers any more.
   */
  progressOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'Seller'>, Partial<SellerProgressTimes>>, SellerSignUpsUnavailable>
  >;
}

export const SELLER_SIGN_UP_SOURCES = Symbol('reporting.SellerSignUpSources');
