import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CreditSettlementRepository,
  SettlementDecision,
  SettlementRequestRecord,
  TakeBackSource,
} from '../application/ports/credit-settlement.repository';
import type { ApprovalReason } from '../domain/admin-credit';
import {
  COUNTED_SETTLEMENT_STATUSES,
  paymentReferenceKey,
  type RefundOutcome,
  type SettlementKind,
  type SettlementRejectReason,
  type SettlementStatus,
  type TakeBackReason,
} from '../domain/credit-settlement';
import { takenBackOf, takenBackOfGrants } from './taken-back';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
/** A `date` column: the calendar day at UTC midnight, as Prisma reads and writes it. */
const dayDate = (localDay: string): Date => new Date(`${localDay}T00:00:00.000Z`);

export interface SettlementRow {
  readonly id: string;
  readonly walletAccountId: string;
  readonly customerAccountId: string;
  readonly currency: string;
  readonly promoMinor: bigint;
  readonly refundMinor: bigint;
  readonly refundOutcome: string | null;
  readonly paymentReference: string | null;
  readonly ticketRef: string | null;
  readonly kind: string;
  readonly creditRequestId: string | null;
  readonly grantJournalId: string | null;
  readonly takeBackReason: string | null;
  readonly status: string;
  readonly approvalReason: string | null;
  readonly requestedByAccountId: string;
  readonly requestedAt: Date;
  readonly localDay: Date;
  readonly expiresAt: Date | null;
  readonly decidedByAccountId: string | null;
  readonly decidedAt: Date | null;
  readonly decisionReasonCode: string | null;
  readonly idempotencyKey: string;
  readonly fingerprint: string;
}

export const toSettlementRecord = (row: SettlementRow): SettlementRequestRecord => ({
  id: row.id as Id<'WalletCreditSettlement'>,
  walletAccountId: row.walletAccountId as Id<'WalletAccount'>,
  customerAccountId: row.customerAccountId as Id<'Account'>,
  currency: row.currency,
  promoMinor: row.promoMinor,
  refundMinor: row.refundMinor,
  refundOutcome: row.refundOutcome as RefundOutcome | null,
  paymentReference: row.paymentReference,
  ticketRef: row.ticketRef,
  kind: row.kind as SettlementKind,
  creditRequestId: row.creditRequestId as Id<'WalletCreditRequest'> | null,
  grantJournalId: row.grantJournalId as Id<'WalletJournal'> | null,
  takeBackReason: row.takeBackReason as TakeBackReason | null,
  status: row.status as SettlementStatus,
  approvalReason: row.approvalReason as ApprovalReason | null,
  requestedBy: row.requestedByAccountId as Id<'Account'>,
  requestedAt: toInstant(row.requestedAt),
  localDay: row.localDay.toISOString().slice(0, 10),
  expiresAt: row.expiresAt === null ? null : toInstant(row.expiresAt),
  decidedBy: row.decidedByAccountId as Id<'Account'> | null,
  decidedAt: row.decidedAt === null ? null : toInstant(row.decidedAt),
  decisionReason: row.decisionReasonCode as SettlementRejectReason | null,
  idempotencyKey: row.idempotencyKey,
  fingerprint: row.fingerprint,
});

/**
 * {@link CreditSettlementRepository} on `wallet.credit_settlement_requests` and
 * `wallet.credit_settlements`, scoped by `marketId` in every `where`.
 */
export class PrismaCreditSettlementRepository implements CreditSettlementRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByKey(market: MarketContext, idempotencyKey: string) {
    const row = await this.prisma.tx(market).walletCreditSettlementRequest.findFirst({
      where: { marketId: market.marketId, idempotencyKey },
    });
    return row === null ? null : toSettlementRecord(row);
  }

  async find(market: MarketContext, id: Id<'WalletCreditSettlement'>) {
    const row = await this.prisma.tx(market).walletCreditSettlementRequest.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toSettlementRecord(row);
  }

  async findForUpdate(market: MarketContext, id: Id<'WalletCreditSettlement'>) {
    // A no-change update takes the row lock; the read after it sees what was committed before. It
    // matches pending rows only: a decided one never changes again and needs no lock.
    await this.prisma.tx(market).walletCreditSettlementRequest.updateMany({
      where: { marketId: market.marketId, id, status: 'pending' },
      data: { status: 'pending' },
    });
    return this.find(market, id);
  }

  async hasPending(market: MarketContext, walletAccountId: Id<'WalletAccount'>) {
    const row = await this.prisma.tx(market).walletCreditSettlementRequest.findFirst({
      where: { marketId: market.marketId, walletAccountId, status: 'pending' },
      select: { id: true },
    });
    return row !== null;
  }

  async paymentReferenceUsed(market: MarketContext, paymentReference: string) {
    const row = await this.prisma.tx(market).walletCreditSettlementRequest.findFirst({
      where: {
        marketId: market.marketId,
        paymentReferenceKey: paymentReferenceKey(paymentReference),
        status: { in: [...COUNTED_SETTLEMENT_STATUSES] },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async countedOnDay(market: MarketContext, admin: Id<'Account'>, localDay: string) {
    const sum = await this.prisma.tx(market).walletCreditSettlementRequest.aggregate({
      where: {
        marketId: market.marketId,
        requestedByAccountId: admin,
        localDay: dayDate(localDay),
        status: { in: [...COUNTED_SETTLEMENT_STATUSES] },
      },
      _sum: { promoMinor: true, refundMinor: true },
    });
    return (sum._sum.promoMinor ?? 0n) + (sum._sum.refundMinor ?? 0n);
  }

  async takenBack(market: MarketContext, source: TakeBackSource) {
    const tx = this.prisma.tx(market);
    if (source.grantJournalId === null) {
      const sums = await takenBackOf(tx, market, [source.creditRequestId]);
      return sums.get(source.creditRequestId) ?? 0n;
    }
    const sums = await takenBackOfGrants(tx, market, [source.grantJournalId]);
    return sums.get(source.grantJournalId) ?? 0n;
  }

  async create(market: MarketContext, request: SettlementRequestRecord) {
    const { requestedBy, requestedAt, localDay, expiresAt, decidedBy, decidedAt, ...columns } =
      request;
    const { decisionReason, ...rest } = columns;
    await this.prisma.tx(market).walletCreditSettlementRequest.create({
      data: {
        ...rest,
        marketId: market.marketId,
        tenantId: market.tenantId,
        paymentReferenceKey:
          request.paymentReference === null ? null : paymentReferenceKey(request.paymentReference),
        requestedByAccountId: requestedBy,
        requestedAt: toDate(requestedAt),
        localDay: dayDate(localDay),
        expiresAt: expiresAt === null ? null : toDate(expiresAt),
        decidedByAccountId: decidedBy,
        decidedAt: decidedAt === null ? null : toDate(decidedAt),
        decisionReasonCode: decisionReason,
      },
    });
  }

  async decide(
    market: MarketContext,
    id: Id<'WalletCreditSettlement'>,
    decision: SettlementDecision,
  ) {
    const updated = await this.prisma.tx(market).walletCreditSettlementRequest.updateMany({
      where: { marketId: market.marketId, id, status: 'pending' },
      data: {
        status: decision.status,
        decidedByAccountId: decision.decidedBy,
        decidedAt: toDate(decision.decidedAt),
        decisionReasonCode: decision.decisionReason,
      },
    });
    return updated.count === 1;
  }

  async waiting(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).walletCreditSettlementRequest.findMany({
      where: { marketId: market.marketId, status: 'pending', expiresAt: { gt: toDate(now) } },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toSettlementRecord);
  }

  async duePending(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).walletCreditSettlementRequest.findMany({
      where: { marketId: market.marketId, status: 'pending', expiresAt: { lte: toDate(now) } },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'WalletCreditSettlement'>);
  }

  async addSettled(
    market: MarketContext,
    request: SettlementRequestRecord,
    settledAt: Temporal.Instant,
  ) {
    if (request.ticketRef === null) throw new Error('wallet: a settlement without its ticket');
    await this.prisma.tx(market).walletCreditSettlement.create({
      data: {
        id: request.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        walletAccountId: request.walletAccountId,
        customerAccountId: request.customerAccountId,
        currency: request.currency,
        promoMinor: request.promoMinor,
        refundMinor: request.refundMinor,
        refundOutcome: request.refundOutcome,
        paymentReference: request.paymentReference,
        ticketRef: request.ticketRef,
        settledByAccountId: request.requestedBy,
        settledAt: toDate(settledAt),
        idempotencyKey: request.idempotencyKey,
        fingerprint: request.fingerprint,
      },
    });
  }

  async findSettled(market: MarketContext, id: Id<'WalletCreditSettlement'>) {
    const row = await this.prisma.tx(market).walletCreditSettlement.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null
      ? null
      : {
          id: row.id as Id<'WalletCreditSettlement'>,
          customerAccountId: row.customerAccountId as Id<'Account'>,
          currency: row.currency,
          promoMinor: row.promoMinor,
          refundMinor: row.refundMinor,
          refundOutcome: row.refundOutcome as RefundOutcome | null,
        };
  }

  async lastSettledAt(market: MarketContext, customer: Id<'Account'>) {
    const last = await this.prisma.tx(market).walletCreditSettlement.findFirst({
      where: {
        marketId: market.marketId,
        // By the wallet, which has the index; the customer's wallet is the only one it can be.
        wallet: { kind: 'credit_liability', customerAccountId: customer },
      },
      orderBy: { settledAt: 'desc' },
      select: { settledAt: true },
    });
    return last === null ? null : toInstant(last.settledAt);
  }
}
