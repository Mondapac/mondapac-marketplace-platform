import { money } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CourierDeliveryFactsReader,
  CourierDeliveryRecord,
} from '../application/ports/courier-delivery-facts.reader';
import type { OrderReferenceCode } from '../domain/order-reference';

/** Keys per read: a file of 5,000 lines is ten reads on the primary key or the reference index. */
const CHUNK = 500;

const SELECT = {
  id: true,
  position: true,
  deliveryQuoteFleet: true,
  deliveryQuoteAmount: true,
  order: { select: { reference: true, currency: true } },
} as const;

/** {@link CourierDeliveryFactsReader} on `ordering.seller_orders` and their orders. */
export class PrismaCourierDeliveryFactsReader implements CourierDeliveryFactsReader {
  constructor(private readonly prisma: PrismaService) {}

  async find(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
    codes: readonly OrderReferenceCode[],
  ): Promise<readonly CourierDeliveryRecord[]> {
    const found = new Map<string, CourierDeliveryRecord>();
    const read = async (where: object) => {
      const rows = await this.prisma.tx(market).orderingSellerOrder.findMany({
        where: { marketId: market.marketId, ...where },
        select: SELECT,
      });
      for (const row of rows) {
        found.set(row.id, {
          sellerOrderId: row.id as Id<'SellerOrder'>,
          code: row.order.reference as OrderReferenceCode,
          position: row.position,
          quote:
            row.deliveryQuoteFleet === null || row.deliveryQuoteAmount === null
              ? null
              : {
                  fleet: row.deliveryQuoteFleet,
                  price: money(row.deliveryQuoteAmount, row.order.currency),
                },
        });
      }
    };
    for (let at = 0; at < sellerOrderIds.length; at += CHUNK) {
      await read({ id: { in: sellerOrderIds.slice(at, at + CHUNK) } });
    }
    for (let at = 0; at < codes.length; at += CHUNK) {
      const reference = { in: codes.slice(at, at + CHUNK) };
      await read({ order: { marketId: market.marketId, reference } });
    }
    return [...found.values()];
  }
}
