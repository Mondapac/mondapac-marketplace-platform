import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  MembershipsRepository,
  OverrideRecord,
  PlanEntitlementRecord,
  SellerPlanRecord,
} from '../ports/memberships.repository';

/** {@link MembershipsRepository} in memory, keyed by Market, for the use-case tests. */
export class InMemoryMemberships implements MembershipsRepository {
  readonly plans: (PlanEntitlementRecord & { readonly marketId: string })[] = [];
  readonly onPlans: (SellerPlanRecord & { readonly marketId: string })[] = [];
  readonly overrides: (OverrideRecord & { readonly marketId: string })[] = [];
  /** Set to make every read throw (an unreadable store). */
  broken = false;

  private check(): void {
    if (this.broken) throw new Error('store down');
  }

  planEntitlements(market: MarketContext) {
    this.check();
    return Promise.resolve(this.plans.filter((r) => r.marketId === market.marketId));
  }

  planEntitlement(market: MarketContext, planCode: string, entitlementKey: string) {
    this.check();
    return Promise.resolve(
      this.plans.find(
        (r) =>
          r.marketId === market.marketId &&
          r.planCode === planCode &&
          r.entitlementKey === entitlementKey,
      ) ?? null,
    );
  }

  async addPlanEntitlement(market: MarketContext, record: PlanEntitlementRecord) {
    if ((await this.planEntitlement(market, record.planCode, record.entitlementKey)) !== null) {
      return false;
    }
    this.plans.push({ ...record, marketId: market.marketId });
    return true;
  }

  changePlanEntitlement(market: MarketContext, record: PlanEntitlementRecord, expected: number) {
    const index = this.plans.findIndex(
      (r) => r.marketId === market.marketId && r.id === record.id && r.version === expected,
    );
    if (index === -1) return Promise.resolve(false);
    this.plans[index] = { ...record, marketId: market.marketId };
    return Promise.resolve(true);
  }

  sellerPlan(market: MarketContext, sellerId: Id<'Seller'>) {
    this.check();
    return Promise.resolve(
      this.onPlans.find((r) => r.marketId === market.marketId && r.sellerId === sellerId) ?? null,
    );
  }

  sellerPlans(market: MarketContext, after: Id<'Seller'> | null, limit: number) {
    this.check();
    return Promise.resolve(
      this.onPlans
        .filter((r) => r.marketId === market.marketId && (after === null || r.sellerId > after))
        .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
        .slice(0, limit),
    );
  }

  async addSellerPlan(market: MarketContext, record: SellerPlanRecord) {
    if ((await this.sellerPlan(market, record.sellerId)) !== null) return false;
    this.onPlans.push({ ...record, marketId: market.marketId });
    return true;
  }

  changeSellerPlan(market: MarketContext, record: SellerPlanRecord, expected: number) {
    const index = this.onPlans.findIndex(
      (r) => r.marketId === market.marketId && r.id === record.id && r.version === expected,
    );
    if (index === -1) return Promise.resolve(false);
    this.onPlans[index] = { ...record, marketId: market.marketId };
    return Promise.resolve(true);
  }

  private open(market: MarketContext, at: Temporal.Instant) {
    return this.overrides.filter(
      (r) =>
        r.marketId === market.marketId &&
        r.endedAt === null &&
        Temporal.Instant.compare(r.endsAt, at) > 0,
    );
  }

  openOverridesOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    entitlementKey: string,
    at: Temporal.Instant,
  ) {
    this.check();
    return Promise.resolve(
      this.open(market, at)
        .filter((r) => r.sellerId === sellerId && r.entitlementKey === entitlementKey)
        .sort((a, b) => Temporal.Instant.compare(b.grantedAt, a.grantedAt)),
    );
  }

  openOverrides(market: MarketContext, at: Temporal.Instant, limit: number) {
    this.check();
    return Promise.resolve(
      this.open(market, at)
        .sort((a, b) => Temporal.Instant.compare(a.endsAt, b.endsAt))
        .slice(0, limit),
    );
  }

  findOverride(market: MarketContext, id: Id<'MembershipOverride'>) {
    return Promise.resolve(
      this.overrides.find((r) => r.marketId === market.marketId && r.id === id) ?? null,
    );
  }

  addOverride(market: MarketContext, record: OverrideRecord) {
    this.overrides.push({ ...record, marketId: market.marketId });
    return Promise.resolve();
  }

  endOverride(
    market: MarketContext,
    id: Id<'MembershipOverride'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ) {
    const index = this.overrides.findIndex(
      (r) => r.marketId === market.marketId && r.id === id && r.version === 1 && r.endedAt === null,
    );
    if (index === -1) return Promise.resolve(false);
    this.overrides[index] = { ...this.overrides[index]!, endedAt: at, endedBy: by, version: 2 };
    return Promise.resolve(true);
  }
}
