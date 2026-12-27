import type { CallContext } from '@mondapac/shared-kernel';
import type { PromotionsCampaignFacade } from '../../promotions';
import type { PaymentFees } from '../application/ports/payment-fees';

/** {@link PaymentFees} through promotions' facade, which owns the two numbers. */
export class PromotionsPaymentFees implements PaymentFees {
  constructor(private readonly promotions: Pick<PromotionsCampaignFacade, 'orderPaymentFees'>) {}

  async now(context: CallContext) {
    const read = await this.promotions.orderPaymentFees(context);
    return read.ok ? read.value : ('unavailable' as const);
  }
}
