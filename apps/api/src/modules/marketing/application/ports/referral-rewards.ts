import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { ReferralGrant, ReferralRejectReason } from '../../domain/seller-referral';

/** One reward the caller's own shop has from a referral, and how much of it is used. */
export interface OwnReferralReward {
  readonly kind: 'RATE' | 'AMOUNT';
  /** `RATE` only. */
  readonly rateBps: number | null;
  /** The most it takes off in all; null: no limit. */
  readonly capMinor: bigint | null;
  readonly usedMinor: bigint;
  readonly currency: string;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
}

/**
 * The commission rewards of a referral (marketing plan PR 3.6), kept and spent by commission-payouts.
 * Both calls are safe to repeat and to meet each other: once closed, a referral is never given a
 * reward again. Never inside a unit.
 */
export interface ReferralRewards {
  /** `off`: the Market's tax answer is open. `closed`: it was closed meanwhile. */
  grant(
    context: CallContext,
    referralId: Id<'SellerReferral'>,
    grants: readonly ReferralGrant[],
  ): Promise<'granted' | 'off' | 'closed' | 'unavailable'>;
  /** Ends what is left of its rewards; what orders used or hold stays. */
  close(
    context: CallContext,
    referralId: Id<'SellerReferral'>,
    reason: ReferralRejectReason,
  ): Promise<'closed' | 'unavailable'>;
  /** What the calling shop itself has from each of these; never what the other shop has. */
  own(
    context: CallContext,
    referralIds: readonly Id<'SellerReferral'>[],
  ): Promise<ReadonlyMap<Id<'SellerReferral'>, readonly OwnReferralReward[]> | 'unavailable'>;
}
export const REFERRAL_REWARDS = Symbol('MARKETING_REFERRAL_REWARDS');
