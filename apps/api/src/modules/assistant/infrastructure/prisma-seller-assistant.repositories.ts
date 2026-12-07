import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  SellerSettingsRecord,
  SellerSettingsRepository,
  SellerUsageRepository,
} from '../application/ports/seller-assistant';
import {
  SELLER_ASSISTANT_FEATURES,
  SELLER_RETENTIONS,
  type SellerAssistantFeature,
  type SellerRetention,
} from '../domain/seller-assistant-settings';

const dateOf = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);

/** A stored enum value; the table's CHECKs make anything else unreachable. */
function stored<T extends string>(options: readonly T[], value: string): T {
  if (!(options as readonly string[]).includes(value)) {
    throw new Error(`assistant.seller_settings holds an unknown value "${value}"`);
  }
  return value as T;
}

/** {@link SellerSettingsRepository} on `assistant.seller_settings`, scoped by `marketId`. */
export class PrismaSellerSettingsRepository implements SellerSettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext): Promise<SellerSettingsRecord | null> {
    const row = await this.prisma.tx(market).assistantSellerSettings.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    return {
      version: row.version,
      settings: {
        enabled: row.enabled,
        userMessagesPer10Minutes: row.userMessagesPer10Minutes,
        sellerFilesPerHour: row.sellerFilesPerHour,
        liveChangeSetsPerSeller: row.liveChangeSetsPerSeller,
        maxRowsPerFile: row.maxRowsPerFile,
        features: row.features.map((feature) =>
          stored<SellerAssistantFeature>(SELLER_ASSISTANT_FEATURES, feature),
        ),
        retention: stored<SellerRetention>(SELLER_RETENTIONS, row.retention),
      },
      changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
    };
  }

  async append(
    market: MarketContext,
    record: Parameters<SellerSettingsRepository['append']>[1],
  ): Promise<boolean> {
    const { settings } = record;
    const created = await this.prisma.tx(market).assistantSellerSettings.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: record.version,
          enabled: settings.enabled,
          userMessagesPer10Minutes: settings.userMessagesPer10Minutes,
          sellerFilesPerHour: settings.sellerFilesPerHour,
          liveChangeSetsPerSeller: settings.liveChangeSetsPerSeller,
          maxRowsPerFile: settings.maxRowsPerFile,
          features: [...settings.features],
          retention: settings.retention,
          offReason: record.offReason,
          changedAt: new Date(record.changedAt.epochMilliseconds),
          changedBy: record.changedBy,
        },
      ],
      // The primary key refuses a second save from the same version: the caller says "reload".
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}

/**
 * {@link SellerUsageRepository} on `assistant.seller_usage_months` and `assistant.seller_spend_days`,
 * scoped by `marketId`. Rows are counted up only; nothing is deleted.
 */
export class PrismaSellerUsageRepository implements SellerUsageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async messagesIn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    month: Temporal.PlainDate,
  ): Promise<number> {
    const row = await this.prisma.tx(market).assistantSellerUsageMonth.findUnique({
      where: {
        marketId: market.marketId,
        marketId_sellerId_month: { marketId: market.marketId, sellerId, month: dateOf(month) },
      },
      select: { messages: true },
    });
    return row?.messages ?? 0;
  }

  async takeMessage(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    month: Temporal.PlainDate,
    limit: number,
  ): Promise<boolean> {
    if (limit <= 0) return false;
    const tx = this.prisma.tx(market);
    const key = { marketId: market.marketId, sellerId, month: dateOf(month) };
    // One conditional statement: under READ COMMITTED the row lock re-checks `messages < limit`,
    // so two requests at the cap never both pass it.
    const counted = () =>
      tx.assistantSellerUsageMonth.updateMany({
        where: { ...key, messages: { lt: limit } },
        data: { messages: { increment: 1 } },
      });
    if ((await counted()).count === 1) return true;
    // No row yet this month: the first message creates it. A concurrent first message that won the
    // insert leaves this one to the conditional update again.
    const created = await tx.assistantSellerUsageMonth.createMany({
      data: [{ ...key, tenantId: market.tenantId, messages: 1 }],
      skipDuplicates: true,
    });
    if (created.count === 1) return true;
    return (await counted()).count === 1;
  }

  async spendOn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    day: Temporal.PlainDate,
  ): Promise<number> {
    const row = await this.prisma.tx(market).assistantSellerSpendDay.findUnique({
      where: {
        marketId: market.marketId,
        marketId_sellerId_day: { marketId: market.marketId, sellerId, day: dateOf(day) },
      },
      select: { spendMicroUsd: true },
    });
    return row === null ? 0 : Number(row.spendMicroUsd);
  }

  async addSpend(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    day: Temporal.PlainDate,
    microUsd: number,
  ): Promise<void> {
    if (!(microUsd > 0)) return;
    const amount = BigInt(Math.ceil(microUsd));
    await this.prisma.tx(market).assistantSellerSpendDay.upsert({
      where: {
        marketId: market.marketId,
        marketId_sellerId_day: { marketId: market.marketId, sellerId, day: dateOf(day) },
      },
      create: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId,
        day: dateOf(day),
        spendMicroUsd: amount,
      },
      update: { spendMicroUsd: { increment: amount } },
    });
  }
}
