import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  DueFeeRead,
  FeeBackfill,
  FeeRead,
  FeeStore,
  FeeSubject,
  NewFeeRead,
} from '../application/ports/fee-store';
import type { FeeCharge, FeeKind, FeeReadState } from '../domain/fee-charge';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const optionalDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const optionalInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

const toRead = (row: {
  kind: string;
  subjectId: string;
  orderId: string;
  providerRef: string | null;
  state: string;
  attempts: number;
}): FeeRead => ({
  // The CHECKs keep the kind and the state to the known values.
  kind: row.kind as FeeKind,
  subjectId: row.subjectId,
  orderId: row.orderId,
  providerRef: row.providerRef,
  state: row.state as FeeReadState,
  attempts: row.attempts,
});

const toCharge = (row: {
  id: string;
  kind: string;
  orderId: string;
  disputeId: string | null;
  amountMinor: bigint;
  taxMinor: bigint | null;
  currency: string;
  providerBalanceTxnRef: string;
  chargedAt: Date;
  recordedAt: Date;
}): FeeCharge => ({
  id: row.id,
  kind: row.kind as FeeKind,
  orderId: row.orderId,
  disputeId: row.disputeId,
  amountMinor: row.amountMinor,
  taxMinor: row.taxMinor,
  currency: row.currency,
  providerBalanceTxnRef: row.providerBalanceTxnRef,
  chargedAt: toInstant(row.chargedAt),
  recordedAt: toInstant(row.recordedAt),
});

/** Stripe's fees through the unit of work's transaction. */
export class PrismaFeeStore implements FeeStore {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(market: MarketContext, reads: readonly NewFeeRead[], at: Temporal.Instant) {
    if (reads.length === 0) return 0;
    const created = await this.prisma.tx(market).paymentsFeeRead.createMany({
      data: reads.map((read) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        kind: read.kind,
        subjectId: read.subjectId,
        orderId: read.orderId,
        providerRef: read.providerRef,
        state: read.providerRef === null ? 'failed' : 'pending',
        attempts: 0,
        nextAttemptAt: toDate(at),
        createdAt: toDate(at),
      })),
      skipDuplicates: true,
    });
    return created.count;
  }

  async due(market: MarketContext, now: Temporal.Instant, limit: number): Promise<DueFeeRead[]> {
    const rows = await this.prisma.tx(market).paymentsFeeRead.findMany({
      where: { marketId: market.marketId, state: 'pending', nextAttemptAt: { lte: toDate(now) } },
      orderBy: [{ nextAttemptAt: 'asc' }, { subjectId: 'asc' }],
      take: limit,
    });
    // A pending row always has its Stripe id (CHECK).
    return rows.map((row) => toRead(row) as DueFeeRead);
  }

  async claim(
    market: MarketContext,
    subject: FeeSubject,
    expectedAttempts: number,
    nextAttemptAt: Temporal.Instant,
  ) {
    const updated = await this.prisma.tx(market).paymentsFeeRead.updateMany({
      where: { ...keyOf(market, subject), state: 'pending', attempts: expectedAttempts },
      data: { attempts: expectedAttempts + 1, nextAttemptAt: toDate(nextAttemptAt) },
    });
    return updated.count === 1;
  }

  async markRead(market: MarketContext, subject: FeeSubject, at: Temporal.Instant) {
    const updated = await this.prisma.tx(market).paymentsFeeRead.updateMany({
      where: { ...keyOf(market, subject), state: { not: 'read' } },
      data: { state: 'read', readAt: toDate(at) },
    });
    return updated.count === 1;
  }

  async reopen(market: MarketContext, subject: FeeSubject, at: Temporal.Instant) {
    const updated = await this.prisma.tx(market).paymentsFeeRead.updateMany({
      where: { ...keyOf(market, subject), state: 'read' },
      data: { state: 'pending', attempts: 0, nextAttemptAt: toDate(at), readAt: null },
    });
    return updated.count === 1;
  }

  async markFailed(market: MarketContext, subject: FeeSubject) {
    const updated = await this.prisma.tx(market).paymentsFeeRead.updateMany({
      where: { ...keyOf(market, subject), state: 'pending' },
      data: { state: 'failed' },
    });
    return updated.count === 1;
  }

  async insertCharge(market: MarketContext, charge: FeeCharge): Promise<'inserted' | 'duplicate'> {
    const created = await this.prisma.tx(market).paymentsFeeCharge.createMany({
      data: [
        {
          ...charge,
          marketId: market.marketId,
          tenantId: market.tenantId,
          chargedAt: toDate(charge.chargedAt),
          recordedAt: toDate(charge.recordedAt),
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1 ? 'inserted' : 'duplicate';
  }

  async chargesOfOrders(market: MarketContext, orderIds: readonly string[]): Promise<FeeCharge[]> {
    if (orderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).paymentsFeeCharge.findMany({
      where: { marketId: market.marketId, orderId: { in: [...orderIds] } },
      orderBy: [{ chargedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toCharge);
  }

  async chargesNamed(
    market: MarketContext,
    {
      ids,
      providerRefs,
    }: { readonly ids: readonly string[]; readonly providerRefs: readonly string[] },
  ): Promise<FeeCharge[]> {
    if (ids.length + providerRefs.length === 0) return [];
    const rows = await this.prisma.tx(market).paymentsFeeCharge.findMany({
      where: {
        marketId: market.marketId,
        OR: [{ id: { in: [...ids] } }, { providerBalanceTxnRef: { in: [...providerRefs] } }],
      },
    });
    return rows.map(toCharge);
  }

  async chargesIn(
    market: MarketContext,
    { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: { readonly at: Temporal.Instant; readonly id: string } | null,
    limit: number,
  ): Promise<FeeCharge[]> {
    const rows = await this.prisma.tx(market).paymentsFeeCharge.findMany({
      where: {
        marketId: market.marketId,
        chargedAt: { gte: toDate(after?.at ?? from), lt: toDate(to) },
        ...(after === null
          ? {}
          : {
              OR: [
                { chargedAt: { gt: toDate(after.at) } },
                { chargedAt: toDate(after.at), id: { gt: after.id } },
              ],
            }),
      },
      orderBy: [{ chargedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toCharge);
  }

  async readsOfOrders(market: MarketContext, orderIds: readonly string[]) {
    if (orderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).paymentsFeeRead.findMany({
      where: { marketId: market.marketId, orderId: { in: [...orderIds] } },
    });
    return rows.map(toRead);
  }

  async findBackfill(market: MarketContext): Promise<FeeBackfill | null> {
    const row = await this.prisma.tx(market).paymentsFeeBackfill.findFirst({
      where: { marketId: market.marketId },
    });
    return row === null
      ? null
      : {
          windowFrom: optionalInstant(row.windowFrom),
          windowTo: toInstant(row.windowTo),
          after: row.after,
          finishedAt: optionalInstant(row.finishedAt),
        };
  }

  async startBackfill(
    market: MarketContext,
    previous: Temporal.Instant | null,
    window: { readonly from: Temporal.Instant | null; readonly to: Temporal.Instant },
    at: Temporal.Instant,
  ) {
    const pass = {
      windowFrom: optionalDate(window.from),
      windowTo: toDate(window.to),
      after: null,
      startedAt: toDate(at),
      updatedAt: toDate(at),
      finishedAt: null,
    };
    const table = this.prisma.tx(market).paymentsFeeBackfill;
    const changed =
      previous === null
        ? await table.createMany({
            data: [{ marketId: market.marketId, tenantId: market.tenantId, ...pass }],
            skipDuplicates: true,
          })
        : await table.updateMany({
            where: {
              marketId: market.marketId,
              windowTo: toDate(previous),
              finishedAt: { not: null },
            },
            data: pass,
          });
    return changed.count === 1;
  }

  async advanceBackfill(
    market: MarketContext,
    current: FeeBackfill,
    after: string | null,
    at: Temporal.Instant,
  ) {
    const updated = await this.prisma.tx(market).paymentsFeeBackfill.updateMany({
      where: {
        marketId: market.marketId,
        windowTo: toDate(current.windowTo),
        after: current.after,
        finishedAt: null,
      },
      data: {
        updatedAt: toDate(at),
        ...(after === null ? { finishedAt: toDate(at) } : { after }),
      },
    });
    return updated.count === 1;
  }
}

const keyOf = (market: MarketContext, subject: FeeSubject) => ({
  marketId: market.marketId,
  kind: subject.kind,
  subjectId: subject.subjectId,
});
