import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { TaxStrategy } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  DraftContent,
  RateVersionRecord,
  RateVersionRepository,
  VersionStamp,
} from '../application/ports/rate-version.repository';
import { ratesFromStored, type StoredVersionStatus } from '../domain/rate-version';

/**
 * The guard trigger and the unique start. The use case checks both first, so either answers only when
 * the clock of the node and the clock of the database differ: the admin looks again.
 */
const REFUSED: ReadonlySet<string> = new Set(['23001', '23505']);

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null) => (date === null ? null : toInstant(date));

const toRecord = (row: TaxStrategy): RateVersionRecord => ({
  id: row.id as Id<'TaxStrategy'>,
  version: row.version,
  name: row.name,
  status: row.status as StoredVersionStatus,
  // Only this module writes a row, checked: a bad shape means damage and reads as "no rates".
  rates: ratesFromStored(row),
  unnamedCategoryRateBps: row.unnamedCategoryRateBps,
  startsAt: maybeInstant(row.startsAt),
  startsNow: row.startsNow,
  scheduledAt: maybeInstant(row.scheduledAt),
  scheduledBy: row.scheduledBy as Id<'Account'> | null,
  scheduleReason: row.scheduleReason,
  cancelledAt: maybeInstant(row.cancelledAt),
  cancelledBy: row.cancelledBy as Id<'Account'> | null,
  cancelReason: row.cancelReason,
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedBy as Id<'Account'>,
});

const contentOf = ({ name, rates, start }: DraftContent) => ({
  name,
  categoryRatesBps: { ...rates.categoryRatesBps },
  deliveryRateBps: rates.deliveryRateBps,
  commissionRateBps: rates.commissionRateBps,
  defaultRateBps: rates.defaultRateBps,
  startsNow: start.now,
  startsAt: start.now ? null : toDate(start.at),
});

const stampOf = ({ expectedVersion, at, by }: Omit<VersionStamp, 'id'>) => ({
  version: expectedVersion + 1,
  updatedAt: toDate(at),
  updatedBy: by,
});

/** {@link RateVersionRepository} on `tax.tax_strategies`, scoped by `marketId` in every `where`. */
export class PrismaRateVersionRepository implements RateVersionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).taxStrategy.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async scheduled(market: MarketContext) {
    const rows = await this.prisma.tx(market).taxStrategy.findMany({
      where: { marketId: market.marketId, status: 'scheduled' },
    });
    return rows.map(toRecord);
  }

  async find(market: MarketContext, id: Id<'TaxStrategy'>) {
    const row = await this.prisma.tx(market).taxStrategy.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toRecord(row);
  }

  async inForceAt(market: MarketContext, instant: Temporal.Instant) {
    const row = await this.prisma.tx(market).taxStrategy.findFirst({
      where: {
        marketId: market.marketId,
        status: 'scheduled',
        OR: [{ startsAt: null }, { startsAt: { lte: toDate(instant) } }],
      },
      orderBy: { startsAt: { sort: 'desc', nulls: 'last' } },
    });
    if (row === null) return null;
    const record = toRecord(row);
    if (record.rates === null) throw new Error('tax.stored-rates-invalid');
    return record;
  }

  countDrafts(market: MarketContext) {
    return this.prisma.tx(market).taxStrategy.count({
      where: { marketId: market.marketId, status: 'draft' },
    });
  }

  async lock(market: MarketContext, at: Temporal.Instant) {
    // The guarded client sends no raw SQL: the update takes the row lock until the unit ends.
    const { taxRateLock } = this.prisma.tx(market);
    await taxRateLock.createMany({
      data: [{ marketId: market.marketId, tenantId: market.tenantId, touchedAt: toDate(at) }],
      skipDuplicates: true,
    });
    await taxRateLock.updateMany({
      where: { marketId: market.marketId },
      data: { touchedAt: toDate(at) },
    });
  }

  async insertDraft(
    market: MarketContext,
    draft: Parameters<RateVersionRepository['insertDraft']>[1],
  ) {
    await this.prisma.tx(market).taxStrategy.create({
      data: {
        id: draft.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        status: 'draft',
        ...contentOf(draft),
        ...stampOf({ ...draft, expectedVersion: 0 }),
        createdAt: toDate(draft.at),
      },
    });
  }

  saveDraft(market: MarketContext, draft: DraftContent & VersionStamp) {
    return this.#write(market, draft, 'draft', contentOf(draft));
  }

  async removeDraft(
    market: MarketContext,
    { id, expectedVersion }: Pick<VersionStamp, 'id' | 'expectedVersion'>,
  ) {
    const removed = await this.prisma.tx(market).taxStrategy.deleteMany({
      where: { marketId: market.marketId, id, status: 'draft', version: expectedVersion },
    });
    if (removed.count !== 1) throw new StaleAggregateError('TaxRateVersion', id);
  }

  schedule(market: MarketContext, change: Parameters<RateVersionRepository['schedule']>[1]) {
    return this.#write(market, change, 'draft', {
      status: 'scheduled',
      startsAt: toDate(change.startsAt),
      scheduledAt: toDate(change.at),
      scheduledBy: change.by,
      scheduleReason: change.reason,
    });
  }

  cancel(market: MarketContext, change: Parameters<RateVersionRepository['cancel']>[1]) {
    return this.#write(market, change, 'scheduled', {
      status: 'cancelled',
      cancelledAt: toDate(change.at),
      cancelledBy: change.by,
      cancelReason: change.reason,
    });
  }

  async #write(
    market: MarketContext,
    stamp: VersionStamp,
    from: StoredVersionStatus,
    data: object,
  ): Promise<void> {
    const where = {
      marketId: market.marketId,
      id: stamp.id,
      status: from,
      version: stamp.expectedVersion,
    };
    let count = 0;
    try {
      ({ count } = await this.prisma
        .tx(market)
        .taxStrategy.updateMany({ where, data: { ...data, ...stampOf(stamp) } }));
    } catch (error) {
      if (!REFUSED.has(reduceDatabaseError(error)?.sqlState ?? '')) throw error;
    }
    if (count !== 1) throw new StaleAggregateError('TaxRateVersion', stamp.id);
  }
}
