import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { OrderingPurchasesFacade } from '../../ordering';
import type { PaymentsFacade } from '../../payments';
import type { BuyerChecks, BuyerObjection } from '../application/ports/buyer-checks';

/** Card networks open no dispute later than this after a payment. */
const DISPUTES_LOOK_BACK = { hours: 540 * 24 };

async function answerOf<T>(
  asked: string,
  answer: Promise<Result<T, { readonly code: string }>>,
): Promise<T> {
  const result = await answer;
  if (!result.ok) throw new Error(`loyalty: no answer to ${asked}: ${result.error.code}`);
  return result.value;
}

const against = (code: string): BuyerObjection => ({ refusal: 'ACCOUNT_CHECK', code });

/**
 * {@link BuyerChecks} on the facades of the modules that know. An account that shares a card with
 * another is not found here: no module can say so (FE-20261225-points-shared-card-check).
 */
export class FacadeBuyerChecks implements BuyerChecks {
  constructor(
    private readonly identity: Pick<IdentityFacade, 'contactEmailOf' | 'customerAccountReturned'>,
    private readonly ordering: Pick<OrderingPurchasesFacade, 'moneyOnItsWayBack'>,
    private readonly payments: Pick<PaymentsFacade, 'openDisputeAmong'>,
    private readonly clock: Clock,
  ) {}

  async objection(context: CallContext, accountId: Id<'Account'>): Promise<BuyerObjection | null> {
    // Only whether there is one: the address itself is not kept.
    const email = await answerOf(
      'the verified email',
      this.identity.contactEmailOf(context, { kind: 'customer', accountId }),
    );
    if (email === null) return { refusal: 'EMAIL_NOT_VERIFIED', code: 'email-not-verified' };
    if (
      await answerOf(
        'the returned account',
        this.identity.customerAccountReturned(context, accountId),
      )
    ) {
      return against('account-returned');
    }
    const orders = await answerOf(
      'the orders of the buyer',
      this.ordering.moneyOnItsWayBack(context, {
        accountId,
        since: this.clock.now().subtract(DISPUTES_LOOK_BACK),
      }),
    );
    if (orders.refundPending) return against('refund-pending');
    if (orders.orderIds.length === 0) return null;
    const disputed = await answerOf(
      'the open disputes',
      this.payments.openDisputeAmong(context, orders.orderIds),
    );
    return disputed ? against('dispute-open') : null;
  }
}
