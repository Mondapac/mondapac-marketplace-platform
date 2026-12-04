import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ShippingFacade } from '../../shipping';
import type {
  CarrierDetailAnswer,
  CarrierDetailReader,
} from '../application/ports/carrier-detail.reader';

/**
 * {@link CarrierDetailReader} over shipping's `adminCarrierDetail`. shipping's `access.denied` is
 * the expected answer for an admin without `shipping.carrier-delivery.view` (not available);
 * `validation.failed` and `shipping.unavailable` throw, and the page shows no delivery detail.
 */
export class FacadeCarrierDetailReader implements CarrierDetailReader {
  constructor(private readonly shipping: ShippingFacade) {}

  async detailOf(
    context: CallContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<CarrierDetailAnswer> {
    const answer = await this.shipping.adminCarrierDetail(context, sellerOrderId);
    if (!answer.ok) {
      if (answer.error.code === 'access.denied') return { available: false, detail: null };
      throw new Error(`shipping.adminCarrierDetail: ${answer.error.code}`);
    }
    return { available: true, detail: answer.value };
  }
}
