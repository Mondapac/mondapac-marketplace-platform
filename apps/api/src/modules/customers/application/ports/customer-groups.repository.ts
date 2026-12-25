import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CustomerGroupRule } from '../../domain/customer-group-rule';
import type {
  CustomerGroup,
  CustomerGroupKind,
  CustomerGroupWithCount,
} from '../../domain/customer-groups';

/** A change of a group's name, description, rule or archive flag, under the version read. */
export interface GroupChange {
  readonly id: Id<'CustomerGroup'>;
  readonly expectedVersion: number;
  readonly name: string;
  readonly description: string | null;
  /** The rule from now on; null for a manual group (the kind never changes). */
  readonly rule: CustomerGroupRule | null;
  readonly archivedAt: Temporal.Instant | null;
  readonly updatedAt: Temporal.Instant;
}

/**
 * The admin's groups and the members of the manual ones (`customers.customer_groups`,
 * `customer_group_members`), through the Market-scoped client in the open unit of the use case. The
 * members of a rule group are worked out at `now`, from the active customers only.
 */
export interface CustomerGroupRepository {
  /**
   * Every group of the Market, live ones first, newest first, with the members of the manual ones.
   * Those of a rule group are asked for with {@link countMatching}: each is a query of its own.
   */
  list(market: MarketContext): Promise<readonly CustomerGroupWithCount[]>;
  /** One group, as {@link list} tells it. */
  find(market: MarketContext, id: Id<'CustomerGroup'>): Promise<CustomerGroupWithCount | null>;
  /** Keeps the rule a group has from this version on (insert only). */
  recordRule(
    market: MarketContext,
    entry: {
      readonly groupId: Id<'CustomerGroup'>;
      readonly version: number;
      readonly rule: CustomerGroupRule;
      readonly setAt: Temporal.Instant;
    },
  ): Promise<void>;
  /** The groups of the Market (of one kind), archived ones included. */
  count(market: MarketContext, kind?: CustomerGroupKind): Promise<number>;
  /** How many customers meet a rule at `now`. */
  countMatching(
    market: MarketContext,
    rule: CustomerGroupRule,
    now: Temporal.Instant,
  ): Promise<number>;
  /** `name-taken`: another group of the Market has the name, whatever its case (unique index). */
  insert(market: MarketContext, group: CustomerGroup): Promise<'ok' | 'name-taken'>;
  /** `stale` when the version moved on (a concurrent change): nothing was written. */
  update(market: MarketContext, change: GroupChange): Promise<'ok' | 'stale' | 'name-taken'>;

  /**
   * Adds the customers that have a directory row and are not yet members; answers how many were
   * added. Ids without a directory row (unknown, another Market's, erased) are skipped.
   */
  addMembers(
    market: MarketContext,
    groupId: Id<'CustomerGroup'>,
    accountIds: readonly Id<'Account'>[],
    addedBy: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<readonly Id<'Account'>[]>;
  /** Removes the given members; answers the ids that were members. */
  removeMembers(
    market: MarketContext,
    groupId: Id<'CustomerGroup'>,
    accountIds: readonly Id<'Account'>[],
  ): Promise<readonly Id<'Account'>[]>;
  /** The live and archived manual groups of each customer, by account. */
  groupsOf(
    market: MarketContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<
    ReadonlyMap<
      Id<'Account'>,
      readonly { id: Id<'CustomerGroup'>; name: string; archived: boolean }[]
    >
  >;
  /** Whether the customer is in the group (archived or not; the caller decides). */
  isMember(
    market: MarketContext,
    groupId: Id<'CustomerGroup'>,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<{
    readonly member: boolean;
    readonly archived: boolean;
    readonly kind: CustomerGroupKind;
  } | null>;
  /** Which of these customers are in the group now (archived or not); null when there is none. */
  membersAmong(
    market: MarketContext,
    groupId: Id<'CustomerGroup'>,
    accountIds: readonly Id<'Account'>[],
    now: Temporal.Instant,
  ): Promise<{
    readonly accountIds: readonly Id<'Account'>[];
    readonly archived: boolean;
    readonly version: number;
  } | null>;
}

export const CUSTOMER_GROUP_REPOSITORY = Symbol('CUSTOMER_GROUP_REPOSITORY');
