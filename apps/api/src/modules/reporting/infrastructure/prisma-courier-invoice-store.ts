import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CourierInvoiceFact,
  CourierInvoiceStore,
  CourierInvoiceSync,
} from '../application/ports/courier-invoice-store';
import { ReportingFactConflict } from '../application/ports/fact-store';
import { dateToDay, dayToDate } from './prisma-fact-store';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link CourierInvoiceStore} on `reporting.courier_invoices`, through `PrismaService.tx(market)`
 * with `marketId` in every `where`. The invoice's fleet, currency and day are insert-only (no UPDATE
 * grant).
 */
export class PrismaCourierInvoiceStore implements CourierInvoiceStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async put(market: MarketContext, facts: readonly CourierInvoiceFact[]): Promise<void> {
    if (facts.length === 0) return;
    const { marketId, tenantId } = market;
    const client = this.prisma.tx(market);
    // Invoice id order, so two units write in one order.
    const sorted = [...facts].sort((a, b) => (a.source.invoiceId < b.source.invoiceId ? -1 : 1));
    const recordedAt = toDate(this.now());
    const figuresOf = ({ source, readAt }: CourierInvoiceFact) => ({
      unplacedCharges: source.unplaced.charges,
      unplacedAmount: source.unplaced.amount.amount,
      billedAmount: source.billed.amount.amount,
      billedTaxAmount: source.billed.tax?.amount ?? null,
      readAt: toDate(readAt),
    });
    // `ON CONFLICT DO NOTHING`; a new row has no deliveries to read until it is asked for.
    await client.reportingCourierInvoice.createMany({
      data: sorted.map((fact) => ({
        marketId,
        tenantId,
        invoiceId: fact.source.invoiceId,
        fleet: fact.source.fleet,
        currency: fact.source.unplaced.amount.currency,
        issuedOn: dayToDate(fact.source.issuedOn),
        ...figuresOf(fact),
        syncRequestedAt: recordedAt,
        syncAfter: null,
        syncFailedFacts: 0,
        syncFinishedAt: recordedAt,
        recordedAt,
      })),
      skipDuplicates: true,
    });
    const stored = await client.reportingCourierInvoice.findMany({
      where: { marketId, invoiceId: { in: sorted.map(({ source }) => source.invoiceId) } },
      select: { invoiceId: true, fleet: true, currency: true, issuedOn: true },
    });
    const byId = new Map(stored.map((row) => [row.invoiceId, row]));
    for (const fact of sorted) {
      const { source } = fact;
      const row = byId.get(source.invoiceId);
      if (
        row === undefined ||
        row.fleet !== source.fleet ||
        row.currency !== source.unplaced.amount.currency ||
        dateToDay(row.issuedOn) !== source.issuedOn
      ) {
        throw new ReportingFactConflict('courier-invoice', source.invoiceId);
      }
      // Nothing to do when a later read is stored: count 0 is not an error.
      await client.reportingCourierInvoice.updateMany({
        where: { marketId, invoiceId: source.invoiceId, readAt: { lte: toDate(fact.readAt) } },
        data: figuresOf(fact),
      });
    }
  }

  async requestSync(
    market: MarketContext,
    invoiceId: string,
    requestedAt: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).reportingCourierInvoice.updateMany({
      where: { marketId: market.marketId, invoiceId },
      data: {
        syncRequestedAt: toDate(requestedAt),
        syncAfter: null,
        syncFailedFacts: 0,
        syncFinishedAt: null,
      },
    });
  }

  async pending(market: MarketContext, limit: number): Promise<readonly CourierInvoiceSync[]> {
    const rows = await this.prisma.tx(market).reportingCourierInvoice.findMany({
      where: { marketId: market.marketId, syncFinishedAt: null },
      select: { invoiceId: true, syncRequestedAt: true, syncAfter: true, syncFailedFacts: true },
      orderBy: [{ syncRequestedAt: 'asc' }, { invoiceId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      invoiceId: row.invoiceId,
      requestedAt: Temporal.Instant.fromEpochMilliseconds(row.syncRequestedAt.getTime()),
      after: row.syncAfter,
      failedFacts: row.syncFailedFacts,
    }));
  }

  async advance(
    market: MarketContext,
    from: CourierInvoiceSync,
    to: {
      readonly after: string | null;
      readonly failedFacts: number;
      readonly finished: boolean;
    },
  ): Promise<boolean> {
    const moved = await this.prisma.tx(market).reportingCourierInvoice.updateMany({
      where: {
        marketId: market.marketId,
        invoiceId: from.invoiceId,
        syncRequestedAt: toDate(from.requestedAt),
        syncAfter: from.after,
        syncFinishedAt: null,
      },
      data: {
        syncAfter: to.after,
        syncFailedFacts: to.failedFacts,
        syncFinishedAt: to.finished ? toDate(this.now()) : null,
      },
    });
    return moved.count === 1;
  }
}
