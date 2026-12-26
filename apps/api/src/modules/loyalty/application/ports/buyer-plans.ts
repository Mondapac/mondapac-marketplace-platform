import type { CallContext, Id } from '@mondapac/shared-kernel';

/** A plan of the buyers' club, to be named to the buyer. */
export interface NamedPlan {
  readonly id: Id<'MembershipPlan'>;
  /** By language code. */
  readonly names: Readonly<Record<string, string>>;
  readonly tone: string;
}

/** What the signed-in buyer's own pages need from memberships, with the buyer's own context. */
export interface BuyerPlans {
  /** The plan the buyer is on now, null for none; `unknown` when it cannot be read. */
  planNow(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Id<'MembershipPlan'> | null | 'unknown'>;
  /** These plans; one that cannot be named to this buyer is absent. */
  named(
    context: CallContext,
    planIds: readonly Id<'MembershipPlan'>[],
  ): Promise<readonly NamedPlan[]>;
}

export const BUYER_PLANS = Symbol('BUYER_PLANS');
