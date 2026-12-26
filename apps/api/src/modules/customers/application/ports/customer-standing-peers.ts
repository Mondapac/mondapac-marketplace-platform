import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

// What the Customers list and its export ask of `memberships`, `wallet` and `loyalty` about many
// customers at once: the club plan, the store credit and the points. The real facades satisfy these structurally;
// `CustomersSectionsModule` binds them at start, and until then every call fails closed. Each owner
// checks its own key with the caller's context.

type Failure = { readonly code: string };

export interface CustomerClubPeer {
  /** Rule `permissions [memberships.member.view]`. */
  adminBuyerPlans(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<
    Result<
      {
        readonly programs: readonly {
          readonly id: string;
          readonly name: string;
          readonly status: 'on' | 'off' | 'retired';
          readonly plans: readonly { readonly id: string; readonly name: string }[];
        }[];
        readonly members: readonly {
          readonly accountId: Id<'Account'>;
          readonly programId: string;
          readonly planId: string | null;
          readonly paused: boolean;
        }[];
      },
      Failure
    >
  >;
  adminBuyersOnPlan(
    context: CallContext,
    planId: Id<'MembershipPlan'>,
    limit: number,
  ): Promise<
    Result<{ readonly accountIds: readonly Id<'Account'>[]; readonly more: boolean }, Failure>
  >;
}

export interface CustomerCreditPeer {
  /** Rule `permissions [wallet.credit.view]`; `wallet.disabled` while the Market's wallet is off. */
  adminCustomerCredits(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<
    Result<
      { readonly currency: string; readonly availableMinor: ReadonlyMap<string, bigint> },
      Failure
    >
  >;
  adminCustomersWithCredit(
    context: CallContext,
    limit: number,
  ): Promise<
    Result<
      { readonly customerAccountIds: readonly Id<'Account'>[]; readonly more: boolean },
      Failure
    >
  >;
}

export interface CustomerPointsPeer {
  /** Rule `permissions [loyalty.member.view]`; `loyalty.disabled` while the points program is off. */
  adminCustomerPoints(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<
    Result<ReadonlyMap<string, { readonly available: bigint; readonly pending: bigint }>, Failure>
  >;
  adminCustomersWithPoints(
    context: CallContext,
    limit: number,
  ): Promise<
    Result<{ readonly accountIds: readonly Id<'Account'>[]; readonly more: boolean }, Failure>
  >;
}

export interface CustomerStandingPeers {
  readonly club: CustomerClubPeer;
  readonly credit: CustomerCreditPeer;
  readonly points: CustomerPointsPeer;
}

export const CUSTOMER_STANDING_PEERS = Symbol('CUSTOMER_STANDING_PEERS');
