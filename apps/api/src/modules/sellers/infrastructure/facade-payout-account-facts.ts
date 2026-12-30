import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OrderingFacade } from '../../ordering';
import type { PaymentsAccountFollowUpFacade } from '../../payments';
import type {
  PayoutAccountFacts,
  PayoutAccountFactsReader,
} from '../application/ports/payout-account-cases';

/** {@link PayoutAccountFactsReader} on payments' accounts and ordering's paid orders. */
export class FacadePayoutAccountFacts implements PayoutAccountFactsReader {
  constructor(
    private readonly payments: Pick<PaymentsAccountFollowUpFacade, 'accountStandings'>,
    private readonly ordering: Pick<OrderingFacade, 'firstPaidOrders'>,
  ) {}

  async factsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<string, PayoutAccountFacts>> {
    const standings = await this.payments.accountStandings(context, sellerIds);
    if (!standings.ok) throw new Error(`payout accounts: ${standings.error.code}`);
    // The orders of most sellers are never read: they have an account.
    const without = sellerIds.filter((id) => standings.value.get(id) !== 'present');
    const paid =
      without.length === 0 ? null : await this.ordering.firstPaidOrders(context, without);
    if (paid !== null && !paid.ok) throw new Error(`first paid orders: ${paid.error.code}`);
    return new Map(
      sellerIds.map((id) => {
        const standing = standings.value.get(id);
        if (standing === undefined) throw new Error('payout accounts: a seller is missing');
        return [id, { standing, firstPaidAt: paid?.value.get(id) ?? null }];
      }),
    );
  }
}
