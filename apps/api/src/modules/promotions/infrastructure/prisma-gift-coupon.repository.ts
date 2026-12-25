import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { customerMonthLock, lockCouponLimits, staffMonthLock } from './coupon-limit-locks';
import type {
  GiftCouponRepository,
  GiftDecision,
} from '../application/ports/gift-coupon.repository';
import { COUNTED_APOLOGY_STATUSES } from '../domain/apology';
import type {
  GiftCouponRecord,
  GiftDeclineReason,
  GiftLimit,
  GiftStatus,
} from '../domain/gift-coupon';

type Row = Prisma.PromotionsGiftCouponGetPayload<Record<string, never>>;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

const toRecord = (row: Row): GiftCouponRecord => ({
  id: row.id as Id<'GiftCoupon'>,
  promotionId: row.promotionId as Id<'Promotion'>,
  customerAccountId: row.customerAccountId as Id<'Account'>,
  amountMinor: row.amountMinor,
  capMinor: row.capMinor,
  maxUses: row.maxUses,
  valueMinor: row.valueMinor,
  currency: row.currency,
  note: row.note,
  endsAt: toInstant(row.endsAt),
  issueKey: row.issueKey,
  localMonth: row.localMonth,
  status: row.status as GiftStatus,
  overLimit: row.overLimit as GiftLimit | null,
  requestedBy: row.requestedByAccountId as Id<'Account'>,
  requestedAt: toInstant(row.requestedAt)!,
  decidedBy: row.decidedByAccountId as Id<'Account'> | null,
  decidedAt: toInstant(row.decidedAt),
  declineReason: row.declineReason as GiftDeclineReason | null,
  couponId: row.couponId as Id<'Coupon'> | null,
});

/** What counts towards a limit: given, waiting or approved, but not a coupon cancelled unused. */
const COUNTED = {
  status: { in: [...COUNTED_APOLOGY_STATUSES] },
  NOT: { coupon: { is: { cancelledAt: { not: null }, code: { is: { uses: 0 } } } } },
} satisfies Prisma.PromotionsGiftCouponWhereInput;

/** {@link GiftCouponRepository} on `promotions.promotion_gift_coupons`, scoped by `marketId`. */
export class PrismaGiftCouponRepository implements GiftCouponRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockLimits(
    market: MarketContext,
    scope: {
      readonly requestedBy: Id<'Account'>;
      readonly customerAccountId: Id<'Account'>;
      readonly localMonth: string;
    },
    now: Temporal.Instant,
  ): Promise<void> {
    // The admin before the customer, always: two units can then never wait for each other.
    await lockCouponLimits(this.prisma.tx(market), market, now, [
      staffMonthLock(scope.requestedBy, scope.localMonth),
      customerMonthLock(scope.customerAccountId, scope.localMonth),
    ]);
  }

  async usedByCustomer(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    localMonth: string,
  ): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsGiftCoupon.aggregate({
      where: { marketId: market.marketId, customerAccountId, localMonth, ...COUNTED },
      _sum: { valueMinor: true },
    });
    return sum._sum.valueMinor ?? 0n;
  }

  async usedInMonth(
    market: MarketContext,
    requestedBy: Id<'Account'>,
    localMonth: string,
  ): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsGiftCoupon.aggregate({
      where: {
        marketId: market.marketId,
        requestedByAccountId: requestedBy,
        localMonth,
        ...COUNTED,
      },
      _sum: { valueMinor: true },
    });
    return sum._sum.valueMinor ?? 0n;
  }

  async findByIssueKey(market: MarketContext, issueKey: string): Promise<GiftCouponRecord | null> {
    const row = await this.prisma.tx(market).promotionsGiftCoupon.findFirst({
      where: { marketId: market.marketId, issueKey },
    });
    return row === null ? null : toRecord(row);
  }

  async insert(market: MarketContext, gift: GiftCouponRecord): Promise<'inserted' | 'duplicate'> {
    // ON CONFLICT DO NOTHING: a taken issue key does not abort the unit; the caller rolls it back.
    const created = await this.prisma.tx(market).promotionsGiftCoupon.createMany({
      data: [
        {
          id: gift.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          promotionId: gift.promotionId,
          customerAccountId: gift.customerAccountId,
          amountMinor: gift.amountMinor,
          capMinor: gift.capMinor,
          maxUses: gift.maxUses,
          valueMinor: gift.valueMinor,
          currency: gift.currency,
          note: gift.note,
          endsAt: gift.endsAt === null ? null : toDate(gift.endsAt),
          issueKey: gift.issueKey,
          localMonth: gift.localMonth,
          status: gift.status,
          overLimit: gift.overLimit,
          requestedByAccountId: gift.requestedBy,
          requestedAt: toDate(gift.requestedAt),
          couponId: gift.couponId,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 0 ? 'duplicate' : 'inserted';
  }

  async find(market: MarketContext, id: Id<'GiftCoupon'>): Promise<GiftCouponRecord | null> {
    const row = await this.prisma.tx(market).promotionsGiftCoupon.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toRecord(row);
  }

  async findForUpdate(
    market: MarketContext,
    id: Id<'GiftCoupon'>,
  ): Promise<GiftCouponRecord | null> {
    // The client sends no raw SQL: an update that changes nothing takes the row lock. Only a waiting
    // one is locked, since the others never change again; the read after it sees what the lock holds.
    await this.prisma.tx(market).promotionsGiftCoupon.updateMany({
      where: { marketId: market.marketId, id, status: 'PENDING' },
      data: { status: 'PENDING' },
    });
    return this.find(market, id);
  }

  async decide(market: MarketContext, id: Id<'GiftCoupon'>, decision: GiftDecision): Promise<void> {
    const done = await this.prisma.tx(market).promotionsGiftCoupon.updateMany({
      where: { marketId: market.marketId, id, status: 'PENDING' },
      data: {
        status: decision.status,
        decidedByAccountId: decision.decidedBy,
        decidedAt: toDate(decision.decidedAt),
        declineReason: decision.declineReason,
        couponId: decision.couponId,
      },
    });
    if (done.count !== 1) throw new Error('promotions.gift-coupon: a locked waiting gift changed');
  }

  async listPending(market: MarketContext, limit: number) {
    const tx = this.prisma.tx(market);
    // Through promotion_gift_coupons_pending_idx.
    const where = { marketId: market.marketId, status: 'PENDING' };
    const total = await tx.promotionsGiftCoupon.count({ where });
    const rows = await tx.promotionsGiftCoupon.findMany({
      where,
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return { items: rows.map(toRecord), total };
  }

  async forgetCustomer(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, customerAccountId };
    await tx.promotionsGiftCoupon.updateMany({
      where: { ...scope, status: 'PENDING' },
      data: { status: 'CLOSED', decidedAt: toDate(now), note: null },
    });
    await tx.promotionsGiftCoupon.updateMany({
      where: { ...scope, note: { not: null } },
      data: { note: null },
    });
  }
}
