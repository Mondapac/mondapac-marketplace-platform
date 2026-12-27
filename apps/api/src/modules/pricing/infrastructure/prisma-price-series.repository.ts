import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  AddPriceSeriesOutcome,
  DueSpecialBoundary,
  PendingHoldCursor,
  PendingHoldView,
  PriceSeriesKey,
  PriceSeriesRepository,
} from '../application/ports/price-series.repository';
import { assertSerializableUnit } from '../application/serializable-unit';
import {
  compareHolds,
  type HoldListFilter,
  type HoldSort,
  type HoldViewCounts,
} from '../domain/hold-list';
import type { PriceAmount } from '../domain/price-amount';
import {
  PriceSeries,
  type PriceHistoryState,
  type PriceSeriesState,
  type RegularPriceRecord,
  type HoldRejectionReason,
  type RegularRecordStatus,
  type RetireCause,
  type SupersedeCause,
} from '../domain/price-series';
import type {
  SpecialPriceRecord,
  SpecialRecordStatus,
  WithdrawCause,
} from '../domain/special-price';

const AGGREGATE_TYPE = 'price-series';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const orNull = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);
const dateOrNull = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);

/** The lower-case kebab status of pricing-data P4, and back. */
const STATUS_TO_ROW: Readonly<Record<RegularRecordStatus, string>> = {
  ACCEPTED: 'accepted',
  PENDING_REVIEW: 'pending-review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  SUPERSEDED: 'superseded',
};
const STATUS_FROM_ROW: Readonly<Record<string, RegularRecordStatus>> = Object.fromEntries(
  Object.entries(STATUS_TO_ROW).map(([domain, row]) => [row, domain as RegularRecordStatus]),
);

const SPECIAL_STATUS_TO_ROW: Readonly<Record<SpecialRecordStatus, string>> = {
  ACCEPTED: 'accepted',
  PENDING_REVIEW: 'pending-review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  SUPERSEDED: 'superseded',
  WITHDRAWN: 'withdrawn',
};
const SPECIAL_STATUS_FROM_ROW: Readonly<Record<string, SpecialRecordStatus>> = Object.fromEntries(
  Object.entries(SPECIAL_STATUS_TO_ROW).map(([domain, row]) => [
    row,
    domain as SpecialRecordStatus,
  ]),
);

function specialStatusFromRow(value: string): SpecialRecordStatus {
  const status = SPECIAL_STATUS_FROM_ROW[value];
  if (status === undefined) throw new Error('price series: unknown stored special status');
  return status;
}

function statusFromRow(value: string): RegularRecordStatus {
  const status = STATUS_FROM_ROW[value];
  if (status === undefined) throw new Error('price series: unknown stored record status');
  return status;
}

/**
 * A stored amount. The CHECKs (pricing-data P1) and the foreign key on the series currency
 * (P2) already hold for it, and `PriceSeries.restore` checks the currency again; the policy
 * maximum of the day of writing is not re-applied to history.
 */
const storedAmount = (minor: bigint, currency: string): PriceAmount =>
  Object.freeze(money(minor, currency)) as PriceAmount;

/** One row of `pricing.regular_price_records`, as the client returns it. */
interface RecordRow {
  readonly id: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly taxInclusive: boolean;
  readonly status: string;
  readonly submittedAt: Date;
  readonly submittedByAccountId: string;
  readonly anchorRecordId: string | null;
  readonly anchorAmountMinor: bigint | null;
  readonly referenceAmountMinor: bigint | null;
  readonly referenceBusinesses: number | null;
  readonly referenceBandPercent: number | null;
  readonly holdDirection: string | null;
  readonly effectiveFrom: Date | null;
  readonly effectiveTo: Date | null;
  readonly supersededAt: Date | null;
  readonly supersededByRecordId: string | null;
  readonly supersedeCause: string | null;
  readonly decidedAt: Date | null;
  readonly decidedByAccountId: string | null;
  readonly decisionReasonCode: string | null;
  readonly decisionNote: string | null;
}

/** One row of `pricing.special_price_records`, as the client returns it. */
interface SpecialRow {
  readonly id: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly taxInclusive: boolean;
  readonly status: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly submittedAt: Date;
  readonly submittedByAccountId: string;
  readonly regularRecordId: string;
  readonly regularAmountMinor: bigint;
  readonly anchorRecordId: string;
  readonly anchorAmountMinor: bigint;
  readonly holdDirection: string | null;
  readonly effectiveFrom: Date | null;
  readonly withdrawnAt: Date | null;
  readonly withdrawCause: string | null;
  readonly supersededAt: Date | null;
  readonly supersededByRecordId: string | null;
  readonly supersedeCause: string | null;
  readonly decidedAt: Date | null;
  readonly decidedByAccountId: string | null;
  readonly decisionReasonCode: string | null;
  readonly decisionNote: string | null;
}

interface SeriesRow {
  readonly id: string;
  readonly marketId: string;
  readonly offerId: string;
  readonly variantId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly currency: string;
  readonly retiredAt: Date | null;
  readonly retireCause: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly regularRecords: readonly RecordRow[];
  readonly specialRecords: readonly SpecialRow[];
}

function recordFromRow(row: RecordRow): RegularPriceRecord {
  return {
    id: row.id as Id<'RegularPriceRecord'>,
    amount: storedAmount(row.amountMinor, row.currency),
    taxInclusive: row.taxInclusive,
    status: statusFromRow(row.status),
    submittedAt: toInstant(row.submittedAt),
    submittedBy: row.submittedByAccountId as Id<'Account'>,
    effectiveFrom: orNull(row.effectiveFrom),
    effectiveTo: orNull(row.effectiveTo),
    anchor:
      row.anchorRecordId === null || row.anchorAmountMinor === null
        ? null
        : {
            recordId: row.anchorRecordId as Id<'RegularPriceRecord'>,
            amount: storedAmount(row.anchorAmountMinor, row.currency),
          },
    reference:
      row.referenceAmountMinor === null ||
      row.referenceBusinesses === null ||
      row.referenceBandPercent === null
        ? null
        : {
            amount: storedAmount(row.referenceAmountMinor, row.currency),
            businesses: row.referenceBusinesses,
            bandPercent: row.referenceBandPercent,
          },
    heldDirection: row.holdDirection as 'up' | 'down' | null,
    supersededBy: row.supersededByRecordId as Id<'RegularPriceRecord'> | null,
    supersededAt: orNull(row.supersededAt),
    supersedeCause: row.supersedeCause as SupersedeCause | null,
    decision:
      row.decidedAt === null || row.decidedByAccountId === null
        ? null
        : {
            decidedAt: toInstant(row.decidedAt),
            decidedBy: row.decidedByAccountId as Id<'Account'>,
            reasonCode: row.decisionReasonCode as HoldRejectionReason | null,
            note: row.decisionNote,
          },
  };
}

function specialFromRow(row: SpecialRow): SpecialPriceRecord {
  return {
    id: row.id as Id<'SpecialPriceRecord'>,
    amount: storedAmount(row.amountMinor, row.currency),
    taxInclusive: row.taxInclusive,
    status: specialStatusFromRow(row.status),
    startsAt: toInstant(row.startsAt),
    endsAt: toInstant(row.endsAt),
    submittedAt: toInstant(row.submittedAt),
    submittedBy: row.submittedByAccountId as Id<'Account'>,
    regular: {
      recordId: row.regularRecordId as Id<'RegularPriceRecord'>,
      amount: storedAmount(row.regularAmountMinor, row.currency),
    },
    anchor: {
      recordId: row.anchorRecordId as Id<'RegularPriceRecord'>,
      amount: storedAmount(row.anchorAmountMinor, row.currency),
    },
    heldDirection: row.holdDirection as 'down' | null,
    effectiveFrom: orNull(row.effectiveFrom),
    withdrawnAt: orNull(row.withdrawnAt),
    withdrawCause: row.withdrawCause as WithdrawCause | null,
    supersededBy: row.supersededByRecordId as Id<'SpecialPriceRecord'> | null,
    supersededAt: orNull(row.supersededAt),
    supersedeCause: row.supersedeCause as SupersedeCause | null,
    decision:
      row.decidedAt === null || row.decidedByAccountId === null
        ? null
        : {
            decidedAt: toInstant(row.decidedAt),
            decidedBy: row.decidedByAccountId as Id<'Account'>,
            reasonCode: row.decisionReasonCode as HoldRejectionReason | null,
            note: row.decisionNote,
          },
  };
}

function seriesFromRow(row: SeriesRow): PriceSeries {
  return PriceSeries.restore({
    id: row.id as Id<'PriceSeries'>,
    marketId: row.marketId as MarketId,
    offerId: row.offerId as Id<'Offer'>,
    variantId: row.variantId as Id<'Variant'>,
    productId: row.productId as Id<'Product'>,
    sellerId: row.sellerId as Id<'Seller'>,
    currency: row.currency,
    createdAt: toInstant(row.createdAt),
    retiredAt: orNull(row.retiredAt),
    retireCause: row.retireCause as RetireCause | null,
    version: row.version,
    regular: row.regularRecords.map(recordFromRow),
    specials: row.specialRecords.map(specialFromRow),
  });
}

/** The columns a save may write on an existing record (pricing-data 7; the column grant). */
function recordChanges(record: RegularPriceRecord) {
  return {
    status: STATUS_TO_ROW[record.status],
    effectiveFrom: dateOrNull(record.effectiveFrom),
    effectiveTo: dateOrNull(record.effectiveTo),
    supersededAt: dateOrNull(record.supersededAt),
    supersededByRecordId: record.supersededBy,
    supersedeCause: record.supersedeCause,
    decidedAt: dateOrNull(record.decision?.decidedAt ?? null),
    decidedByAccountId: record.decision?.decidedBy ?? null,
    decisionReasonCode: record.decision?.reasonCode ?? null,
    decisionNote: record.decision?.note ?? null,
  };
}

/** The columns a save may write on an existing special record (the column grant). */
function specialChanges(record: SpecialPriceRecord) {
  return {
    status: SPECIAL_STATUS_TO_ROW[record.status],
    effectiveFrom: dateOrNull(record.effectiveFrom),
    withdrawnAt: dateOrNull(record.withdrawnAt),
    withdrawCause: record.withdrawCause,
    supersededAt: dateOrNull(record.supersededAt),
    supersededByRecordId: record.supersededBy,
    supersedeCause: record.supersedeCause,
    decidedAt: dateOrNull(record.decision?.decidedAt ?? null),
    decidedByAccountId: record.decision?.decidedBy ?? null,
    decisionReasonCode: record.decision?.reasonCode ?? null,
    decisionNote: record.decision?.note ?? null,
  };
}

function sameSpecialColumns(a: SpecialPriceRecord, b: SpecialPriceRecord): boolean {
  const same = (x: Temporal.Instant | null, y: Temporal.Instant | null): boolean =>
    x === null || y === null ? x === y : x.epochMilliseconds === y.epochMilliseconds;
  return (
    a.status === b.status &&
    same(a.effectiveFrom, b.effectiveFrom) &&
    same(a.withdrawnAt, b.withdrawnAt) &&
    a.withdrawCause === b.withdrawCause &&
    same(a.supersededAt, b.supersededAt) &&
    a.supersededBy === b.supersededBy &&
    a.supersedeCause === b.supersedeCause &&
    same(a.decision?.decidedAt ?? null, b.decision?.decidedAt ?? null) &&
    a.decision?.decidedBy === b.decision?.decidedBy &&
    a.decision?.reasonCode === b.decision?.reasonCode &&
    a.decision?.note === b.decision?.note
  );
}

function sameChangeableColumns(a: RegularPriceRecord, b: RegularPriceRecord): boolean {
  const same = (x: Temporal.Instant | null, y: Temporal.Instant | null): boolean =>
    x === null || y === null ? x === y : x.epochMilliseconds === y.epochMilliseconds;
  return (
    a.status === b.status &&
    same(a.effectiveFrom, b.effectiveFrom) &&
    same(a.effectiveTo, b.effectiveTo) &&
    same(a.supersededAt, b.supersededAt) &&
    a.supersededBy === b.supersededBy &&
    a.supersedeCause === b.supersedeCause &&
    same(a.decision?.decidedAt ?? null, b.decision?.decidedAt ?? null) &&
    a.decision?.decidedBy === b.decision?.decidedBy &&
    a.decision?.reasonCode === b.decision?.reasonCode &&
    a.decision?.note === b.decision?.note
  );
}

const RECORDS_IN_ORDER = {
  regularRecords: { orderBy: [{ submittedAt: 'asc' as const }, { id: 'asc' as const }] },
  specialRecords: { orderBy: [{ submittedAt: 'asc' as const }, { id: 'asc' as const }] },
};

/** The series of these keys, one condition for each Offer. */
function ofKeys({ marketId }: MarketContext, keys: readonly PriceSeriesKey[]) {
  const variantsOf = new Map<string, string[]>();
  for (const { offerId, variantId } of keys) {
    variantsOf.set(offerId, [...(variantsOf.get(offerId) ?? []), variantId]);
  }
  return {
    marketId,
    OR: [...variantsOf].map(([offerId, variantIds]) => ({
      offerId,
      variantId: { in: variantIds },
    })),
  };
}

function bySeries<R extends { readonly seriesId: string }>(
  rows: readonly R[],
): ReadonlyMap<string, readonly R[]> {
  const groups = new Map<string, R[]>();
  for (const row of rows) {
    const group = groups.get(row.seriesId);
    if (group === undefined) groups.set(row.seriesId, [row]);
    else group.push(row);
  }
  return groups;
}

/** The `where` of one stream for a hold-list filter (the stream's own columns; the twin of `holdMatches`). */
function holdWhere(market: MarketContext, filter: HoldListFilter, stream: 'regular' | 'special') {
  // The Market is named inside the relation filter too: the subquery on `price_series` is then
  // scoped (and can use the `(market_id, offer_id, variant_id)` key), not a scan of every Market.
  const series = {
    ...(filter.sellerId === null ? {} : { marketId: market.marketId, sellerId: filter.sellerId }),
  };
  return {
    marketId: market.marketId,
    status: 'pending-review',
    ...(filter.direction === null || stream === 'special'
      ? {}
      : { holdDirection: filter.direction }),
    ...(Object.keys(series).length === 0 ? {} : { series }),
    ...(filter.recordOrOfferId === null
      ? {}
      : {
          OR: [
            { id: filter.recordOrOfferId },
            { series: { marketId: market.marketId, offerId: filter.recordOrOfferId } },
          ],
        }),
    ...(filter.from === null && filter.to === null
      ? {}
      : {
          submittedAt: {
            ...(filter.from === null ? {} : { gte: toDate(filter.from) }),
            ...(filter.to === null ? {} : { lt: toDate(filter.to) }),
          },
        }),
    ...(filter.minAmount === null && filter.maxAmount === null
      ? {}
      : {
          amountMinor: {
            ...(filter.minAmount === null ? {} : { gte: filter.minAmount }),
            ...(filter.maxAmount === null ? {} : { lte: filter.maxAmount }),
          },
        }),
  };
}

const HOLD_SERIES = {
  series: { select: { id: true, offerId: true, variantId: true, sellerId: true } },
};

interface HoldRow extends RecordRow {
  readonly series: {
    readonly id: string;
    readonly offerId: string;
    readonly variantId: string;
    readonly sellerId: string;
  };
}

interface SpecialHoldRow extends SpecialRow {
  readonly series: HoldRow['series'];
}

/**
 * A held special as the queue shows it. The reference is the larger of the regular price and the
 * regular jump anchor it was measured against (it is the one that explains the hold).
 */
function specialHoldFromRow(row: SpecialHoldRow): PendingHoldView {
  if (row.holdDirection !== 'down') {
    // The table's CHECKs make this unreachable for a pending record.
    throw new Error('price series: a pending special without its direction');
  }
  const useAnchor = row.anchorAmountMinor > row.regularAmountMinor;
  return {
    kind: 'special',
    basis: 'jump',
    recordId: row.id as Id<'SpecialPriceRecord'>,
    seriesId: row.series.id as Id<'PriceSeries'>,
    offerId: row.series.offerId as Id<'Offer'>,
    variantId: row.series.variantId as Id<'Variant'>,
    sellerId: row.series.sellerId as Id<'Seller'>,
    amount: storedAmount(row.amountMinor, row.currency),
    anchorRecordId: (useAnchor
      ? row.anchorRecordId
      : row.regularRecordId) as Id<'RegularPriceRecord'>,
    anchorAmount: storedAmount(
      useAnchor ? row.anchorAmountMinor : row.regularAmountMinor,
      row.currency,
    ),
    direction: 'down',
    submittedAt: toInstant(row.submittedAt),
    window: { startsAt: toInstant(row.startsAt), endsAt: toInstant(row.endsAt) },
  };
}

function holdFromRow(row: HoldRow): PendingHoldView {
  const direction = row.holdDirection;
  const jump = row.anchorRecordId !== null && row.anchorAmountMinor !== null;
  const reference = row.anchorRecordId === null && row.referenceAmountMinor !== null;
  if ((direction !== 'up' && direction !== 'down') || jump === reference) {
    // The table's CHECKs make this unreachable for a pending record.
    throw new Error('price series: a pending record without its anchor or reference');
  }
  return {
    kind: 'regular',
    recordId: row.id as Id<'RegularPriceRecord'>,
    seriesId: row.series.id as Id<'PriceSeries'>,
    offerId: row.series.offerId as Id<'Offer'>,
    variantId: row.series.variantId as Id<'Variant'>,
    sellerId: row.series.sellerId as Id<'Seller'>,
    amount: storedAmount(row.amountMinor, row.currency),
    basis: jump ? 'jump' : 'reference',
    anchorRecordId: (row.anchorRecordId as Id<'RegularPriceRecord'> | null) ?? null,
    anchorAmount: storedAmount(
      (jump ? row.anchorAmountMinor : row.referenceAmountMinor) as bigint,
      row.currency,
    ),
    direction,
    submittedAt: toInstant(row.submittedAt),
    window: null,
  };
}

/**
 * {@link PriceSeriesRepository} on `pricing.price_series` and `pricing.regular_price_records`
 * (pricing-data 3.2, 3.3, 3.6). Every statement goes through `PrismaService.tx(market)` with
 * `marketId` at the top level of `where`; writes are single statements, never nested; no raw
 * SQL (H-D1). No row is ever deleted.
 *
 * Slice 1 loads a series with its whole regular history: `PriceSeries.restore` checks that the
 * priced records are contiguous, so a partial working set (pricing-data 6.2) waits for the live
 * index of migration 3 and a domain that accepts it.
 */
export class PrismaPriceSeriesRepository implements PriceSeriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByKey(market: MarketContext, key: PriceSeriesKey): Promise<PriceSeries | null> {
    const row = await this.prisma.tx(market).pricingPriceSeries.findFirst({
      where: { marketId: market.marketId, offerId: key.offerId, variantId: key.variantId },
      include: RECORDS_IN_ORDER,
    });
    return row === null ? null : seriesFromRow(row);
  }

  async findByKeys(
    market: MarketContext,
    keys: readonly PriceSeriesKey[],
  ): Promise<readonly PriceSeries[]> {
    if (keys.length === 0) return [];
    const rows = await this.prisma.tx(market).pricingPriceSeries.findMany({
      where: ofKeys(market, keys),
      include: RECORDS_IN_ORDER,
      orderBy: { id: 'asc' },
    });
    return rows.map(seriesFromRow);
  }

  async findInForceSince(
    market: MarketContext,
    keys: readonly PriceSeriesKey[],
    since: Temporal.Instant,
    max: number | null,
  ): Promise<readonly PriceHistoryState[]> {
    if (keys.length === 0) return [];
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const at = toDate(since);
    const regular = {
      status: { in: ['accepted', 'approved'] },
      effectiveFrom: { not: null },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
    };
    const special = {
      status: { in: ['accepted', 'approved', 'withdrawn'] },
      effectiveFrom: { not: null },
      endsAt: { gt: at },
      OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: at } }],
    };
    const series = await tx.pricingPriceSeries.findMany({
      where: ofKeys(market, keys),
      select: { id: true, offerId: true, variantId: true, currency: true, retiredAt: true },
      orderBy: { id: 'asc' },
    });
    const ids = series.map(({ id }) => id);
    const busy = new Set<string>();
    if (max !== null) {
      const by = { by: ['seriesId' as const], having: { id: { _count: { gt: max } } } };
      const own = { marketId, seriesId: { in: ids } };
      for (const { seriesId } of [
        ...(await tx.pricingRegularPriceRecord.groupBy({ ...by, where: { ...own, ...regular } })),
        ...(await tx.pricingSpecialPriceRecord.groupBy({ ...by, where: { ...own, ...special } })),
      ]) {
        busy.add(seriesId);
      }
    }
    const own = { marketId, seriesId: { in: ids.filter((id) => !busy.has(id)) } };
    const regularOf = bySeries(
      await tx.pricingRegularPriceRecord.findMany({ where: { ...own, ...regular } }),
    );
    const specialsOf = bySeries(
      await tx.pricingSpecialPriceRecord.findMany({ where: { ...own, ...special } }),
    );
    return series
      .filter(({ id }) => !busy.has(id))
      .map((row) => ({
        offerId: row.offerId as Id<'Offer'>,
        variantId: row.variantId as Id<'Variant'>,
        currency: row.currency,
        retiredAt: orNull(row.retiredAt),
        regular: (regularOf.get(row.id) ?? []).map(recordFromRow),
        specials: (specialsOf.get(row.id) ?? []).map(specialFromRow),
      }));
  }

  async findByRecordId(
    market: MarketContext,
    recordId: Id<'RegularPriceRecord'> | Id<'SpecialPriceRecord'>,
  ): Promise<PriceSeries | null> {
    const tx = this.prisma.tx(market);
    const record =
      (await tx.pricingRegularPriceRecord.findFirst({
        where: { marketId: market.marketId, id: recordId },
        select: { seriesId: true },
      })) ??
      (await tx.pricingSpecialPriceRecord.findFirst({
        where: { marketId: market.marketId, id: recordId },
        select: { seriesId: true },
      }));
    if (record === null) return null;
    const row = await tx.pricingPriceSeries.findFirst({
      where: { marketId: market.marketId, id: record.seriesId },
      include: RECORDS_IN_ORDER,
    });
    return row === null ? null : seriesFromRow(row);
  }

  async countPendingHolds(market: MarketContext): Promise<number> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, status: 'pending-review' };
    const [regular, special] = [
      await tx.pricingRegularPriceRecord.count({ where }),
      await tx.pricingSpecialPriceRecord.count({ where }),
    ];
    return regular + special;
  }

  async listPendingHolds(
    market: MarketContext,
    after: PendingHoldCursor | null,
    limit: number,
  ): Promise<readonly PendingHoldView[]> {
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      status: 'pending-review',
      ...(after === null
        ? {}
        : {
            OR: [
              { submittedAt: { gt: toDate(after.submittedAt) } },
              { submittedAt: toDate(after.submittedAt), id: { gt: after.id } },
            ],
          }),
    };
    const orderBy = [{ submittedAt: 'asc' as const }, { id: 'asc' as const }];
    // Each stream's own page, then the merge: the first `limit` of the union are among the first
    // `limit` of each stream.
    const regular = await tx.pricingRegularPriceRecord.findMany({
      where,
      include: HOLD_SERIES,
      orderBy,
      take: limit,
    });
    const special = await tx.pricingSpecialPriceRecord.findMany({
      where,
      include: HOLD_SERIES,
      orderBy,
      take: limit,
    });
    return [...regular.map(holdFromRow), ...special.map(specialHoldFromRow)]
      .sort(
        (a, b) =>
          a.submittedAt.epochMilliseconds - b.submittedAt.epochMilliseconds ||
          (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0),
      )
      .slice(0, limit);
  }

  async queryPendingHolds(
    market: MarketContext,
    filter: HoldListFilter,
    sort: HoldSort,
    offset: number,
    limit: number,
  ): Promise<readonly PendingHoldView[]> {
    const tx = this.prisma.tx(market);
    const effective: HoldSort = sort;
    const orderBy =
      effective.key === 'submitted'
        ? [{ submittedAt: effective.direction }, { id: effective.direction }]
        : [{ amountMinor: effective.direction }, { id: effective.direction }];
    const take = offset + limit;
    const where = (stream: 'regular' | 'special') => holdWhere(market, filter, stream);
    const regular =
      filter.kind === 'special'
        ? []
        : await tx.pricingRegularPriceRecord.findMany({
            where: where('regular'),
            include: HOLD_SERIES,
            orderBy,
            take,
          });
    const special =
      filter.kind === 'regular' || filter.direction === 'up'
        ? []
        : await tx.pricingSpecialPriceRecord.findMany({
            where: where('special'),
            include: HOLD_SERIES,
            orderBy,
            take,
          });
    return [...regular.map(holdFromRow), ...special.map(specialHoldFromRow)]
      .sort((a, b) => compareHolds(a, b, effective))
      .slice(offset, offset + limit);
  }

  async countPendingHoldsWhere(market: MarketContext, filter: HoldListFilter): Promise<number> {
    const tx = this.prisma.tx(market);
    const regular =
      filter.kind === 'special'
        ? 0
        : await tx.pricingRegularPriceRecord.count({ where: holdWhere(market, filter, 'regular') });
    const special =
      filter.kind === 'regular' || filter.direction === 'up'
        ? 0
        : await tx.pricingSpecialPriceRecord.count({ where: holdWhere(market, filter, 'special') });
    return regular + special;
  }

  async pendingHoldViewCounts(market: MarketContext): Promise<HoldViewCounts> {
    const tx = this.prisma.tx(market);
    const base = { marketId: market.marketId, status: 'pending-review' };
    const regularUp = await tx.pricingRegularPriceRecord.count({
      where: { ...base, holdDirection: 'up' },
    });
    const regularDown = await tx.pricingRegularPriceRecord.count({
      where: { ...base, holdDirection: 'down' },
    });
    const special = await tx.pricingSpecialPriceRecord.count({ where: base });
    return {
      all: regularUp + regularDown + special,
      regular: regularUp + regularDown,
      special,
      up: regularUp,
      down: regularDown + special,
    };
  }

  async findPendingHoldsByIds(
    market: MarketContext,
    recordIds: readonly (Id<'RegularPriceRecord'> | Id<'SpecialPriceRecord'>)[],
  ): Promise<readonly PendingHoldView[]> {
    if (recordIds.length === 0) return [];
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      status: 'pending-review',
      id: { in: [...recordIds] },
    };
    const regular = await tx.pricingRegularPriceRecord.findMany({ where, include: HOLD_SERIES });
    const special = await tx.pricingSpecialPriceRecord.findMany({ where, include: HOLD_SERIES });
    return [...regular.map(holdFromRow), ...special.map(specialHoldFromRow)];
  }

  async findPendingHold(
    market: MarketContext,
    recordId: Id<'RegularPriceRecord'> | Id<'SpecialPriceRecord'>,
  ): Promise<PendingHoldView | null> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, id: recordId, status: 'pending-review' };
    const row = await tx.pricingRegularPriceRecord.findFirst({ where, include: HOLD_SERIES });
    if (row !== null) return holdFromRow(row);
    const special = await tx.pricingSpecialPriceRecord.findFirst({ where, include: HOLD_SERIES });
    return special === null ? null : specialHoldFromRow(special);
  }

  async findByOffer(market: MarketContext, offerId: Id<'Offer'>): Promise<readonly PriceSeries[]> {
    const rows = await this.prisma.tx(market).pricingPriceSeries.findMany({
      where: { marketId: market.marketId, offerId },
      include: RECORDS_IN_ORDER,
      orderBy: { id: 'asc' },
    });
    return rows.map(seriesFromRow);
  }

  async findByOffers(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<readonly PriceSeries[]> {
    if (offerIds.length === 0) return [];
    const rows = await this.prisma.tx(market).pricingPriceSeries.findMany({
      where: { marketId: market.marketId, sellerId, offerId: { in: [...offerIds] } },
      include: RECORDS_IN_ORDER,
      orderBy: { id: 'asc' },
    });
    return rows.map(seriesFromRow);
  }

  async findByProductVariant(
    market: MarketContext,
    productId: Id<'Product'>,
    variantId: Id<'Variant'>,
  ): Promise<readonly PriceSeries[]> {
    const rows = await this.prisma.tx(market).pricingPriceSeries.findMany({
      where: { marketId: market.marketId, productId, variantId },
      include: RECORDS_IN_ORDER,
      orderBy: { id: 'asc' },
    });
    return rows.map(seriesFromRow);
  }

  async listDueSpecialBoundaries(
    market: MarketContext,
    now: Temporal.Instant,
    horizonMs: number,
    limit: number,
  ): Promise<readonly DueSpecialBoundary[]> {
    const tx = this.prisma.tx(market);
    const within = { gt: toDate(now.subtract({ milliseconds: horizonMs })), lte: toDate(now) };
    // The marker's absence is a `none` relation filter (NOT EXISTS on the marker's primary key).
    const starts = await tx.pricingSpecialPriceRecord.findMany({
      where: {
        marketId: market.marketId,
        status: { in: ['accepted', 'approved', 'withdrawn'] },
        effectiveFrom: within,
        boundaries: { none: { boundary: 'start' } },
      },
      orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, effectiveFrom: true },
    });
    const ends = await tx.pricingSpecialPriceRecord.findMany({
      where: {
        marketId: market.marketId,
        status: { in: ['accepted', 'approved'] },
        endsAt: within,
        boundaries: { none: { boundary: 'end' } },
      },
      orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, endsAt: true },
    });
    const due: DueSpecialBoundary[] = [
      ...starts.map((row) => ({
        recordId: row.id as Id<'SpecialPriceRecord'>,
        boundary: 'start' as const,
        at: toInstant(row.effectiveFrom as Date),
      })),
      ...ends.map((row) => ({
        recordId: row.id as Id<'SpecialPriceRecord'>,
        boundary: 'end' as const,
        at: toInstant(row.endsAt),
      })),
    ];
    due.sort((a, b) => Temporal.Instant.compare(a.at, b.at));
    return due.slice(0, limit);
  }

  async markSpecialBoundary(
    market: MarketContext,
    recordId: Id<'SpecialPriceRecord'>,
    boundary: 'start' | 'end',
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).pricingSpecialPriceBoundary.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          specialRecordId: recordId,
          boundary,
          markedAt: toDate(now),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async add(market: MarketContext, series: PriceSeries): Promise<AddPriceSeriesOutcome> {
    // Fail closed outside a serializable unit (pricing-data 5.1; Hassan M1): before any read.
    assertSerializableUnit('PriceSeriesRepository.add');
    const state = series.state;
    if (series.storedState !== null) throw new Error('add: the series is stored; use save');
    if (state.marketId !== market.marketId) throw new Error('add: the series is of another Market');
    const tx = this.prisma.tx(market);

    // Both tombstones by primary key (pricing-data 3.6, 6.2), read in the creating unit, which
    // runs serializable (5.1).
    const retiredOffer = await tx.pricingRetiredOffer.findFirst({
      where: { marketId: market.marketId, offerId: state.offerId },
      select: { offerId: true },
    });
    const retiredVariant = await tx.pricingRetiredVariant.findFirst({
      where: {
        marketId: market.marketId,
        productId: state.productId,
        variantId: state.variantId,
      },
      select: { variantId: true },
    });
    if (retiredOffer !== null || retiredVariant !== null) return 'key-retired';

    const { count } = await tx.pricingPriceSeries.createMany({
      data: [
        {
          id: state.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          offerId: state.offerId,
          variantId: state.variantId,
          productId: state.productId,
          sellerId: state.sellerId,
          currency: state.currency,
          retiredAt: null,
          retireCause: null,
          version: 1,
          createdAt: toDate(state.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    // Zero rows: the key (or the id) is taken, a lost creation race (P 10).
    if (count !== 1) throw new StaleAggregateError(AGGREGATE_TYPE, state.id);

    const inserted: PriceSeriesState = {
      ...state,
      retiredAt: null,
      retireCause: null,
      version: 1,
      regular: [],
      specials: [],
    };
    await this.#write(market, inserted, state);
    series.markStored();
    return 'added';
  }

  async save(market: MarketContext, series: PriceSeries): Promise<void> {
    const stored = series.storedState;
    if (stored === null) throw new Error('save: the series was never stored; use add');
    if (series.state.marketId !== market.marketId) {
      throw new Error('save: the series is of another Market');
    }
    await this.#write(market, stored, series.state);
    series.markStored();
  }

  /**
   * Writes `next` over `stored` in the order of pricing-data P7: the version first (a concurrent
   * writer of the series waits on that row and then finds it stale), then the updates that shrink
   * (supersede, close a period), then the ones that start a period, then the new records.
   */
  async #write(market: MarketContext, stored: PriceSeriesState, next: PriceSeriesState) {
    if (next.version === stored.version) return;
    if (next.id !== stored.id) throw new Error('save: another series');
    const tx = this.prisma.tx(market);

    const { count } = await tx.pricingPriceSeries.updateMany({
      where: { marketId: market.marketId, id: next.id, version: stored.version },
      data: {
        version: next.version,
        retiredAt: dateOrNull(next.retiredAt),
        retireCause: next.retireCause,
      },
    });
    if (count !== 1) throw new StaleAggregateError(AGGREGATE_TYPE, next.id);

    const before = new Map(stored.regular.map((record) => [record.id, record]));
    if (stored.regular.some((record) => !next.regular.some((r) => r.id === record.id))) {
      throw new Error('save: a stored record is missing; records are never removed');
    }
    const changed = next.regular.filter((record) => {
      const old = before.get(record.id);
      return old !== undefined && !sameChangeableColumns(old, record);
    });
    // A record that starts a period (an approval, slice 4) comes after every shrink.
    const starts = (record: RegularPriceRecord): boolean =>
      before.get(record.id)?.effectiveFrom === null && record.effectiveFrom !== null;
    const ordered = [...changed.filter((record) => !starts(record)), ...changed.filter(starts)];
    for (const record of ordered) {
      const updated = await tx.pricingRegularPriceRecord.updateMany({
        where: { marketId: market.marketId, seriesId: next.id, id: record.id },
        data: recordChanges(record),
      });
      if (updated.count !== 1) {
        throw new Error('save: a stored record was not updated exactly once');
      }
    }

    const added = next.regular.filter((record) => !before.has(record.id));
    if (added.length > 0) await this.#insertRegular(market, next, added);
    await this.#writeSpecials(market, stored, next);
  }

  /** The special stream, in the same statement order: shrink (withdraw, supersede, reject), start (approve), insert. */
  async #writeSpecials(market: MarketContext, stored: PriceSeriesState, next: PriceSeriesState) {
    const tx = this.prisma.tx(market);
    const before = new Map(stored.specials.map((record) => [record.id, record]));
    if (stored.specials.some((record) => !next.specials.some((r) => r.id === record.id))) {
      throw new Error('save: a stored special is missing; records are never removed');
    }
    const changed = next.specials.filter((record) => {
      const old = before.get(record.id);
      return old !== undefined && !sameSpecialColumns(old, record);
    });
    const starts = (record: SpecialPriceRecord): boolean =>
      before.get(record.id)?.effectiveFrom === null && record.effectiveFrom !== null;
    const ordered = [...changed.filter((record) => !starts(record)), ...changed.filter(starts)];
    for (const record of ordered) {
      const updated = await tx.pricingSpecialPriceRecord.updateMany({
        where: { marketId: market.marketId, seriesId: next.id, id: record.id },
        data: specialChanges(record),
      });
      if (updated.count !== 1) {
        throw new Error('save: a stored special was not updated exactly once');
      }
    }
    const added = next.specials.filter((record) => !before.has(record.id));
    if (added.length === 0) return;
    await tx.pricingSpecialPriceRecord.createMany({
      data: added.map((record) => {
        if (record.amount.currency !== next.currency) {
          throw new Error('save: a special in another currency than the series');
        }
        return {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          seriesId: next.id,
          amountMinor: record.amount.amount,
          currency: record.amount.currency,
          taxInclusive: record.taxInclusive,
          startsAt: toDate(record.startsAt),
          endsAt: toDate(record.endsAt),
          submittedAt: toDate(record.submittedAt),
          submittedByAccountId: record.submittedBy,
          regularRecordId: record.regular.recordId,
          regularAmountMinor: record.regular.amount.amount,
          anchorRecordId: record.anchor.recordId,
          anchorAmountMinor: record.anchor.amount.amount,
          holdDirection: record.heldDirection,
          ...specialChanges(record),
        };
      }),
    });
  }

  async #insertRegular(
    market: MarketContext,
    next: PriceSeriesState,
    added: readonly RegularPriceRecord[],
  ) {
    const tx = this.prisma.tx(market);
    await tx.pricingRegularPriceRecord.createMany({
      data: added.map((record) => {
        if (record.amount.currency !== next.currency) {
          throw new Error('save: a record in another currency than the series');
        }
        return {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          seriesId: next.id,
          amountMinor: record.amount.amount,
          currency: record.amount.currency,
          taxInclusive: record.taxInclusive,
          submittedAt: toDate(record.submittedAt),
          submittedByAccountId: record.submittedBy,
          anchorRecordId: record.anchor?.recordId ?? null,
          anchorAmountMinor: record.anchor?.amount.amount ?? null,
          referenceAmountMinor: record.reference?.amount.amount ?? null,
          referenceBusinesses: record.reference?.businesses ?? null,
          referenceBandPercent: record.reference?.bandPercent ?? null,
          holdDirection: record.heldDirection,
          ...recordChanges(record),
        };
      }),
    });
  }
}
