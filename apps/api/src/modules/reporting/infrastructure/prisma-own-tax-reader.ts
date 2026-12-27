import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MarketDays, OwnTaxReader } from '../application/ports/own-tax-reader';
import type { MarketDay } from '../domain/facts';
import type { OwnTaxCost, OwnTaxCostGroup, OwnTaxSupplyGroup } from '../domain/own-tax';
import type { SellerTaxStatus } from '../domain/seller-tax';
import { dayToDate } from './prisma-fact-store';

const within = (days: MarketDays) => ({ gte: dayToDate(days.from), lte: dayToDate(days.to) });

interface CostSums {
  readonly cost: OwnTaxCost;
  readonly currency: string;
  readonly documents: number;
  /** Of `documents`, those that state a tax. */
  readonly stated: number;
  readonly amount: bigint;
  /** The tax of those that state one; null on a row that adds up only those without one. */
  readonly tax: bigint | null;
}

/** One group per cost and currency, from the rows of all documents and those of the ones without a tax. */
function costGroups(rows: readonly CostSums[]): OwnTaxCostGroup[] {
  const keyOf = (row: Pick<CostSums, 'cost' | 'currency'>) => `${row.cost}|${row.currency}`;
  const without = new Map(rows.filter((row) => row.tax === null).map((row) => [keyOf(row), row]));
  return rows
    .flatMap(({ tax, ...row }) => (tax === null ? [] : [{ ...row, tax }]))
    .sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))
    .map(({ stated, ...row }) => ({
      ...row,
      // Counted in the read of all: one recorded between the two reads is never taken as taxed at 0.
      withoutTax: {
        documents: row.documents - stated,
        amount: without.get(keyOf(row))?.amount ?? 0n,
      },
    }));
}

/**
 * {@link OwnTaxReader} on `reporting.seller_orders`, `refunds` and `ledger_entries` (the named statement
 * `reporting.own-tax-supplies`), `courier_invoices`, `fee_charges` and `order_net_revenue`.
 */
export class PrismaOwnTaxReader implements OwnTaxReader {
  constructor(private readonly prisma: PrismaService) {}

  async supplies(
    market: MarketContext,
    currency: string,
    period: MarketDays,
  ): Promise<readonly OwnTaxSupplyGroup[]> {
    const rows = await this.prisma.namedQuery(market, 'reporting.own-tax-supplies', {
      currency,
      from: period.from,
      to: period.to,
    });
    return rows.map(({ platformStatus, ...row }) => ({
      ...row,
      // The CHECK holds it to its closed list.
      status: platformStatus as SellerTaxStatus,
    }));
  }

  async costs(
    market: MarketContext,
    days: readonly MarketDays[],
  ): Promise<readonly OwnTaxCostGroup[]> {
    if (days.length === 0) return [];
    const client = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const rows: CostSums[] = [];
    for (const unstated of [true, false]) {
      const only = unstated ? null : undefined;
      const invoices = await client.reportingCourierInvoice.groupBy({
        by: ['currency'],
        where: {
          ...scope,
          OR: days.map((span) => ({ issuedOn: within(span) })),
          billedTaxAmount: only,
        },
        _count: { _all: true, billedTaxAmount: true },
        _sum: { billedAmount: true, billedTaxAmount: true },
      });
      const fees = await client.reportingFeeCharge.groupBy({
        by: ['kind', 'currency'],
        where: {
          ...scope,
          OR: days.map((span) => ({ chargedDay: within(span) })),
          taxAmount: only,
        },
        _count: { _all: true, taxAmount: true },
        _sum: { amount: true, taxAmount: true },
      });
      rows.push(
        ...invoices.map((row) => ({
          cost: 'courier-invoice' as const,
          currency: row.currency,
          documents: row._count._all,
          stated: row._count.billedTaxAmount,
          amount: row._sum.billedAmount ?? 0n,
          tax: unstated ? null : (row._sum.billedTaxAmount ?? 0n),
        })),
        ...fees.map((row) => ({
          // The CHECK holds it to its closed list.
          cost: row.kind as OwnTaxCost,
          currency: row.currency,
          documents: row._count._all,
          stated: row._count.taxAmount,
          amount: row._sum.amount ?? 0n,
          tax: unstated ? null : (row._sum.taxAmount ?? 0n),
        })),
      );
    }
    return costGroups(rows);
  }

  ordersWithUnknownFees(market: MarketContext, until: MarketDay): Promise<number> {
    return this.prisma.tx(market).reportingOrderNetRevenue.count({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        paidDay: { lte: dayToDate(until) },
        OR: [{ feesComplete: false }, { feesComplete: null }],
      },
    });
  }
}
