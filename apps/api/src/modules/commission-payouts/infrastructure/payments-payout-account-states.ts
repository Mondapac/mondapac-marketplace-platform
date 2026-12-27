import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PaymentsAccountFollowUpFacade } from '../../payments';
import type { PayoutAccountStates } from '../application/ports/payout-account-states';

/** {@link PayoutAccountStates} on payments, under the admin's own context and key. */
export class PaymentsPayoutAccountStates implements PayoutAccountStates {
  constructor(private readonly payments: PaymentsAccountFollowUpFacade) {}

  async statesOf(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const result = await this.payments.accountFollowUps(context, sellerIds);
    return result.ok
      ? new Map(result.value.map((row) => [row.sellerId, row]))
      : ('unavailable' as const);
  }
}
