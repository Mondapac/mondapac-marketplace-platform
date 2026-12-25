import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ShippingFacade } from '../../shipping';
import type { LaterOrderMethodsReader } from '../application/ports/later-order-methods';

/** {@link LaterOrderMethodsReader} on shipping's public delivery availability. */
export class ShippingLaterOrderMethods implements LaterOrderMethodsReader {
  constructor(private readonly shipping: Pick<ShippingFacade, 'deliveryAvailability'>) {}

  async of(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const read = await this.shipping.deliveryAvailability(context, sellerIds);
    if (!read.ok) return null;
    return new Map(
      [...read.value].map(([sellerId, { methods, scheduledDaysAhead }]) => {
        const offers = (method: string) =>
          methods.some((one) => one.method === method && one.available);
        return [
          sellerId,
          {
            pickup: offers('pickup'),
            scheduledDaysAhead: offers('scheduled') ? scheduledDaysAhead : null,
          },
        ] as const;
      }),
    );
  }
}
