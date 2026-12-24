import type { Prisma } from '../../../generated/prisma/client';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MembershipsRepository,
  OverrideRecord,
  PlanEntitlementRecord,
  SellerPlanRecord,
} from '../application/ports/memberships.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

interface PlanEntitlementRow {
  readonly id: string;
  readonly planCode: string;
  readonly entitlementKey: string;
  readonly value: unknown;
  readonly version: number;
  readonly updatedAt: Date;
  readonly updatedByAccountId: string;
}

const planEntitlementOf = (row: PlanEntitlementRow): PlanEntitlementRecord => ({
  id: row.id as Id<'PlanEntitlement'>,
  planCode: row.planCode,
  entitlementKey: row.entitlementKey,
  value: row.value,
  version: row.version,
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedByAccountId as Id<'Account'>,
});

interface SellerPlanRow {
  readonly id: string;
  readonly sellerId: string;
  readonly planCode: string;
  readonly version: number;
  readonly reason: string;
  readonly changedAt: Date;
  readonly changedByAccountId: string;
}

const sellerPlanOf = (row: SellerPlanRow): SellerPlanRecord => ({
  id: row.id as Id<'SellerPlan'>,
  sellerId: row.sellerId as Id<'Seller'>,
  planCode: row.planCode,
  version: row.version,
  reason: row.reason,
  changedAt: toInstant(row.changedAt),
  changedBy: row.changedByAccountId as Id<'Account'>,
});

interface OverrideRow {
  readonly id: string;
  readonly sellerId: string;
  readonly entitlementKey: string;
  readonly value: unknown;
  readonly reason: string;
  readonly grantedAt: Date;
  readonly grantedByAccountId: string;
  readonly endsAt: Date;
  readonly endedAt: Date | null;
  readonly endedByAccountId: string | null;
  readonly version: number;
}

const overrideOf = (row: OverrideRow): OverrideRecord => ({
  id: row.id as Id<'MembershipOverride'>,
  sellerId: row.sellerId as Id<'Seller'>,
  entitlementKey: row.entitlementKey,
  value: row.value,
  reason: row.reason,
  grantedAt: toInstant(row.grantedAt),
  grantedBy: row.grantedByAccountId as Id<'Account'>,
  endsAt: toInstant(row.endsAt),
  endedAt: row.endedAt === null ? null : toInstant(row.endedAt),
  endedBy: row.endedByAccountId as Id<'Account'> | null,
  version: row.version,
});

/**
 * {@link MembershipsRepository} on the `memberships` schema, scoped by `marketId` in every `where`.
 * A change names the version it expects, so a concurrent change makes it touch no row.
 */
export class PrismaMembershipsRepository implements MembershipsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async planEntitlements(market: MarketContext): Promise<readonly PlanEntitlementRecord[]> {
    const rows = await this.prisma.tx(market).membershipsPlanEntitlement.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ planCode: 'asc' }, { entitlementKey: 'asc' }],
    });
    return rows.map(planEntitlementOf);
  }

  async planEntitlement(
    market: MarketContext,
    planCode: string,
    entitlementKey: string,
  ): Promise<PlanEntitlementRecord | null> {
    const row = await this.prisma.tx(market).membershipsPlanEntitlement.findFirst({
      where: { marketId: market.marketId, planCode, entitlementKey },
    });
    return row === null ? null : planEntitlementOf(row);
  }

  async addPlanEntitlement(market: MarketContext, record: PlanEntitlementRecord): Promise<boolean> {
    // ON CONFLICT DO NOTHING: an admin who set the plan's key first wins, with no error that would
    // abort the unit.
    const inserted = await this.prisma.tx(market).membershipsPlanEntitlement.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          planCode: record.planCode,
          entitlementKey: record.entitlementKey,
          value: json(record.value),
          version: record.version,
          updatedAt: toDate(record.updatedAt),
          updatedByAccountId: record.updatedBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async changePlanEntitlement(
    market: MarketContext,
    record: PlanEntitlementRecord,
    expectedVersion: number,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).membershipsPlanEntitlement.updateMany({
      where: { marketId: market.marketId, id: record.id, version: expectedVersion },
      data: {
        value: json(record.value),
        version: record.version,
        updatedAt: toDate(record.updatedAt),
        updatedByAccountId: record.updatedBy,
      },
    });
    return updated.count === 1;
  }

  async sellerPlan(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerPlanRecord | null> {
    const row = await this.prisma.tx(market).membershipsSellerPlan.findFirst({
      where: { marketId: market.marketId, sellerId },
    });
    return row === null ? null : sellerPlanOf(row);
  }

  async sellerPlans(
    market: MarketContext,
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly SellerPlanRecord[]> {
    const rows = await this.prisma.tx(market).membershipsSellerPlan.findMany({
      where: {
        marketId: market.marketId,
        ...(after === null ? {} : { sellerId: { gt: after } }),
      },
      orderBy: { sellerId: 'asc' },
      take: limit,
    });
    return rows.map(sellerPlanOf);
  }

  async addSellerPlan(market: MarketContext, record: SellerPlanRecord): Promise<boolean> {
    const inserted = await this.prisma.tx(market).membershipsSellerPlan.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: record.sellerId,
          planCode: record.planCode,
          version: record.version,
          reason: record.reason,
          changedAt: toDate(record.changedAt),
          changedByAccountId: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async changeSellerPlan(
    market: MarketContext,
    record: SellerPlanRecord,
    expectedVersion: number,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).membershipsSellerPlan.updateMany({
      where: { marketId: market.marketId, id: record.id, version: expectedVersion },
      data: {
        planCode: record.planCode,
        version: record.version,
        reason: record.reason,
        changedAt: toDate(record.changedAt),
        changedByAccountId: record.changedBy,
      },
    });
    return updated.count === 1;
  }

  async openOverridesOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    entitlementKey: string,
    at: Temporal.Instant,
  ): Promise<readonly OverrideRecord[]> {
    const rows = await this.prisma.tx(market).membershipsOverride.findMany({
      where: {
        marketId: market.marketId,
        sellerId,
        entitlementKey,
        endedAt: null,
        endsAt: { gt: toDate(at) },
      },
      orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(overrideOf);
  }

  async openOverrides(
    market: MarketContext,
    at: Temporal.Instant,
    limit: number,
  ): Promise<readonly OverrideRecord[]> {
    const rows = await this.prisma.tx(market).membershipsOverride.findMany({
      where: { marketId: market.marketId, endedAt: null, endsAt: { gt: toDate(at) } },
      orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(overrideOf);
  }

  async findOverride(
    market: MarketContext,
    id: Id<'MembershipOverride'>,
  ): Promise<OverrideRecord | null> {
    const row = await this.prisma.tx(market).membershipsOverride.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : overrideOf(row);
  }

  async addOverride(market: MarketContext, record: OverrideRecord): Promise<void> {
    await this.prisma.tx(market).membershipsOverride.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: record.sellerId,
        entitlementKey: record.entitlementKey,
        value: json(record.value),
        reason: record.reason,
        grantedAt: toDate(record.grantedAt),
        grantedByAccountId: record.grantedBy,
        endsAt: toDate(record.endsAt),
        endedAt: null,
        endedByAccountId: null,
        version: record.version,
      },
    });
  }

  async endOverride(
    market: MarketContext,
    id: Id<'MembershipOverride'>,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).membershipsOverride.updateMany({
      where: { marketId: market.marketId, id, version: 1, endedAt: null },
      data: { endedAt: toDate(at), endedByAccountId: by, version: 2 },
    });
    return updated.count === 1;
  }
}
