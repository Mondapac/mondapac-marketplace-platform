import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CreditCursor, CreditRepository } from '../application/ports/credit.repository';
import type {
  ClawbackRecord,
  CreditKind,
  CreditRecord,
  CreditSourceKind,
  CreditStatus,
} from '../domain/credit';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const fromDate = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface Row {
  readonly id: string;
  readonly promotionId: string;
  readonly kind: string;
  readonly recipientAccountId: string;
  readonly orderId: string | null;
  readonly sourceKind: string;
  readonly sourceId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly status: string;
  readonly failureCode: string | null;
  readonly walletJournalId: string | null;
  readonly idempotencyKey: string;
  readonly createdAt: Date;
  readonly settledAt: Date | null;
  readonly grantAfter: Date | null;
  readonly reservedMinor: bigint | null;
  readonly goodsMinor: bigint | null;
}

const toRecord = (row: Row): CreditRecord => ({
  id: row.id as Id<'PromotionCredit'>,
  promotionId: row.promotionId as Id<'Promotion'>,
  kind: row.kind as CreditKind,
  recipientAccountId: row.recipientAccountId as Id<'Account'>,
  orderId: row.orderId as Id<'Order'> | null,
  sourceKind: row.sourceKind as CreditSourceKind,
  sourceId: row.sourceId,
  amountMinor: row.amountMinor,
  currency: row.currency,
  status: row.status as CreditStatus,
  failureCode: row.failureCode,
  walletJournalId: row.walletJournalId,
  idempotencyKey: row.idempotencyKey,
  createdAt: fromDate(row.createdAt),
  settledAt: row.settledAt === null ? null : fromDate(row.settledAt),
  grantAfter: row.grantAfter === null ? null : fromDate(row.grantAfter),
  earnedOn:
    row.reservedMinor === null || row.goodsMinor === null
      ? null
      : { reservedMinor: row.reservedMinor, goodsMinor: row.goodsMinor },
});

/** {@link CreditRepository} on `promotions.credit_issuances`, scoped by `marketId`. */
export class PrismaCreditRepository implements CreditRepository {
  constructor(private readonly prisma: PrismaService) {}

  async insert(market: MarketContext, record: CreditRecord): Promise<'inserted' | 'duplicate'> {
    // ON CONFLICT DO NOTHING: a repeated event does not abort the unit's transaction.
    const created = await this.prisma.tx(market).promotionsCreditIssuance.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          promotionId: record.promotionId,
          kind: record.kind,
          recipientAccountId: record.recipientAccountId,
          orderId: record.orderId,
          sourceKind: record.sourceKind,
          sourceId: record.sourceId,
          amountMinor: record.amountMinor,
          currency: record.currency,
          status: record.status,
          failureCode: record.failureCode,
          walletJournalId: record.walletJournalId,
          idempotencyKey: record.idempotencyKey,
          createdAt: toDate(record.createdAt),
          settledAt: record.settledAt === null ? null : toDate(record.settledAt),
          grantAfter: record.grantAfter === null ? null : toDate(record.grantAfter),
          reservedMinor: record.earnedOn?.reservedMinor ?? null,
          goodsMinor: record.earnedOn?.goodsMinor ?? null,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'inserted' : 'duplicate';
  }

  async findBySource(
    market: MarketContext,
    kind: CreditKind,
    sourceId: string,
  ): Promise<CreditRecord | null> {
    // At most one real row and one RECORDED row per source (partial unique indexes); the real wins.
    const found = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: { marketId: market.marketId, kind, sourceId },
      take: 2,
    });
    const row = found.find((r) => r.status !== 'RECORDED') ?? found[0];
    return row === undefined ? null : toRecord(row);
  }

  async findByWalletJournal(
    market: MarketContext,
    recipient: Id<'Account'>,
    walletJournalId: string,
  ): Promise<CreditRecord | null> {
    // By the index of the recipient's credits; a wallet grant holds one credit.
    const row = await this.prisma.tx(market).promotionsCreditIssuance.findFirst({
      where: { marketId: market.marketId, recipientAccountId: recipient, walletJournalId },
    });
    return row === null ? null : toRecord(row);
  }

  async clawedBackOf(
    market: MarketContext,
    creditIds: readonly Id<'PromotionCredit'>[],
  ): Promise<ReadonlyMap<string, bigint>> {
    if (creditIds.length === 0) return new Map();
    const groups = await this.prisma.tx(market).promotionsCreditClawback.groupBy({
      by: ['creditId'],
      where: { marketId: market.marketId, creditId: { in: [...creditIds] }, status: 'DONE' },
      _sum: { clawedMinor: true },
    });
    return new Map(groups.map((group) => [group.creditId, group._sum.clawedMinor ?? 0n]));
  }

  async settle(
    market: MarketContext,
    id: Id<'PromotionCredit'>,
    result:
      | { readonly status: 'GRANTED'; readonly walletJournalId: string }
      | { readonly status: 'FAILED'; readonly failureCode: string },
    at: Temporal.Instant,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).promotionsCreditIssuance.updateMany({
      where: { marketId: market.marketId, id, status: 'PENDING' },
      data: {
        status: result.status,
        settledAt: toDate(at),
        ...(result.status === 'GRANTED'
          ? { walletJournalId: result.walletJournalId }
          : { failureCode: result.failureCode }),
      },
    });
    return updated.count === 1;
  }

  async listDue(
    market: MarketContext,
    now: Temporal.Instant,
    stalledBefore: Temporal.Instant,
    limit: number,
  ): Promise<readonly CreditRecord[]> {
    // Two reads, each through its partial index of a handful of rows:
    // credit_issuances_pending_cashback_idx and credit_issuances_pending_referral_idx.
    const pending = (where: Prisma.PromotionsCreditIssuanceWhereInput) =>
      this.prisma.tx(market).promotionsCreditIssuance.findMany({
        where: { marketId: market.marketId, status: 'PENDING', ...where },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
      });
    const stalled = { grantAfter: null, createdAt: { lte: toDate(stalledBefore) } };
    const rows = [
      ...(await pending({ sourceKind: 'REFERRAL', ...stalled })),
      ...(await pending({ kind: 'CASHBACK', OR: [{ grantAfter: { lte: toDate(now) } }, stalled] })),
    ];
    return rows.map(toRecord);
  }

  async fixAmount(
    market: MarketContext,
    id: Id<'PromotionCredit'>,
    amountMinor: bigint,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).promotionsCreditIssuance.updateMany({
      where: {
        marketId: market.marketId,
        id,
        status: 'PENDING',
        grantAfter: { not: null },
        amountMinor: { gte: amountMinor },
      },
      data: { amountMinor, grantAfter: null },
    });
    return updated.count === 1;
  }

  async listClawbacks(
    market: MarketContext,
    creditId: Id<'PromotionCredit'>,
  ): Promise<readonly ClawbackRecord[]> {
    const rows = await this.prisma.tx(market).promotionsCreditClawback.findMany({
      where: { marketId: market.marketId, creditId },
      orderBy: { seq: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id as Id<'CreditClawback'>,
      creditId: row.creditId as Id<'PromotionCredit'>,
      refundId: row.refundId as Id<'Refund'> | null,
      takeBackId: row.takeBackId as Id<'WalletCreditSettlement'> | null,
      seq: row.seq,
      amountMinor: row.amountMinor,
      currency: row.currency,
      status: row.status as 'PENDING' | 'DONE',
      clawedMinor: row.clawedMinor,
      walletJournalId: row.walletJournalId,
      createdAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
      settledAt:
        row.settledAt === null
          ? null
          : Temporal.Instant.fromEpochMilliseconds(row.settledAt.getTime()),
    }));
  }

  async insertClawback(
    market: MarketContext,
    record: ClawbackRecord,
  ): Promise<'inserted' | 'duplicate'> {
    // ON CONFLICT DO NOTHING: a clash on (credit, refund), the take-back or (credit, seq) does not abort the unit.
    const created = await this.prisma.tx(market).promotionsCreditClawback.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          creditId: record.creditId,
          refundId: record.refundId,
          takeBackId: record.takeBackId,
          seq: record.seq,
          amountMinor: record.amountMinor,
          currency: record.currency,
          status: 'PENDING',
          createdAt: toDate(record.createdAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'inserted' : 'duplicate';
  }

  async settleClawback(
    market: MarketContext,
    id: Id<'CreditClawback'>,
    result: { readonly clawedMinor: bigint; readonly walletJournalId: string | null },
    at: Temporal.Instant,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).promotionsCreditClawback.updateMany({
      where: { marketId: market.marketId, id, status: 'PENDING' },
      data: {
        status: 'DONE',
        clawedMinor: result.clawedMinor,
        walletJournalId: result.walletJournalId,
        settledAt: toDate(at),
      },
    });
    return updated.count === 1;
  }

  async postpone(
    market: MarketContext,
    id: Id<'PromotionCredit'>,
    until: Temporal.Instant,
  ): Promise<boolean> {
    const at = new Date(until.epochMilliseconds);
    const updated = await this.prisma.tx(market).promotionsCreditIssuance.updateMany({
      where: {
        marketId: market.marketId,
        id,
        status: 'PENDING',
        grantAfter: { not: null, lt: at },
      },
      data: { grantAfter: at },
    });
    return updated.count === 1;
  }

  async reservedTotal(market: MarketContext, promotionId: Id<'Promotion'>): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsCreditIssuance.aggregate({
      where: { marketId: market.marketId, promotionId, status: { in: ['PENDING', 'GRANTED'] } },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }

  countLive(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    recipient?: Id<'Account'>,
  ): Promise<number> {
    return this.prisma.tx(market).promotionsCreditIssuance.count({
      where: {
        marketId: market.marketId,
        promotionId,
        status: { in: ['PENDING', 'GRANTED'] },
        ...(recipient === undefined ? {} : { recipientAccountId: recipient }),
      },
    });
  }

  async referrerCreditTotal(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    referrerAccountId: Id<'Account'>,
  ): Promise<bigint> {
    const tx = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      promotionId,
      recipientAccountId: referrerAccountId,
      kind: 'REFERRER_REWARD',
      status: 'GRANTED',
    };
    const given = await tx.promotionsCreditIssuance.aggregate({
      where,
      _sum: { amountMinor: true },
    });
    const takenBack = await tx.promotionsCreditClawback.aggregate({
      where: { marketId: market.marketId, status: 'DONE', credit: { is: where } },
      _sum: { clawedMinor: true },
    });
    return (given._sum.amountMinor ?? 0n) - (takenBack._sum.clawedMinor ?? 0n);
  }

  async creditedForOrder(
    market: MarketContext,
    orderId: Id<'Order'>,
    kind: CreditKind,
  ): Promise<bigint> {
    const sum = await this.prisma.tx(market).promotionsCreditIssuance.aggregate({
      where: {
        marketId: market.marketId,
        orderId,
        kind,
        status: { in: ['PENDING', 'GRANTED'] },
      },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }

  async listForPromotion(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    limit: number,
    after?: CreditCursor,
  ): Promise<readonly CreditRecord[]> {
    const rows = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: {
        marketId: market.marketId,
        promotionId,
        ...(after === undefined
          ? {}
          : {
              OR: [
                { createdAt: { lt: toDate(after.createdAt) } },
                { createdAt: toDate(after.createdAt), id: { lt: after.id } },
              ],
            }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async listWaitingCashback(
    market: MarketContext,
    recipient: Id<'Account'>,
    limit: number,
    orderId?: Id<'Order'>,
  ): Promise<readonly CreditRecord[]> {
    // credit_issuances_recipient_newest_idx: a customer's credits are few.
    const rows = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: {
        marketId: market.marketId,
        recipientAccountId: recipient,
        kind: 'CASHBACK',
        status: 'PENDING',
        ...(orderId === undefined ? {} : { orderId }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async listForRecipient(
    market: MarketContext,
    recipient: Id<'Account'>,
    limit: number,
    after?: CreditCursor,
  ): Promise<readonly CreditRecord[]> {
    const rows = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: {
        marketId: market.marketId,
        recipientAccountId: recipient,
        ...(after === undefined
          ? {}
          : {
              OR: [
                { createdAt: { lt: toDate(after.createdAt) } },
                { createdAt: toDate(after.createdAt), id: { lt: after.id } },
              ],
            }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }
}
