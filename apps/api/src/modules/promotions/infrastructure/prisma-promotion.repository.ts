import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  LockContendedError,
  type CriterionCounts,
  type LiveScope,
  type PromotionSearch,
  type PromotionSearchPage,
  type StatusCriterion,
  type PromotionFilter,
  type PromotionRepository,
  type RunningBudget,
  type UsageRecord,
} from '../application/ports/promotion.repository';
import { UNIT_SALE_TYPES, type SaleRun } from '../domain/was-price';
import { GOODS_FIELDS, GOODS_TARGETS } from '../domain/goods-target';
import type { PackDateKind } from '../domain/pack-date';
import { CODE_TYPES, CREDIT_TYPES } from '../domain/promotion';
import { isOpenAt, WEEKDAYS, type PromotionHours } from '../domain/promotion-hours';
import type {
  CreatableType,
  Funding,
  PausedBy,
  PromotionRecord,
  PromotionStatus,
  SegmentKind,
  SystemPurpose,
} from '../domain/promotion';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface Row {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly name: string;
  readonly funding: string;
  readonly platformSplitBps: number | null;
  readonly ownerSellerId: string | null;
  readonly combinable: boolean;
  readonly code: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly testMode: boolean;
  readonly specialCampaign: boolean;
  readonly priorApproved: boolean;
  readonly pausedBy: string | null;
  readonly currency: string;
  readonly rewardKind: string;
  readonly rewardBps: number | null;
  readonly rewardAmountMinor: bigint | null;
  readonly capMinor: bigint | null;
  readonly maxPerOrderMinor: bigint | null;
  readonly maxTotalUses: number | null;
  readonly maxUsesPerCustomer: number | null;
  readonly budgetMinor: bigint | null;
  readonly minSpendMinor: bigint | null;
  readonly systemPurpose: string | null;
  readonly createdByAccountId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly buyQty: number | null;
  readonly getQty: number | null;
  readonly giftProductId: string | null;
  readonly groupQty: number | null;
  readonly maxRepeatsPerOrder: number | null;
  readonly flashUnitLimit: number | null;
  readonly flashTimeZone: string | null;
  readonly packDateKind: string | null;
  readonly packDate: Date | null;
  readonly segmentKind: string | null;
  readonly segmentMinDays: number | null;
  readonly segmentGroupId: string | null;
  readonly refereeRewardMinor: bigint | null;
  readonly hoursWeekdays: number | null;
  readonly hoursFromMinute: number | null;
  readonly hoursUntilMinute: number | null;
  readonly hoursTimeZone: string | null;
  readonly targets: readonly { readonly kind: string; readonly value: string }[];
  readonly tiers: readonly {
    readonly thresholdMinor: bigint;
    readonly rewardKind: string;
    readonly rewardBps: number | null;
    readonly rewardAmountMinor: bigint | null;
  }[];
  readonly bundleItems: readonly { readonly productId: string; readonly quantity: number }[];
}

/** Every read loads a promotion with its targets, tiers and bundle items. */
const WITH_CHILDREN = { targets: true, tiers: true, bundleItems: true } as const;

/** Weekdays as bits: Monday 1, Tuesday 2, to Sunday 64. */
const dayBits = (weekdays: readonly number[]): number =>
  weekdays.reduce((bits, day) => bits | (1 << (day - 1)), 0);

/** The hours of a row: its four columns are all set or all null (CHECK). */
function hoursOfRow(row: Row): PromotionHours | null {
  const { hoursWeekdays: bits, hoursFromMinute, hoursUntilMinute, hoursTimeZone } = row;
  if (bits === null || hoursFromMinute === null) return null;
  if (hoursUntilMinute === null || hoursTimeZone === null) return null;
  return {
    weekdays: WEEKDAYS.filter((day) => (bits & (1 << (day - 1))) !== 0),
    fromMinute: hoursFromMinute,
    untilMinute: hoursUntilMinute,
    timeZone: hoursTimeZone,
  };
}

function toRecord(row: Row): PromotionRecord {
  const targets = (kind: string) =>
    row.targets
      .filter((target) => target.kind === kind)
      .map((target) => target.value)
      .sort();
  return {
    id: row.id as Id<'Promotion'>,
    type: row.type as CreatableType,
    status: row.status as PromotionStatus,
    name: row.name,
    funding: row.funding as Funding,
    platformSplitBps: row.platformSplitBps,
    ownerSellerId: row.ownerSellerId as Id<'Seller'> | null,
    combinable: row.combinable,
    code: row.code,
    startsAt: fromDate(row.startsAt),
    endsAt: row.endsAt === null ? null : fromDate(row.endsAt),
    testMode: row.testMode,
    specialCampaign: row.specialCampaign,
    priorApproved: row.priorApproved,
    pausedBy: row.pausedBy as PausedBy | null,
    currency: row.currency,
    reward:
      row.rewardKind === 'PERCENT'
        ? { kind: 'PERCENT', bps: row.rewardBps ?? 0 }
        : { kind: 'FIXED', amount: row.rewardAmountMinor ?? 0n },
    capMinor: row.capMinor,
    maxPerOrderMinor: row.maxPerOrderMinor,
    maxTotalUses: row.maxTotalUses,
    maxUsesPerCustomer: row.maxUsesPerCustomer,
    budgetMinor: row.budgetMinor,
    minSpendMinor: row.minSpendMinor,
    productIds: targets('PRODUCT') as Id<'Product'>[],
    categoryIds: targets('CATEGORY') as Id<'Category'>[],
    brandIds: targets('BRAND') as Id<'Brand'>[],
    collectionIds: targets('COLLECTION') as Id<'StorefrontShowcase'>[],
    sellerIds: targets('SELLER') as Id<'Seller'>[],
    zones: targets('ZONE'),
    tiers: [...row.tiers]
      .sort((a, b) =>
        a.thresholdMinor < b.thresholdMinor ? -1 : a.thresholdMinor > b.thresholdMinor ? 1 : 0,
      )
      .map((tier) => ({
        thresholdMinor: tier.thresholdMinor,
        reward:
          tier.rewardKind === 'PERCENT'
            ? { kind: 'PERCENT' as const, bps: tier.rewardBps ?? 0 }
            : { kind: 'FIXED' as const, amount: tier.rewardAmountMinor ?? 0n },
      })),
    buyQty: row.buyQty,
    getQty: row.getQty,
    giftProductId: row.giftProductId as Id<'Product'> | null,
    groupQty: row.groupQty,
    bundleItems: [...row.bundleItems]
      .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0))
      .map((item) => ({ productId: item.productId as Id<'Product'>, quantity: item.quantity })),
    maxRepeatsPerOrder: row.maxRepeatsPerOrder,
    flashUnitLimit: row.flashUnitLimit,
    flashTimeZone: row.flashTimeZone,
    packDate:
      row.packDate === null || row.packDateKind === null
        ? null
        : {
            kind: row.packDateKind as PackDateKind,
            // A DATE column: midnight UTC of that day.
            date: row.packDate.toISOString().slice(0, 10),
          },
    segmentKind: row.segmentKind as SegmentKind | null,
    segmentMinDays: row.segmentMinDays,
    segmentGroupId: row.segmentGroupId,
    refereeRewardMinor: row.refereeRewardMinor,
    hours: hoursOfRow(row),
    systemPurpose: row.systemPurpose as SystemPurpose | null,
    createdByAccountId: row.createdByAccountId as Id<'Account'> | null,
    createdAt: fromDate(row.createdAt),
    updatedAt: fromDate(row.updatedAt),
  };
}

/** The columns an edit may change (the rest of a promotion never changes). */
const editable = (record: PromotionRecord) => ({
  name: record.name,
  status: record.status,
  platformSplitBps: record.platformSplitBps,
  combinable: record.combinable,
  startsAt: toDate(record.startsAt),
  endsAt: record.endsAt === null ? null : toDate(record.endsAt),
  testMode: record.testMode,
  specialCampaign: record.specialCampaign,
  priorApproved: record.priorApproved,
  pausedBy: record.pausedBy,
  rewardKind: record.reward.kind,
  rewardBps: record.reward.kind === 'PERCENT' ? record.reward.bps : null,
  rewardAmountMinor: record.reward.kind === 'FIXED' ? record.reward.amount : null,
  capMinor: record.capMinor,
  maxPerOrderMinor: record.maxPerOrderMinor,
  maxTotalUses: record.maxTotalUses,
  maxUsesPerCustomer: record.maxUsesPerCustomer,
  budgetMinor: record.budgetMinor,
  minSpendMinor: record.minSpendMinor,
  buyQty: record.buyQty,
  getQty: record.getQty,
  giftProductId: record.giftProductId,
  groupQty: record.groupQty,
  maxRepeatsPerOrder: record.maxRepeatsPerOrder,
  flashUnitLimit: record.flashUnitLimit,
  flashTimeZone: record.flashTimeZone,
  segmentKind: record.segmentKind,
  segmentMinDays: record.segmentMinDays,
  segmentGroupId: record.segmentGroupId,
  refereeRewardMinor: record.refereeRewardMinor,
  hoursWeekdays: record.hours === null ? null : dayBits(record.hours.weekdays),
  hoursFromMinute: record.hours?.fromMinute ?? null,
  hoursUntilMinute: record.hours?.untilMinute ?? null,
  hoursTimeZone: record.hours?.timeZone ?? null,
  updatedAt: toDate(record.updatedAt),
});

const tierRows = (market: MarketContext, record: PromotionRecord) =>
  record.tiers.map((tier) => ({
    marketId: market.marketId,
    tenantId: market.tenantId,
    promotionId: record.id,
    thresholdMinor: tier.thresholdMinor,
    rewardKind: tier.reward.kind,
    rewardBps: tier.reward.kind === 'PERCENT' ? tier.reward.bps : null,
    rewardAmountMinor: tier.reward.kind === 'FIXED' ? tier.reward.amount : null,
  }));

const bundleRows = (market: MarketContext, record: PromotionRecord) =>
  record.bundleItems.map((item) => ({
    marketId: market.marketId,
    tenantId: market.tenantId,
    promotionId: record.id,
    productId: item.productId,
    quantity: item.quantity,
  }));

const targetRows = (market: MarketContext, record: PromotionRecord) =>
  [
    ...GOODS_TARGETS.flatMap((kind) =>
      record[GOODS_FIELDS[kind]].map((value) => ({ kind, value })),
    ),
    ...record.sellerIds.map((value) => ({ kind: 'SELLER', value })),
    ...record.zones.map((value) => ({ kind: 'ZONE', value })),
  ].map((target) => ({
    marketId: market.marketId,
    tenantId: market.tenantId,
    promotionId: record.id,
    ...target,
  }));

type Where = Prisma.PromotionsPromotionWhereInput;

const CRITERIA: readonly StatusCriterion[] = [
  'ACTIVE',
  'SCHEDULED',
  'PAUSED',
  'NEEDS_REVIEW',
  'ENDED',
  'PENDING_APPROVAL',
  'REJECTED',
  'BUDGET_USED_UP',
];

/**
 * The rows of one display status (domain/display-status.ts says the same in code): the tab and the
 * count use this one clause, so a row is on a tab if and only if it shows that status.
 */
function criterionWhere(
  criterion: StatusCriterion,
  now: Date,
  budgetUsedUpIds: readonly string[],
  reviewIds: readonly string[],
  hideBudget: boolean,
): Where {
  const notEnded: Where = { OR: [{ endsAt: null }, { endsAt: { gt: now } }] };
  switch (criterion) {
    case 'NEEDS_REVIEW':
      return { id: { in: [...reviewIds] } };
    case 'REJECTED':
    case 'PENDING_APPROVAL':
      return { status: criterion };
    case 'ENDED':
      return { status: { in: ['ACTIVE', 'PAUSED'] }, endsAt: { not: null, lte: now } };
    case 'PAUSED':
      return { AND: [{ status: 'PAUSED' }, notEnded] };
    case 'SCHEDULED':
      return { AND: [{ status: 'ACTIVE', startsAt: { gt: now } }, notEnded] };
    case 'BUDGET_USED_UP':
      return {
        AND: [
          { status: 'ACTIVE', startsAt: { lte: now }, id: { in: [...budgetUsedUpIds] } },
          notEnded,
        ],
      };
    case 'ACTIVE':
      return {
        AND: [
          {
            status: 'ACTIVE',
            startsAt: { lte: now },
            ...(hideBudget ? {} : { id: { notIn: [...budgetUsedUpIds] } }),
          },
          notEnded,
        ],
      };
  }
}

/** The restrictions of a search other than its status criterion. */
function restrictionsOf(search: PromotionSearch): Where[] {
  const and: Where[] = [];
  if (search.text !== null) {
    and.push({
      OR: [
        { name: { contains: search.text, mode: 'insensitive' } },
        { code: { startsWith: search.text.toUpperCase() } },
      ],
    });
  }
  if (search.types.length > 0) and.push({ type: { in: [...search.types] } });
  if (search.owner === 'PLATFORM') and.push({ ownerSellerId: null });
  if (search.owner === 'SELLER') and.push({ ownerSellerId: { not: null } });
  if (search.ownerSellerId !== undefined) and.push({ ownerSellerId: search.ownerSellerId });
  if (search.funding !== null) and.push({ funding: search.funding });
  if (search.onlyIds != null) and.push({ id: { in: [...search.onlyIds] } });
  return and;
}

/** The Market stays at the top of the filter, where the persistence guard looks for it. */
const inMarket = (market: MarketContext, ...restrictions: Where[]): Where => ({
  marketId: market.marketId,
  AND: restrictions,
});

function orderOf(search: PromotionSearch): Prisma.PromotionsPromotionOrderByWithRelationInput[] {
  const direction = search.descending ? 'desc' : 'asc';
  const primary: Prisma.PromotionsPromotionOrderByWithRelationInput =
    search.sort === 'STARTS'
      ? { startsAt: direction }
      : search.sort === 'ENDS'
        ? { endsAt: { sort: direction, nulls: 'last' } }
        : search.sort === 'NAME'
          ? { name: direction }
          : search.sort === 'USES'
            ? { usage: { usesCount: direction } }
            : { createdAt: direction };
  // The id breaks ties, so a page boundary never repeats or skips a row.
  return [primary, { id: direction }];
}

/** {@link PromotionRepository} on `promotions.promotions` and its children, scoped by `marketId`. */
export class PrismaPromotionRepository implements PromotionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async existingCodes(
    market: MarketContext,
    codes: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (codes.length === 0) return new Set();
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: { marketId: market.marketId, code: { in: [...codes] } },
      select: { code: true },
    });
    return new Set(rows.flatMap((row) => (row.code === null ? [] : [row.code])));
  }

  async insert(
    market: MarketContext,
    record: PromotionRecord,
  ): Promise<'inserted' | 'duplicate-code'> {
    const tx = this.prisma.tx(market);
    // ON CONFLICT DO NOTHING: a taken code, or purpose, does not abort the unit's transaction.
    const created = await tx.promotionsPromotion.createMany({
      data: [
        {
          ...editable(record),
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          type: record.type,
          funding: record.funding,
          ownerSellerId: record.ownerSellerId,
          code: record.code,
          currency: record.currency,
          // Never updated: the application role has no grant to.
          packDateKind: record.packDate?.kind ?? null,
          packDate: record.packDate === null ? null : new Date(`${record.packDate.date}T00:00:00Z`),
          systemPurpose: record.systemPurpose ?? null,
          createdByAccountId: record.createdByAccountId,
          createdAt: toDate(record.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 0) return 'duplicate-code';
    await tx.promotionsUsage.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        promotionId: record.id,
        usesCount: 0,
        spentMinor: 0n,
        sellerShareMinor: 0n,
        platformShareMinor: 0n,
        updatedAt: toDate(record.createdAt),
      },
    });
    const targets = targetRows(market, record);
    if (targets.length > 0) await tx.promotionsTarget.createMany({ data: targets });
    const tiers = tierRows(market, record);
    if (tiers.length > 0) await tx.promotionsTier.createMany({ data: tiers });
    const items = bundleRows(market, record);
    if (items.length > 0) await tx.promotionsBundleItem.createMany({ data: items });
    return 'inserted';
  }

  async update(market: MarketContext, record: PromotionRecord): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.promotionsPromotion.updateMany({
      where: { marketId: market.marketId, id: record.id },
      data: editable(record),
    });
    await tx.promotionsTarget.deleteMany({
      where: { marketId: market.marketId, promotionId: record.id },
    });
    const targets = targetRows(market, record);
    if (targets.length > 0) await tx.promotionsTarget.createMany({ data: targets });
    // The tiers and the bundle items are replaced as sets too.
    await tx.promotionsTier.deleteMany({
      where: { marketId: market.marketId, promotionId: record.id },
    });
    const tiers = tierRows(market, record);
    if (tiers.length > 0) await tx.promotionsTier.createMany({ data: tiers });
    await tx.promotionsBundleItem.deleteMany({
      where: { marketId: market.marketId, promotionId: record.id },
    });
    const items = bundleRows(market, record);
    if (items.length > 0) await tx.promotionsBundleItem.createMany({ data: items });
  }

  async find(market: MarketContext, id: Id<'Promotion'>): Promise<PromotionRecord | null> {
    const row = await this.prisma.tx(market).promotionsPromotion.findFirst({
      where: { marketId: market.marketId, id },
      include: WITH_CHILDREN,
    });
    return row === null ? null : toRecord(row);
  }

  async findByCode(market: MarketContext, code: string): Promise<PromotionRecord | null> {
    const row = await this.prisma.tx(market).promotionsPromotion.findFirst({
      where: { marketId: market.marketId, code },
      include: WITH_CHILDREN,
    });
    return row === null ? null : toRecord(row);
  }

  async findByPurpose(
    market: MarketContext,
    systemPurpose: SystemPurpose,
  ): Promise<PromotionRecord | null> {
    const row = await this.prisma.tx(market).promotionsPromotion.findFirst({
      where: { marketId: market.marketId, systemPurpose },
      include: WITH_CHILDREN,
    });
    return row === null ? null : toRecord(row);
  }

  async findForUpdate(market: MarketContext, id: Id<'Promotion'>): Promise<PromotionRecord | null> {
    const tx = this.prisma.tx(market);
    // The client sends no raw SQL, so the lock is a row update that changes nothing: it takes the
    // row lock until the unit ends. Every change moves `updated_at`, so a row that moved since it
    // was read matches no row; read it again and lock the new version.
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await tx.promotionsPromotion.findFirst({
        where: { marketId: market.marketId, id },
        include: WITH_CHILDREN,
      });
      if (row === null) return null;
      const locked = await tx.promotionsPromotion.updateMany({
        where: { marketId: market.marketId, id, updatedAt: row.updatedAt },
        data: { updatedAt: row.updatedAt },
      });
      if (locked.count !== 1) continue;
      // The row is ours now: read it again, so what is returned is what the lock protects.
      const held = await tx.promotionsPromotion.findFirst({
        where: { marketId: market.marketId, id },
        include: WITH_CHILDREN,
      });
      return held === null ? null : toRecord(held);
    }
    throw new LockContendedError('promotions.promotion');
  }

  async findMany(
    market: MarketContext,
    ids: readonly Id<'Promotion'>[],
  ): Promise<readonly PromotionRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      include: WITH_CHILDREN,
    });
    return rows.map(toRecord);
  }

  async codesEndingBetween(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<readonly Id<'Promotion'>[]> {
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        status: 'ACTIVE',
        type: { in: [...CODE_TYPES] },
        testMode: false,
        endsAt: { gte: toDate(from), lt: toDate(to) },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'Promotion'>);
  }

  async list(market: MarketContext, filter: PromotionFilter): Promise<readonly PromotionRecord[]> {
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        ...(filter.status === undefined ? {} : { status: filter.status }),
        ...(filter.ownerSellerId === undefined ? {} : { ownerSellerId: filter.ownerSellerId }),
      },
      include: WITH_CHILDREN,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(toRecord);
  }

  async search(
    market: MarketContext,
    search: PromotionSearch,
    now: Temporal.Instant,
  ): Promise<PromotionSearchPage> {
    const tx = this.prisma.tx(market);
    const at = toDate(now);
    const criteria = [search.criterion, search.shown ?? null].filter((one) => one !== null);
    const budgetIds = criteria.some((one) => one === 'ACTIVE' || one === 'BUDGET_USED_UP')
      ? await this.budgetUsedUpIds(market)
      : [];
    const where = inMarket(
      market,
      ...restrictionsOf(search),
      ...criteria.map((one) =>
        criterionWhere(one, at, budgetIds, search.reviewPromotionIds, search.hideBudget),
      ),
    );
    const total = await tx.promotionsPromotion.count({ where });
    const rows = await tx.promotionsPromotion.findMany({
      where,
      include: WITH_CHILDREN,
      orderBy: orderOf(search),
      skip: search.offset,
      take: search.limit,
    });
    return { records: rows.map(toRecord), total };
  }

  async countByCriterion(
    market: MarketContext,
    search: PromotionSearch,
    now: Temporal.Instant,
  ): Promise<CriterionCounts> {
    const tx = this.prisma.tx(market);
    const at = toDate(now);
    const budgetIds = await this.budgetUsedUpIds(market);
    const base = restrictionsOf(search);
    if (search.shown != null) {
      base.push(
        criterionWhere(search.shown, at, budgetIds, search.reviewPromotionIds, search.hideBudget),
      );
    }
    const counts = new Map<StatusCriterion | 'ALL', number>();
    counts.set('ALL', await tx.promotionsPromotion.count({ where: inMarket(market, ...base) }));
    for (const criterion of CRITERIA) {
      counts.set(
        criterion,
        await tx.promotionsPromotion.count({
          where: inMarket(
            market,
            ...base,
            criterionWhere(criterion, at, budgetIds, search.reviewPromotionIds, search.hideBudget),
          ),
        }),
      );
    }
    return counts;
  }

  /**
   * The live promotions whose budget is spent. The counters sit in another table, and a column
   * cannot be compared with another table's column in a filter, so the few promotions that have a
   * budget are read with their spend and compared here. Credit types keep no spend in the counters.
   */
  private async budgetUsedUpIds(market: MarketContext): Promise<string[]> {
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        status: 'ACTIVE',
        budgetMinor: { not: null },
        type: { notIn: [...CREDIT_TYPES] },
      },
      select: { id: true, budgetMinor: true, usage: { select: { spentMinor: true } } },
    });
    return rows
      .filter((row) => row.budgetMinor !== null && (row.usage?.spentMinor ?? 0n) >= row.budgetMinor)
      .map((row) => row.id);
  }

  async runningBudgets(
    market: MarketContext,
    now: Temporal.Instant,
    ownerSellerId?: Id<'Seller'>,
  ): Promise<readonly RunningBudget[]> {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        status: 'ACTIVE',
        budgetMinor: { not: null },
        ...(ownerSellerId === undefined ? {} : { ownerSellerId }),
        startsAt: { lte: at },
        OR: [{ endsAt: null }, { endsAt: { gt: at } }],
      },
      select: { id: true, type: true, budgetMinor: true, usage: { select: { spentMinor: true } } },
    });
    return rows.flatMap((row) =>
      row.budgetMinor === null
        ? []
        : [
            {
              id: row.id as Id<'Promotion'>,
              type: row.type as CreatableType,
              budgetMinor: row.budgetMinor,
              spentMinor: row.usage?.spentMinor ?? 0n,
            },
          ],
    );
  }

  async listLive(
    market: MarketContext,
    now: Temporal.Instant,
    scope: LiveScope,
  ): Promise<readonly PromotionRecord[]> {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        status: 'ACTIVE',
        startsAt: { lte: at },
        AND: [
          { OR: [{ endsAt: null }, { endsAt: { gt: at } }] },
          // The platform's promotions, and those of a seller that is in the cart.
          { OR: [{ ownerSellerId: null }, { ownerSellerId: { in: [...scope.sellerIds] } }] },
          // Aimed at any product, or at one of the cart's.
          {
            OR: [
              { targets: { none: { kind: 'PRODUCT' } } },
              { targets: { some: { kind: 'PRODUCT', value: { in: [...scope.productIds] } } } },
            ],
          },
        ],
      },
      include: WITH_CHILDREN,
      orderBy: { id: 'asc' },
    });
    return rows.map(toRecord).filter((record) => isOpenAt(record.hours, now));
  }

  async listSaleRuns(
    market: MarketContext,
    scope: {
      readonly sellerId: Id<'Seller'>;
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
    },
    limit: number,
  ): Promise<readonly SaleRun[]> {
    const { sellerId } = scope;
    const [from, to] = [toDate(scope.from), toDate(scope.to)];
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        type: { in: [...UNIT_SALE_TYPES] },
        createdAt: { lt: to },
        AND: [
          { OR: [{ ownerSellerId: sellerId }, { ownerSellerId: null }] },
          { OR: [{ updatedAt: { gt: from } }, { endsAt: null }, { endsAt: { gt: from } }] },
          { OR: [{ type: { not: 'CO_FUNDED_CAMPAIGN' } }, { optIns: { some: { sellerId } } }] },
        ],
      },
      select: {
        status: true,
        testMode: true,
        startsAt: true,
        endsAt: true,
        createdAt: true,
        updatedAt: true,
        targets: {
          where: { kind: { in: ['PRODUCT', 'SELLER'] } },
          select: { kind: true, value: true },
        },
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map(({ targets, ...row }) => {
      const named = (kind: string) => targets.filter((t) => t.kind === kind).map((t) => t.value);
      return {
        status: row.status as PromotionStatus,
        testMode: row.testMode,
        startsAt: fromDate(row.startsAt),
        endsAt: row.endsAt === null ? null : fromDate(row.endsAt),
        createdAt: fromDate(row.createdAt),
        updatedAt: fromDate(row.updatedAt),
        productIds: named('PRODUCT') as Id<'Product'>[],
        sellerIds: named('SELLER') as Id<'Seller'>[],
      };
    });
  }

  async listLiveOfTypes(
    market: MarketContext,
    now: Temporal.Instant,
    types: readonly PromotionRecord['type'][],
  ): Promise<readonly PromotionRecord[]> {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        status: 'ACTIVE',
        type: { in: [...types] },
        startsAt: { lte: at },
        OR: [{ endsAt: null }, { endsAt: { gt: at } }],
      },
      include: WITH_CHILDREN,
      orderBy: { id: 'asc' },
    });
    return rows.map(toRecord).filter((record) => isOpenAt(record.hours, now));
  }

  async listOpenCampaigns(
    market: MarketContext,
    now: Temporal.Instant,
    sellerId: Id<'Seller'>,
    promotionId?: Id<'Promotion'>,
  ): Promise<readonly PromotionRecord[]> {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        ...(promotionId === undefined ? {} : { id: promotionId }),
        status: 'ACTIVE',
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        AND: [
          { OR: [{ endsAt: null }, { endsAt: { gt: at } }] },
          // Aimed at every seller, or at this one.
          {
            OR: [
              { targets: { none: { kind: 'SELLER' } } },
              { targets: { some: { kind: 'SELLER', value: sellerId } } },
            ],
          },
        ],
      },
      include: WITH_CHILDREN,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      // A safety cap: an admin opens a handful of campaigns, never hundreds.
      take: 200,
    });
    return rows.map(toRecord);
  }

  countGroupSegmentUses(
    market: MarketContext,
    groupId: string,
    now: Temporal.Instant,
  ): Promise<number> {
    const at = toDate(now);
    return this.prisma.tx(market).promotionsPromotion.count({
      where: {
        marketId: market.marketId,
        segmentKind: 'MANUAL_GROUP',
        segmentGroupId: groupId,
        status: { in: ['ACTIVE', 'PENDING_APPROVAL', 'PAUSED'] },
        OR: [{ endsAt: null }, { endsAt: { gt: at } }],
      },
    });
  }

  countCounting(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<number> {
    const at = toDate(now);
    return this.prisma.tx(market).promotionsPromotion.count({
      where: {
        marketId: market.marketId,
        ownerSellerId: sellerId,
        status: { in: ['ACTIVE', 'PENDING_APPROVAL'] },
        OR: [{ endsAt: null }, { endsAt: { gt: at } }],
      },
    });
  }

  async listGivenAlone(
    market: MarketContext,
    madeBy: Id<'Account'>,
    since: Temporal.Instant,
  ): Promise<readonly PromotionRecord[]> {
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        createdByAccountId: madeBy,
        ownerSellerId: null,
        systemPurpose: null,
        testMode: false,
        status: { in: ['ACTIVE', 'PAUSED'] },
        approvals: { none: { status: 'APPROVED' } },
        AND: [
          { OR: [{ type: { in: [...CODE_TYPES] } }, { segmentKind: 'MANUAL_GROUP' }] },
          {
            OR: [
              { endsAt: null },
              { endsAt: { gte: toDate(since) } },
              { updatedAt: { gte: toDate(since) } },
            ],
          },
        ],
      },
      include: WITH_CHILDREN,
    });
    return rows.map(toRecord);
  }

  async usageOf(
    market: MarketContext,
    ids: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, UsageRecord>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.tx(market).promotionsUsage.findMany({
      where: { marketId: market.marketId, promotionId: { in: [...ids] } },
    });
    return new Map(
      rows.map((row) => [
        row.promotionId as Id<'Promotion'>,
        {
          usesCount: row.usesCount,
          spentMinor: row.spentMinor,
          sellerShareMinor: row.sellerShareMinor,
          platformShareMinor: row.platformShareMinor,
        },
      ]),
    );
  }
}
