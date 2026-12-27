import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SellerTaxReader } from '../application/ports/seller-tax-reader';
import type { MarketDay } from '../domain/facts';
import type { SellerTaxDay } from '../domain/registration-warning';
import type { SellerTaxGroup, SellerTaxKind, SellerTaxStatus } from '../domain/seller-tax';
import { dateToDay, dayToDate } from './prisma-fact-store';

/** {@link SellerTaxReader} on `reporting.seller_tax_facts`, by `(market_id, seller_day, seller_id)`. */
export class PrismaSellerTaxReader implements SellerTaxReader {
  constructor(private readonly prisma: PrismaService) {}

  async groups(
    market: MarketContext,
    currency: string,
    period: { readonly from: MarketDay; readonly to: MarketDay },
  ): Promise<readonly SellerTaxGroup[]> {
    const read = await this.prisma.tx(market).reportingSellerTaxFact.groupBy({
      by: ['sellerId', 'sellerStatus', 'kind', 'taxRecorded'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        currency,
        sellerDay: { gte: dayToDate(period.from), lte: dayToDate(period.to) },
      },
      _count: { _all: true },
      _sum: {
        taxableAmount: true,
        taxFreeAmount: true,
        unregisteredAmount: true,
        unrecordedAmount: true,
        taxAmount: true,
      },
    });
    const groups = new Map<string, SellerTaxGroup>();
    for (const row of read) {
      const key = `${row.sellerId}|${row.sellerStatus}|${row.kind}`;
      const known = groups.get(key);
      groups.set(key, {
        sellerId: row.sellerId as Id<'Seller'>,
        // The CHECKs hold both to their closed lists.
        status: row.sellerStatus as SellerTaxStatus,
        kind: row.kind as SellerTaxKind,
        documents: (known?.documents ?? 0) + row._count._all,
        withoutTax: (known?.withoutTax ?? 0) + (row.taxRecorded ? 0 : row._count._all),
        taxable: (known?.taxable ?? 0n) + (row._sum.taxableAmount ?? 0n),
        taxFree: (known?.taxFree ?? 0n) + (row._sum.taxFreeAmount ?? 0n),
        unregistered: (known?.unregistered ?? 0n) + (row._sum.unregisteredAmount ?? 0n),
        unrecorded: (known?.unrecorded ?? 0n) + (row._sum.unrecordedAmount ?? 0n),
        tax: (known?.tax ?? 0n) + (row._sum.taxAmount ?? 0n),
      });
    }
    return [...groups.values()];
  }

  /** By `(market_id, seller_id, seller_day)`. */
  async sellerDays(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    currency: string,
    period: { readonly from: MarketDay; readonly to: MarketDay },
  ): Promise<readonly SellerTaxDay[]> {
    const read = await this.prisma.tx(market).reportingSellerTaxFact.groupBy({
      by: ['sellerDay', 'sellerStatus', 'kind'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId,
        currency,
        sellerDay: { gte: dayToDate(period.from), lte: dayToDate(period.to) },
      },
      _sum: {
        taxableAmount: true,
        taxFreeAmount: true,
        unregisteredAmount: true,
        unrecordedAmount: true,
        taxAmount: true,
      },
    });
    return read.map(({ sellerDay, sellerStatus, kind, _sum }) => ({
      day: dateToDay(sellerDay),
      // The CHECKs hold both to their closed lists.
      status: sellerStatus as SellerTaxStatus,
      kind: kind as SellerTaxKind,
      taxable: _sum.taxableAmount ?? 0n,
      taxFree: _sum.taxFreeAmount ?? 0n,
      unregistered: _sum.unregisteredAmount ?? 0n,
      unrecorded: _sum.unrecordedAmount ?? 0n,
      tax: _sum.taxAmount ?? 0n,
    }));
  }
}
