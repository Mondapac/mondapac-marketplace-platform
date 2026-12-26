import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { MemberListFilter, MemberSort } from '../../domain/member-list';
import type { MemberKey, MemberRecord } from './members.repository';

/** How many members a plan has by one way in; `planId` null: on no plan. */
export interface PlanCount {
  readonly programId: Id<'MembershipProgram'>;
  readonly planId: Id<'MembershipPlan'> | null;
  readonly kind: NonNullable<MemberRecord['plan']>['kind'] | null;
  readonly members: number;
}

/** The reads of the Members list on `memberships.members`. Every call runs inside a unit. */
export interface MemberListReader {
  page(
    market: MarketContext,
    filter: MemberListFilter,
    sort: MemberSort,
    window: { readonly offset: number; readonly limit: number },
  ): Promise<readonly MemberRecord[]>;
  count(market: MarketContext, filter: MemberListFilter): Promise<number>;
  /** The members of the keys that are there, in no order. */
  byKeys(market: MarketContext, keys: readonly MemberKey[]): Promise<readonly MemberRecord[]>;
  planCounts(market: MarketContext): Promise<readonly PlanCount[]>;
  /** How many of these members are on each plan now, by plan id; a paused one is on none. */
  onPlans(
    market: MarketContext,
    memberIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>>;
}

export const MEMBER_LIST_READER = Symbol('MEMBER_LIST_READER');
