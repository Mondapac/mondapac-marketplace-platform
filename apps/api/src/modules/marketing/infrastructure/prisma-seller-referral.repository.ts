import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReferralUpdate,
  SellerReferralRepository,
  ShopReferralCriteria,
  ShopReferralSort,
  ShopReferralWindow,
} from '../application/ports/seller-referral.repository';
import {
  REFERRAL_STATUSES,
  type IdentityHoldReason,
  type PublishedReferralTerms,
  type ReferralHoldReason,
  type ReferralRejectReason,
  type ReferralReward,
  type ReferralRewardState,
  type ReferralStatus,
  type RateStart,
  type SellerReferral,
  type SellerReferralLink,
} from '../domain/seller-referral';
import { fromDate, toDate } from './instants';

type TermsRow = Prisma.MarketingSellerReferralTermsGetPayload<object>;
type LinkRow = Prisma.MarketingSellerReferralLinkGetPayload<object>;
type ReferralRow = Prisma.MarketingSellerReferralGetPayload<object>;

const rewardOf = (
  rateBps: number | null,
  rateMonths: number | null,
  capMinor: bigint | null,
  amountMinor: bigint | null,
  amountMonths: number | null,
): ReferralReward => ({
  rate: rateBps === null || rateMonths === null ? null : { rateBps, months: rateMonths, capMinor },
  amount:
    amountMinor === null || amountMonths === null ? null : { amountMinor, months: amountMonths },
});

const toTerms = (row: TermsRow): PublishedReferralTerms => ({
  id: row.id as Id<'SellerReferralTerms'>,
  version: row.version,
  open: row.open,
  currency: row.currency,
  goalMinor: row.goalMinor,
  goalDays: row.goalDays,
  yearlyLimit: row.yearlyLimit,
  referrer: rewardOf(
    row.referrerRateBps,
    row.referrerRateMonths,
    row.referrerRateCapMinor,
    row.referrerAmountMinor,
    row.referrerAmountMonths,
  ),
  shop: rewardOf(
    row.shopRateBps,
    row.shopRateMonths,
    row.shopRateCapMinor,
    row.shopAmountMinor,
    row.shopAmountMonths,
  ),
  shopRateStart: row.shopRateStart as RateStart,
  publishedAt: fromDate(row.publishedAt),
  publishedByAccountId: row.publishedByAccountId as Id<'Account'>,
});

const toLink = (row: LinkRow): SellerReferralLink => ({
  id: row.id as Id<'SellerReferralLink'>,
  sellerId: row.sellerId as Id<'Seller'>,
  code: row.code,
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: fromDate(row.createdAt),
});

const at = (date: Date | null): Temporal.Instant | null => (date === null ? null : fromDate(date));
const date = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);

const toReferral = (row: ReferralRow): SellerReferral => ({
  id: row.id as Id<'SellerReferral'>,
  sellerId: row.sellerId as Id<'Seller'>,
  referringSellerId: row.referringSellerId as Id<'Seller'>,
  linkId: row.linkId as Id<'SellerReferralLink'>,
  termsVersion: row.termsVersion,
  status: row.status as ReferralStatus,
  joinedAt: fromDate(row.joinedAt),
  approvedAt: at(row.approvedAt),
  goalEndsAt: at(row.goalEndsAt),
  countedMinor: row.countedMinor,
  countedAt: at(row.countedAt),
  goalReachedAt: at(row.goalReachedAt),
  holdReasons: row.holdReasons as ReferralHoldReason[],
  identityHolds: row.identityHolds as IdentityHoldReason[],
  rejectReason: row.rejectReason as ReferralRejectReason | null,
  referrerReward:
    row.referrerRewardYear === null || row.referrerRewardSlot === null
      ? null
      : { year: row.referrerRewardYear, slot: row.referrerRewardSlot },
  rewardState: row.rewardState as ReferralRewardState,
  givingSince: at(row.givingSince),
  earlyRateAt: at(row.earlyRateAt),
  decidedAt: at(row.decidedAt),
  decidedByAccountId: row.decidedByAccountId as Id<'Account'> | null,
  version: row.version,
});

/** The columns a referral's state moves. */
const stateOf = (referral: SellerReferral) => ({
  status: referral.status,
  approvedAt: date(referral.approvedAt),
  goalEndsAt: date(referral.goalEndsAt),
  countedMinor: referral.countedMinor,
  countedAt: date(referral.countedAt),
  goalReachedAt: date(referral.goalReachedAt),
  holdReasons: [...referral.holdReasons],
  identityHolds: [...referral.identityHolds],
  rejectReason: referral.rejectReason,
  referrerRewardYear: referral.referrerReward?.year ?? null,
  referrerRewardSlot: referral.referrerReward?.slot ?? null,
  rewardState: referral.rewardState,
  givingSince: date(referral.givingSince),
  earlyRateAt: date(referral.earlyRateAt),
  decidedAt: date(referral.decidedAt),
  decidedByAccountId: referral.decidedByAccountId,
  version: referral.version,
});

/** Both sides of a referral, each a lookup under its own index. */
const eitherShop = (shops: readonly string[]): Prisma.MarketingSellerReferralWhereInput[] => [
  { sellerId: { in: [...shops] } },
  { referringSellerId: { in: [...shops] } },
];

const criteriaWhere = (
  market: MarketContext,
  criteria: ShopReferralCriteria,
): Prisma.MarketingSellerReferralWhereInput => {
  const { holdReasons, rejectReasons, shop, search, onlyIds } = criteria;
  const all: Prisma.MarketingSellerReferralWhereInput[] = [];
  if (shop !== null) all.push({ OR: eitherShop([shop]) });
  if (search !== null) {
    all.push({ OR: [...(search.id ? [{ id: search.id }] : []), ...eitherShop(search.shops)] });
  }
  return {
    marketId: market.marketId,
    AND: all,
    ...(holdReasons.length === 0 ? {} : { holdReasons: { hasSome: [...holdReasons] } }),
    ...(rejectReasons.length === 0 ? {} : { rejectReason: { in: [...rejectReasons] } }),
    ...(onlyIds === null ? {} : { id: { in: [...onlyIds] } }),
  };
};

const orderOf = ({
  sort,
  descending,
}: ShopReferralWindow): Prisma.MarketingSellerReferralOrderByWithRelationInput[] => {
  const direction = descending ? 'desc' : 'asc';
  const orNone = { sort: direction, nulls: 'last' } as const;
  const by: Readonly<
    Record<ShopReferralSort, Prisma.MarketingSellerReferralOrderByWithRelationInput>
  > = {
    joined: { joinedAt: direction },
    ends: { goalEndsAt: orNone },
    reached: { goalReachedAt: orNone },
  };
  return [by[sort], { id: direction }];
};

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** {@link SellerReferralRepository} on marketing's `seller_referral*` tables. */
export class PrismaSellerReferralRepository implements SellerReferralRepository {
  constructor(private readonly prisma: PrismaService) {}

  async currentTerms(market: MarketContext) {
    return (await this.termsHistory(market, 1))[0] ?? null;
  }

  async termsAt(market: MarketContext, version: number) {
    const row = await this.prisma.tx(market).marketingSellerReferralTerms.findFirst({
      where: { marketId: market.marketId, version },
    });
    return row === null ? null : toTerms(row);
  }

  async termsIn(market: MarketContext, versions: readonly number[]) {
    if (versions.length === 0) return [];
    const rows = await this.prisma.tx(market).marketingSellerReferralTerms.findMany({
      where: { marketId: market.marketId, version: { in: [...versions] } },
    });
    return rows.map(toTerms);
  }

  async termsHistory(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).marketingSellerReferralTerms.findMany({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
      take: limit,
    });
    return rows.map(toTerms);
  }

  async insertTerms(market: MarketContext, terms: PublishedReferralTerms) {
    const { referrer, shop } = terms;
    const { count } = await this.prisma.tx(market).marketingSellerReferralTerms.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: terms.version,
          id: terms.id,
          open: terms.open,
          currency: terms.currency,
          goalMinor: terms.goalMinor,
          goalDays: terms.goalDays,
          yearlyLimit: terms.yearlyLimit,
          referrerRateBps: referrer.rate?.rateBps ?? null,
          referrerRateMonths: referrer.rate?.months ?? null,
          referrerRateCapMinor: referrer.rate?.capMinor ?? null,
          referrerAmountMinor: referrer.amount?.amountMinor ?? null,
          referrerAmountMonths: referrer.amount?.months ?? null,
          shopRateBps: shop.rate?.rateBps ?? null,
          shopRateMonths: shop.rate?.months ?? null,
          shopRateCapMinor: shop.rate?.capMinor ?? null,
          shopAmountMinor: shop.amount?.amountMinor ?? null,
          shopAmountMonths: shop.amount?.months ?? null,
          shopRateStart: terms.shopRateStart,
          publishedAt: toDate(terms.publishedAt),
          publishedByAccountId: terms.publishedByAccountId,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async liveLinkOf(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = await this.prisma.tx(market).marketingSellerReferralLink.findFirst({
      where: { marketId: market.marketId, sellerId, revokedAt: null },
    });
    return row === null ? null : toLink(row);
  }

  async liveLinkBy(market: MarketContext, code: string) {
    const row = await this.prisma.tx(market).marketingSellerReferralLink.findFirst({
      where: { marketId: market.marketId, code, revokedAt: null },
    });
    return row === null ? null : toLink(row);
  }

  async lockLiveLink(market: MarketContext, linkId: Id<'SellerReferralLink'>) {
    // An UPDATE that changes nothing still takes the row lock until the unit ends (no raw SQL).
    const { count } = await this.prisma.tx(market).marketingSellerReferralLink.updateMany({
      where: { marketId: market.marketId, id: linkId, revokedAt: null },
      data: { revokedAt: null },
    });
    return count === 1;
  }

  async replaceLink(market: MarketContext, link: SellerReferralLink) {
    const links = this.prisma.tx(market).marketingSellerReferralLink;
    await links.updateMany({
      where: { marketId: market.marketId, sellerId: link.sellerId, revokedAt: null },
      data: { revokedAt: toDate(link.createdAt) },
    });
    const { count } = await links.createMany({
      data: [
        {
          id: link.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: link.sellerId,
          code: link.code,
          createdByAccountId: link.createdByAccountId,
          createdAt: toDate(link.createdAt),
          revokedAt: null,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async insert(market: MarketContext, referral: SellerReferral) {
    const { count } = await this.prisma.tx(market).marketingSellerReferral.createMany({
      data: [
        {
          id: referral.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: referral.sellerId,
          referringSellerId: referral.referringSellerId,
          linkId: referral.linkId,
          termsVersion: referral.termsVersion,
          joinedAt: toDate(referral.joinedAt),
          ...stateOf(referral),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async find(market: MarketContext, id: Id<'SellerReferral'>) {
    const row = await this.prisma.tx(market).marketingSellerReferral.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toReferral(row);
  }

  async findOf(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = await this.prisma.tx(market).marketingSellerReferral.findFirst({
      where: { marketId: market.marketId, sellerId },
    });
    return row === null ? null : toReferral(row);
  }

  async listBy(market: MarketContext, referringSellerId: Id<'Seller'>, limit: number) {
    const referrals = this.prisma.tx(market).marketingSellerReferral;
    const where = { marketId: market.marketId, referringSellerId };
    const rows = await referrals.findMany({
      where,
      orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    const total = rows.length < limit ? rows.length : await referrals.count({ where });
    return { items: rows.map(toReferral), total };
  }

  async search(market: MarketContext, criteria: ShopReferralCriteria, window: ShopReferralWindow) {
    const referrals = this.prisma.tx(market).marketingSellerReferral;
    const where = {
      ...criteriaWhere(market, criteria),
      ...(criteria.status === null ? {} : { status: criteria.status }),
    };
    const total = await referrals.count({ where });
    const rows = await referrals.findMany({
      where,
      orderBy: orderOf(window),
      skip: window.offset,
      take: window.limit,
    });
    return { items: rows.map(toReferral), total };
  }

  async countByStatus(market: MarketContext, criteria: ShopReferralCriteria) {
    const groups = await this.prisma.tx(market).marketingSellerReferral.groupBy({
      by: ['status'],
      where: criteriaWhere(market, criteria),
      _count: { _all: true },
    });
    return Object.fromEntries(
      REFERRAL_STATUSES.map((status) => [
        status,
        groups.find((group) => group.status === status)?._count._all ?? 0,
      ]),
    ) as Record<ReferralStatus, number>;
  }

  async held(market: MarketContext, staleBefore: Temporal.Instant) {
    const table = this.prisma.tx(market).marketingSellerReferral;
    const where = { marketId: market.marketId, status: 'HELD' };
    const [all, overdue] = await Promise.all([
      table.aggregate({ where, _count: { _all: true }, _min: { goalReachedAt: true } }),
      table.count({ where: { ...where, goalReachedAt: { lt: toDate(staleBefore) } } }),
    ]);
    return {
      count: all._count._all,
      overdue: Math.min(overdue, all._count._all),
      oldestAt: all._min.goalReachedAt === null ? null : fromDate(all._min.goalReachedAt),
    };
  }

  async countIn(
    market: MarketContext,
    { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    const table = this.prisma.tx(market).marketingSellerReferral;
    const { marketId } = market;
    const within = { gte: toDate(from), lt: toDate(to) };
    const joined = await table.count({ where: { marketId, joinedAt: within } });
    const reached = await table.count({
      where: { marketId, goalReachedAt: within, status: { not: 'REJECTED' } },
    });
    return { joined, reached };
  }

  countHeld(market: MarketContext): Promise<number> {
    return this.prisma
      .tx(market)
      .marketingSellerReferral.count({ where: { marketId: market.marketId, status: 'HELD' } });
  }

  async open(market: MarketContext, after: Id<'SellerReferral'> | null, limit: number) {
    const rows = await this.prisma.tx(market).marketingSellerReferral.findMany({
      where: {
        marketId: market.marketId,
        OR: [
          { status: { in: ['JOINED', 'RUNNING', 'HELD'] } },
          { status: 'REACHED', rewardState: 'NONE' },
          // NONE: closed by the version before the rewards.
          { status: 'REJECTED', rewardState: { in: ['NONE', 'CANCELLING'] } },
        ],
        ...(after === null ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map(toReferral);
  }

  async update(market: MarketContext, next: SellerReferral): Promise<ReferralUpdate> {
    try {
      const { count } = await this.prisma.tx(market).marketingSellerReferral.updateMany({
        where: { marketId: market.marketId, id: next.id, version: next.version - 1 },
        data: stateOf(next),
      });
      return count === 1 ? 'updated' : 'changed';
    } catch (error) {
      if (isUniqueViolation(error)) return 'slot-taken';
      throw error;
    }
  }

  async recordCount(
    market: MarketContext,
    referral: SellerReferral,
    countedMinor: bigint,
    countedAt: Temporal.Instant,
  ) {
    await this.prisma.tx(market).marketingSellerReferral.updateMany({
      where: { marketId: market.marketId, id: referral.id, version: referral.version },
      data: { countedMinor, countedAt: toDate(countedAt) },
    });
  }

  async takenSlots(market: MarketContext, referringSellerId: Id<'Seller'>, year: number) {
    const rows = await this.prisma.tx(market).marketingSellerReferral.findMany({
      where: { marketId: market.marketId, referringSellerId, referrerRewardYear: year },
      select: { referrerRewardSlot: true },
    });
    return rows.flatMap((row) => row.referrerRewardSlot ?? []);
  }
}
