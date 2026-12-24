import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** What one plan gives for one entitlement key, as stored (the value parsed by the caller). */
export interface PlanEntitlementRecord {
  readonly id: Id<'PlanEntitlement'>;
  readonly planCode: string;
  readonly entitlementKey: string;
  readonly value: unknown;
  readonly version: number;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/** The plan an admin put a seller on. */
export interface SellerPlanRecord {
  readonly id: Id<'SellerPlan'>;
  readonly sellerId: Id<'Seller'>;
  readonly planCode: string;
  readonly version: number;
  readonly reason: string;
  readonly changedAt: Temporal.Instant;
  readonly changedBy: Id<'Account'>;
}

/** An admin override of one entitlement for one seller. */
export interface OverrideRecord {
  readonly id: Id<'MembershipOverride'>;
  readonly sellerId: Id<'Seller'>;
  readonly entitlementKey: string;
  readonly value: unknown;
  readonly reason: string;
  readonly grantedAt: Temporal.Instant;
  readonly grantedBy: Id<'Account'>;
  readonly endsAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
  readonly endedBy: Id<'Account'> | null;
  readonly version: number;
}

/**
 * The memberships store (`memberships.plan_entitlements`, `.seller_plans`, `.overrides`), always
 * scoped by the Market. Every write runs in the caller's open read-write unit and names the version
 * it expects, so a concurrent change makes it touch no row (`false`, nothing written).
 */
export interface MembershipsRepository {
  planEntitlements(market: MarketContext): Promise<readonly PlanEntitlementRecord[]>;
  planEntitlement(
    market: MarketContext,
    planCode: string,
    entitlementKey: string,
  ): Promise<PlanEntitlementRecord | null>;
  /** Inserts version 1; false when the plan already has the key (ON CONFLICT DO NOTHING). */
  addPlanEntitlement(market: MarketContext, record: PlanEntitlementRecord): Promise<boolean>;
  /** Replaces the value at `expectedVersion`; the record carries the next version. */
  changePlanEntitlement(
    market: MarketContext,
    record: PlanEntitlementRecord,
    expectedVersion: number,
  ): Promise<boolean>;

  sellerPlan(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerPlanRecord | null>;
  /** The rows of the Market in seller order, after the seller `after` (null: from the start). */
  sellerPlans(
    market: MarketContext,
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly SellerPlanRecord[]>;
  /** Inserts version 1; false when the seller already has a row. */
  addSellerPlan(market: MarketContext, record: SellerPlanRecord): Promise<boolean>;
  changeSellerPlan(
    market: MarketContext,
    record: SellerPlanRecord,
    expectedVersion: number,
  ): Promise<boolean>;

  /** The seller's overrides of a key that are not ended and end after `at`, newest grant first. */
  openOverridesOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    entitlementKey: string,
    at: Temporal.Instant,
  ): Promise<readonly OverrideRecord[]>;
  /** The Market's overrides that are not ended and end after `at`, ending soonest first. */
  openOverrides(
    market: MarketContext,
    at: Temporal.Instant,
    limit: number,
  ): Promise<readonly OverrideRecord[]>;
  findOverride(market: MarketContext, id: Id<'MembershipOverride'>): Promise<OverrideRecord | null>;
  addOverride(market: MarketContext, record: OverrideRecord): Promise<void>;
  /** Ends an open override at version 1; false when it is gone, ended or another Market's. */
  endOverride(
    market: MarketContext,
    id: Id<'MembershipOverride'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean>;
}

export const MEMBERSHIPS_REPOSITORY = Symbol('MEMBERSHIPS_REPOSITORY');
