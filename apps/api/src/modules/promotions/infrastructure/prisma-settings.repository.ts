import type { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { LockContendedError } from '../application/ports/promotion.repository';
import type { FirstOrderSettings } from '../application/ports/promotions-policy';
import type {
  FirstOrderSettingsRepository,
  FreeShippingMode,
  FreeShippingModeRecord,
  FreeShippingModeRepository,
  SellerShippingThresholdRecord,
  ShippingThresholdRecord,
  ShippingThresholdRepository,
} from '../application/ports/settings.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const toSettings = (row: {
  readonly enabled: boolean;
  readonly kind: string;
  readonly percentBps: number | null;
  readonly amountMinor: bigint | null;
  readonly capMinor: bigint | null;
  readonly minSpendMinor: bigint;
  readonly monthlyBudgetMinor: bigint;
}): FirstOrderSettings => ({
  enabled: row.enabled,
  kind: row.kind as 'PERCENT' | 'FIXED',
  percentBps: row.percentBps,
  amountMinor: row.amountMinor,
  capMinor: row.capMinor,
  minSpendMinor: row.minSpendMinor,
  monthlyBudgetMinor: row.monthlyBudgetMinor,
});

/** {@link FirstOrderSettingsRepository} on `promotions.first_order_settings`, scoped by `marketId`. */
export class PrismaFirstOrderSettingsRepository implements FirstOrderSettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext): Promise<FirstOrderSettings | null> {
    const row = await this.prisma
      .tx(market)
      .promotionsFirstOrderSetting.findFirst({ where: { marketId: market.marketId } });
    return row === null ? null : toSettings(row);
  }

  async findForUpdate(market: MarketContext): Promise<FirstOrderSettings | null> {
    const tx = this.prisma.tx(market);
    // As for a promotion: a row update that changes nothing holds the row lock until the unit ends.
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await tx.promotionsFirstOrderSetting.findFirst({
        where: { marketId: market.marketId },
      });
      if (row === null) return null;
      const locked = await tx.promotionsFirstOrderSetting.updateMany({
        where: { marketId: market.marketId, updatedAt: row.updatedAt },
        data: { updatedAt: row.updatedAt },
      });
      if (locked.count !== 1) continue;
      const held = await tx.promotionsFirstOrderSetting.findFirst({
        where: { marketId: market.marketId },
      });
      return held === null ? null : toSettings(held);
    }
    throw new LockContendedError('promotions.first-order');
  }

  async save(
    market: MarketContext,
    settings: FirstOrderSettings,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const data = {
      enabled: settings.enabled,
      kind: settings.kind,
      percentBps: settings.percentBps,
      amountMinor: settings.amountMinor,
      capMinor: settings.capMinor,
      minSpendMinor: settings.minSpendMinor,
      monthlyBudgetMinor: settings.monthlyBudgetMinor,
      updatedAt: toDate(at),
      updatedByAccountId: by,
    };
    await tx.promotionsFirstOrderSetting.createMany({
      data: [{ ...data, marketId: market.marketId, tenantId: market.tenantId }],
      skipDuplicates: true,
    });
    await tx.promotionsFirstOrderSetting.updateMany({ where: { marketId: market.marketId }, data });
  }
}

/** {@link ShippingThresholdRepository} on `promotions.free_shipping_thresholds`, scoped by `marketId`. */
export class PrismaShippingThresholdRepository implements ShippingThresholdRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly ShippingThresholdRecord[]> {
    const rows = await this.prisma.tx(market).promotionsFreeShippingThreshold.findMany({
      where: { marketId: market.marketId },
      orderBy: { zoneCode: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id as Id<'FreeShippingThreshold'>,
      zoneCode: row.zoneCode,
      thresholdMinor: row.thresholdMinor,
    }));
  }

  async find(market: MarketContext, zoneCode: string): Promise<ShippingThresholdRecord | null> {
    const row = await this.prisma.tx(market).promotionsFreeShippingThreshold.findFirst({
      where: { marketId: market.marketId, zoneCode },
    });
    return row === null
      ? null
      : {
          id: row.id as Id<'FreeShippingThreshold'>,
          zoneCode: row.zoneCode,
          thresholdMinor: row.thresholdMinor,
        };
  }

  async saveMany(
    market: MarketContext,
    zones: readonly { readonly newId: Id<'FreeShippingThreshold'>; readonly zoneCode: string }[],
    thresholdMinor: bigint,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const data = { thresholdMinor, updatedAt: toDate(at), updatedByAccountId: by };
    await tx.promotionsFreeShippingThreshold.createMany({
      data: zones.map(({ newId, zoneCode }) => ({
        ...data,
        id: newId,
        marketId: market.marketId,
        tenantId: market.tenantId,
        zoneCode,
      })),
      skipDuplicates: true,
    });
    await tx.promotionsFreeShippingThreshold.updateMany({
      where: { marketId: market.marketId, zoneCode: { in: zones.map((zone) => zone.zoneCode) } },
      data,
    });
  }

  async removeMany(market: MarketContext, zoneCodes: readonly string[]): Promise<void> {
    await this.prisma.tx(market).promotionsFreeShippingThreshold.deleteMany({
      where: { marketId: market.marketId, zoneCode: { in: [...zoneCodes] } },
    });
  }
}

const toMode = (row: {
  readonly mode: string;
  readonly sellerDefaultMinor: bigint;
  readonly enabled: boolean;
  readonly defaultThresholdMinor: bigint | null;
  readonly version: number;
}): FreeShippingModeRecord => ({
  mode: row.mode as FreeShippingMode,
  sellerDefaultMinor: row.sellerDefaultMinor,
  enabled: row.enabled,
  defaultThresholdMinor: row.defaultThresholdMinor,
  version: row.version,
});

const toSellerThreshold = (row: {
  readonly id: string;
  readonly sellerId: string;
  readonly thresholdMinor: bigint;
}): SellerShippingThresholdRecord => ({
  id: row.id as Id<'SellerShippingThreshold'>,
  sellerId: row.sellerId as Id<'Seller'>,
  thresholdMinor: row.thresholdMinor,
});

/**
 * {@link FreeShippingModeRepository} on `promotions.free_shipping_modes` and
 * `promotions.seller_free_shipping_thresholds`, scoped by `marketId`.
 */
export class PrismaFreeShippingModeRepository implements FreeShippingModeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext): Promise<FreeShippingModeRecord | null> {
    const row = await this.prisma
      .tx(market)
      .promotionsFreeShippingMode.findFirst({ where: { marketId: market.marketId } });
    return row === null ? null : toMode(row);
  }

  async findForUpdate(market: MarketContext): Promise<FreeShippingModeRecord | null> {
    const tx = this.prisma.tx(market);
    // As for the first-order settings: an update that changes nothing holds the row lock.
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await tx.promotionsFreeShippingMode.findFirst({
        where: { marketId: market.marketId },
      });
      if (row === null) return null;
      const locked = await tx.promotionsFreeShippingMode.updateMany({
        where: { marketId: market.marketId, updatedAt: row.updatedAt },
        data: { updatedAt: row.updatedAt },
      });
      if (locked.count !== 1) continue;
      const held = await tx.promotionsFreeShippingMode.findFirst({
        where: { marketId: market.marketId },
      });
      return held === null ? null : toMode(held);
    }
    throw new LockContendedError('promotions.free-shipping-mode');
  }

  async ensure(
    market: MarketContext,
    record: FreeShippingModeRecord,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void> {
    await this.prisma.tx(market).promotionsFreeShippingMode.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          mode: record.mode,
          sellerDefaultMinor: record.sellerDefaultMinor,
          enabled: record.enabled,
          defaultThresholdMinor: record.defaultThresholdMinor,
          version: record.version,
          updatedAt: toDate(at),
          updatedByAccountId: by,
        },
      ],
      skipDuplicates: true,
    });
  }

  async save(
    market: MarketContext,
    record: FreeShippingModeRecord,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const data = {
      mode: record.mode,
      sellerDefaultMinor: record.sellerDefaultMinor,
      enabled: record.enabled,
      defaultThresholdMinor: record.defaultThresholdMinor,
      version: record.version,
      updatedAt: toDate(at),
      updatedByAccountId: by,
    };
    await tx.promotionsFreeShippingMode.createMany({
      data: [{ ...data, marketId: market.marketId, tenantId: market.tenantId }],
      skipDuplicates: true,
    });
    await tx.promotionsFreeShippingMode.updateMany({ where: { marketId: market.marketId }, data });
  }

  async listSellers(market: MarketContext): Promise<readonly SellerShippingThresholdRecord[]> {
    const rows = await this.prisma.tx(market).promotionsSellerFreeShippingThreshold.findMany({
      where: { marketId: market.marketId },
      orderBy: { sellerId: 'asc' },
    });
    return rows.map(toSellerThreshold);
  }

  async sellersOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, bigint>> {
    if (sellerIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).promotionsSellerFreeShippingThreshold.findMany({
      where: { marketId: market.marketId, sellerId: { in: [...new Set(sellerIds)] } },
    });
    return new Map(rows.map((row) => [row.sellerId as Id<'Seller'>, row.thresholdMinor]));
  }

  async findSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerShippingThresholdRecord | null> {
    const row = await this.prisma.tx(market).promotionsSellerFreeShippingThreshold.findFirst({
      where: { marketId: market.marketId, sellerId },
    });
    return row === null ? null : toSellerThreshold(row);
  }

  async saveSellers(
    market: MarketContext,
    sellers: readonly {
      readonly newId: Id<'SellerShippingThreshold'>;
      readonly sellerId: Id<'Seller'>;
    }[],
    thresholdMinor: bigint,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const data = { thresholdMinor, updatedAt: toDate(at), updatedByAccountId: by };
    await tx.promotionsSellerFreeShippingThreshold.createMany({
      data: sellers.map(({ newId, sellerId }) => ({
        ...data,
        id: newId,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId,
      })),
      skipDuplicates: true,
    });
    await tx.promotionsSellerFreeShippingThreshold.updateMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: sellers.map((seller) => seller.sellerId) },
      },
      data,
    });
  }

  async removeSellers(market: MarketContext, sellerIds: readonly Id<'Seller'>[]): Promise<void> {
    await this.prisma.tx(market).promotionsSellerFreeShippingThreshold.deleteMany({
      where: { marketId: market.marketId, sellerId: { in: [...sellerIds] } },
    });
  }
}
