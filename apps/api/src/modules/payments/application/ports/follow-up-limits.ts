import type { Id, MarketContext } from '@mondapac/shared-kernel';

export type FollowUpAction = 'check' | 'remind';

/** Attempts per hour: of one admin, and on one seller by all admins together. */
export const FOLLOW_UP_LIMITS: Readonly<
  Record<FollowUpAction, { readonly perAdmin: number; readonly perSeller: number }>
> = {
  check: { perAdmin: 60, perSeller: 20 },
  remind: { perAdmin: 30, perSeller: 20 },
};

/** Counts the attempts of "Check now" and "Remind". Throws when it cannot count: refuse then. */
export interface FollowUpLimits {
  /** Null when the attempt may go on, else the seconds to wait. */
  take(
    market: MarketContext,
    action: FollowUpAction,
    adminId: Id<'Account'>,
    sellerId: Id<'Seller'>,
  ): Promise<number | null>;
}

export const FOLLOW_UP_LIMITS_PORT = Symbol('PAYMENTS_FOLLOW_UP_LIMITS');
