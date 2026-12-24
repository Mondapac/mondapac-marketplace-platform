import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  MAX_FLEET_LAYOUTS,
  type CourierInvoiceLayoutRepository,
} from '../application/ports/courier-invoice-layout.repository';
import type { CourierInvoiceLayout } from '../domain/courier-invoice';
import { parseInvoiceMapping } from '../domain/courier-invoice-file';
import type { FleetCode } from '../domain/fleet';

/** {@link CourierInvoiceLayoutRepository} on `shipping.courier_invoice_layouts`. */
export class PrismaCourierInvoiceLayoutRepository implements CourierInvoiceLayoutRepository {
  constructor(private readonly prisma: PrismaService) {}

  async ofFleet(market: MarketContext, fleet: FleetCode): Promise<readonly CourierInvoiceLayout[]> {
    const rows = await this.prisma.tx(market).shippingCourierInvoiceLayout.findMany({
      where: { marketId: market.marketId, fleet },
      orderBy: [{ updatedAt: 'desc' }, { fingerprint: 'asc' }],
      take: MAX_FLEET_LAYOUTS,
    });
    return rows.flatMap((row) => {
      // Its column positions were checked against the file it was saved with.
      const mapping = parseInvoiceMapping(row.mapping, Number.POSITIVE_INFINITY);
      if (!mapping.ok) return [];
      return [
        {
          fleet,
          fingerprint: row.fingerprint,
          mapping: mapping.value,
          updatedAt: Temporal.Instant.fromEpochMilliseconds(row.updatedAt.getTime()),
          updatedBy: row.updatedBy as Id<'Account'>,
        },
      ];
    });
  }

  async save(market: MarketContext, layout: CourierInvoiceLayout): Promise<void> {
    const { fleet, fingerprint } = layout;
    const change = {
      mapping: layout.mapping as unknown as Prisma.InputJsonObject,
      updatedAt: new Date(layout.updatedAt.epochMilliseconds),
      updatedBy: layout.updatedBy,
    };
    await this.prisma.tx(market).shippingCourierInvoiceLayout.upsert({
      where: {
        marketId: market.marketId,
        marketId_fleet_fingerprint: { marketId: market.marketId, fleet, fingerprint },
      },
      create: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        fleet,
        fingerprint,
        ...change,
      },
      update: change,
    });
  }
}
