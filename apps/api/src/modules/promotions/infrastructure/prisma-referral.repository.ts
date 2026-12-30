import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ReferralCodeRecord,
  ReferralDecision,
  ReferralRepository,
} from '../application/ports/credit.repository';
import type {
  ReferralFinding,
  ReferralHoldReason,
  ReferralRecord,
  ReferralRejectReason,
  ReferralReopenReason,
  ReferralStatus,
} from '../domain/credit';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

export interface ReferralRow {
  readonly id: string;
  readonly promotionId: string;
  readonly termsId: string | null;
  readonly referrerAccountId: string;
  readonly refereeAccountId: string;
  readonly status: string;
  readonly rejectReason: string | null;
  readonly holdReasons: readonly string[];
  readonly heldAt: Date | null;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly decidedAt: Date | null;
  readonly decidedByAccountId: string | null;
  readonly costMinor: bigint | null;
  readonly releaseRequestedAt: Date | null;
  readonly releaseRequestedByAccountId: string | null;
  readonly checkedAt: Date | null;
  readonly checkReasons: readonly string[];
  readonly dueAt: Date | null;
  readonly reopenedAt: Date | null;
  readonly reopenedByAccountId: string | null;
  readonly reopenedFrom: string | null;
  readonly reopenReason: string | null;
  readonly reopenTicketRef: string | null;
  readonly qualifyingOrderId: string | null;
  readonly qualifyingSellerOrderId: string | null;
}

export const referralOf = (row: ReferralRow): ReferralRecord => ({
  id: row.id as Id<'Referral'>,
  promotionId: row.promotionId as Id<'Promotion'>,
  termsId: row.termsId as Id<'ReferralTerms'> | null,
  referrerAccountId: row.referrerAccountId as Id<'Account'>,
  refereeAccountId: row.refereeAccountId as Id<'Account'>,
  status: row.status as ReferralStatus,
  rejectReason: row.rejectReason as ReferralRejectReason | null,
  holdReasons: row.heldAt === null ? null : (row.holdReasons as ReferralHoldReason[]),
  heldAt: row.heldAt === null ? null : fromDate(row.heldAt),
  createdAt: fromDate(row.createdAt),
  expiresAt: fromDate(row.expiresAt),
  decidedAt: row.decidedAt === null ? null : fromDate(row.decidedAt),
  decidedBy: row.decidedByAccountId as Id<'Account'> | null,
  costMinor: row.costMinor,
  releaseRequest:
    row.releaseRequestedAt === null || row.releaseRequestedByAccountId === null
      ? null
      : {
          at: fromDate(row.releaseRequestedAt),
          by: row.releaseRequestedByAccountId as Id<'Account'>,
        },
  lastCheck:
    row.checkedAt === null
      ? null
      : { at: fromDate(row.checkedAt), findings: row.checkReasons as ReferralFinding[] },
  dueAt: row.dueAt === null ? null : fromDate(row.dueAt),
  // All five or none (CHECK referrals_reopen_check).
  reopened:
    row.reopenedAt === null
      ? null
      : {
          at: fromDate(row.reopenedAt),
          by: row.reopenedByAccountId as Id<'Account'>,
          from: row.reopenedFrom as ReferralRejectReason,
          reason: row.reopenReason as ReferralReopenReason,
          ticketRef: row.reopenTicketRef!,
        },
  qualifyingOrderId: row.qualifyingOrderId as Id<'Order'> | null,
  qualifyingSellerOrderId: row.qualifyingSellerOrderId as Id<'SellerOrder'> | null,
});

const NO_ORDER = { qualifyingOrderId: null, qualifyingSellerOrderId: null };

/** {@link ReferralRepository} on `promotions.referral_codes` and `promotions.referrals`. */
export class PrismaReferralRepository implements ReferralRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findCode(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<ReferralCodeRecord | null> {
    const row = await this.prisma.tx(market).promotionsReferralCode.findFirst({
      where: { marketId: market.marketId, accountId },
    });
    return row === null
      ? null
      : { accountId, codeHash: row.codeHash, createdAt: fromDate(row.createdAt) };
  }

  async findCodeByHash(
    market: MarketContext,
    codeHash: string,
  ): Promise<ReferralCodeRecord | null> {
    const row = await this.prisma.tx(market).promotionsReferralCode.findFirst({
      where: { marketId: market.marketId, codeHash },
    });
    return row === null
      ? null
      : {
          accountId: row.accountId as Id<'Account'>,
          codeHash,
          createdAt: fromDate(row.createdAt),
        };
  }

  async insertCode(
    market: MarketContext,
    record: ReferralCodeRecord,
  ): Promise<'inserted' | 'duplicate'> {
    const created = await this.prisma.tx(market).promotionsReferralCode.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: record.accountId,
          codeHash: record.codeHash,
          createdAt: toDate(record.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'inserted' : 'duplicate';
  }

  async findQualifiedBySellerOrder(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<ReferralRecord | null> {
    const row = await this.prisma.tx(market).promotionsReferral.findFirst({
      where: {
        marketId: market.marketId,
        qualifyingSellerOrderId: sellerOrderId,
        status: 'QUALIFIED',
      },
    });
    return row === null ? null : referralOf(row);
  }

  async findByReferee(
    market: MarketContext,
    refereeAccountId: Id<'Account'>,
  ): Promise<ReferralRecord | null> {
    const row = await this.prisma.tx(market).promotionsReferral.findFirst({
      where: { marketId: market.marketId, refereeAccountId },
    });
    return row === null ? null : referralOf(row);
  }

  async listAfter(
    market: MarketContext,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly ReferralRecord[]> {
    // The unique key (market_id, referee_account_id) in order.
    const rows = await this.prisma.tx(market).promotionsReferral.findMany({
      where: {
        marketId: market.marketId,
        ...(after === null ? {} : { refereeAccountId: { gt: after } }),
      },
      orderBy: { refereeAccountId: 'asc' },
      take: limit,
    });
    return rows.map(referralOf);
  }

  async insert(market: MarketContext, record: ReferralRecord): Promise<'inserted' | 'duplicate'> {
    const created = await this.prisma.tx(market).promotionsReferral.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          promotionId: record.promotionId,
          termsId: record.termsId,
          referrerAccountId: record.referrerAccountId,
          refereeAccountId: record.refereeAccountId,
          status: record.status,
          rejectReason: record.rejectReason,
          createdAt: toDate(record.createdAt),
          expiresAt: toDate(record.expiresAt),
          decidedAt: record.decidedAt === null ? null : toDate(record.decidedAt),
          qualifyingOrderId: record.qualifyingOrderId,
          qualifyingSellerOrderId: record.qualifyingSellerOrderId,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'inserted' : 'duplicate';
  }

  async decide(
    market: MarketContext,
    id: Id<'Referral'>,
    decision: ReferralDecision,
    at: Temporal.Instant,
    from: 'PENDING' | 'WAITING',
  ): Promise<boolean> {
    return this.changeOpen(market, id, from, {
      status: decision.status,
      dueAt: null,
      ...(decision.status === 'HELD'
        ? { heldAt: toDate(at), holdReasons: [...decision.reasons] }
        : { decidedAt: toDate(at) }),
      ...(decision.status === 'EXPIRED'
        ? NO_ORDER
        : {
            qualifyingOrderId: decision.orderId,
            qualifyingSellerOrderId: decision.sellerOrderId,
          }),
      ...(decision.status === 'QUALIFIED' ? { costMinor: decision.costMinor } : {}),
      ...(decision.status === 'REJECTED' ? { rejectReason: decision.reason } : {}),
    });
  }

  startWaiting(
    ...[market, id, order, dueAt]: Parameters<ReferralRepository['startWaiting']>
  ): Promise<boolean> {
    return this.changeOpen(market, id, 'PENDING', {
      status: 'WAITING',
      dueAt: toDate(dueAt),
      qualifyingOrderId: order.orderId,
      qualifyingSellerOrderId: order.sellerOrderId,
    });
  }

  async listDue(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly ReferralRecord[]> {
    // Through referrals_due_idx.
    const rows = await this.prisma.tx(market).promotionsReferral.findMany({
      where: { marketId: market.marketId, status: 'WAITING', dueAt: { lte: toDate(now) } },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(referralOf);
  }

  postpone(market: MarketContext, id: Id<'Referral'>, until: Temporal.Instant): Promise<boolean> {
    return this.changeOpen(market, id, 'WAITING', { dueAt: toDate(until) });
  }

  reopen(market: MarketContext, id: Id<'Referral'>): Promise<boolean> {
    return this.changeOpen(market, id, 'WAITING', { status: 'PENDING', dueAt: null, ...NO_ORDER });
  }

  private async changeOpen(
    market: MarketContext,
    id: Id<'Referral'>,
    from: 'PENDING' | 'WAITING',
    data: Prisma.PromotionsReferralUncheckedUpdateManyInput,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).promotionsReferral.updateMany({
      where: { marketId: market.marketId, id, status: from },
      data,
    });
    return updated.count === 1;
  }

  async find(market: MarketContext, id: Id<'Referral'>): Promise<ReferralRecord | null> {
    const row = await this.prisma.tx(market).promotionsReferral.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : referralOf(row);
  }

  requestRelease(
    market: MarketContext,
    id: Id<'Referral'>,
    by: Id<'Account'>,
    seenCheckAt: Temporal.Instant | null,
    at: Temporal.Instant,
  ): Promise<boolean> {
    return this.changeHeld(
      market,
      id,
      { releaseRequestedAt: toDate(at), releaseRequestedByAccountId: by },
      { checkedAt: seenCheckAt === null ? null : toDate(seenCheckAt) },
    );
  }

  recordCheck(
    market: MarketContext,
    id: Id<'Referral'>,
    findings: readonly ReferralFinding[],
    requestedAt: Temporal.Instant | null,
    at: Temporal.Instant,
  ): Promise<boolean> {
    return this.changeHeld(
      market,
      id,
      {
        checkedAt: toDate(at),
        checkReasons: [...findings],
        releaseRequestedAt: null,
        releaseRequestedByAccountId: null,
      },
      { releaseRequestedAt: requestedAt === null ? null : toDate(requestedAt) },
    );
  }

  decideHeld(
    ...[market, id, decision, by, at]: Parameters<ReferralRepository['decideHeld']>
  ): Promise<boolean> {
    return this.changeHeld(market, id, {
      status: decision.status,
      decidedAt: toDate(at),
      decidedByAccountId: by,
      ...(decision.status === 'QUALIFIED'
        ? { costMinor: decision.costMinor }
        : { rejectReason: decision.reason }),
    });
  }

  async reopenRefused(
    ...[market, refused, reopening, lastCheck]: Parameters<ReferralRepository['reopenRefused']>
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).promotionsReferral.updateMany({
      where: {
        marketId: market.marketId,
        id: refused.id,
        status: 'REJECTED',
        reopenedAt: null,
        qualifyingSellerOrderId: { not: null },
      },
      data: {
        status: 'HELD',
        rejectReason: null,
        decidedAt: null,
        decidedByAccountId: null,
        heldAt: toDate(reopening.at),
        holdReasons: [...(refused.holdReasons ?? []), 'REOPENED'],
        // A wish to release it that was open when it was refused is over.
        releaseRequestedAt: null,
        releaseRequestedByAccountId: null,
        checkedAt: lastCheck === null ? null : toDate(lastCheck.at),
        checkReasons: [...(lastCheck?.findings ?? [])],
        reopenedAt: toDate(reopening.at),
        reopenedByAccountId: reopening.by,
        reopenedFrom: reopening.from,
        reopenReason: reopening.reason,
        reopenTicketRef: reopening.ticketRef,
      },
    });
    return updated.count === 1;
  }

  private async changeHeld(
    market: MarketContext,
    id: Id<'Referral'>,
    data: Prisma.PromotionsReferralUncheckedUpdateManyInput,
    seen: Pick<Prisma.PromotionsReferralWhereInput, 'releaseRequestedAt' | 'checkedAt'> = {},
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).promotionsReferral.updateMany({
      where: { marketId: market.marketId, id, status: 'HELD', ...seen },
      data,
    });
    return updated.count === 1;
  }

  async costSince(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    from: Temporal.Instant,
  ): Promise<bigint> {
    // Through referrals_month_cost_idx.
    const sum = await this.prisma.tx(market).promotionsReferral.aggregate({
      where: {
        marketId: market.marketId,
        promotionId,
        status: 'QUALIFIED',
        decidedAt: { gte: toDate(from) },
      },
      _sum: { costMinor: true },
    });
    return sum._sum.costMinor ?? 0n;
  }

  countByReferrer(
    market: MarketContext,
    referrerAccountId: Id<'Account'>,
    promotionId: Id<'Promotion'>,
    status: ReferralStatus,
    notExpiredAt?: Temporal.Instant,
  ): Promise<number> {
    return this.prisma.tx(market).promotionsReferral.count({
      where: {
        marketId: market.marketId,
        referrerAccountId,
        promotionId,
        status,
        ...(notExpiredAt === undefined ? {} : { expiresAt: { gt: toDate(notExpiredAt) } }),
      },
    });
  }

  countByPromotion(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    status: ReferralStatus,
  ): Promise<number> {
    return this.prisma.tx(market).promotionsReferral.count({
      where: { marketId: market.marketId, promotionId, status },
    });
  }

  async listOrderedByReferrer(
    market: MarketContext,
    referrerAccountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly ReferralRecord[]> {
    const rows = await this.prisma.tx(market).promotionsReferral.findMany({
      where: { marketId: market.marketId, referrerAccountId, qualifyingOrderId: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(referralOf);
  }

  async listByReferrer(
    market: MarketContext,
    referrerAccountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly ReferralRecord[]> {
    const rows = await this.prisma.tx(market).promotionsReferral.findMany({
      where: { marketId: market.marketId, referrerAccountId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(referralOf);
  }
}
