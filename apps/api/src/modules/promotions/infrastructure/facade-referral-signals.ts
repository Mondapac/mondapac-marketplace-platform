import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { OrderingFacade } from '../../ordering';
import type { PaymentsFacade } from '../../payments';
import type { ReferralSignals } from '../application/ports/referral-signals';
import type { ReferralMatches } from '../domain/credit';
import { logFailedComparison } from './bound-referral-signals';

/** {@link ReferralSignals} on the facades of the modules that own the data (R16). */
export class FacadeReferralSignals implements ReferralSignals {
  constructor(
    private readonly ordering: Pick<OrderingFacade, 'compareOrderContact'>,
    private readonly payments: Pick<PaymentsFacade, 'compareOrderCard'>,
  ) {}

  async compare(
    ...[context, { referrerAccountId, orderId }]: Parameters<ReferralSignals['compare']>
  ): Promise<ReferralMatches> {
    const request = { orderId, otherAccountId: referrerAccountId };
    const [contact, card] = await Promise.all([
      answered('ordering', context, this.ordering.compareOrderContact(context, request)),
      answered('payments', context, this.payments.compareOrderCard(context, request)),
    ]);
    return {
      address: contact?.address ?? 'unknown',
      phone: contact?.phone ?? 'unknown',
      card: card ?? 'unknown',
    };
  }
}

/** What a module compared, or null when it refused or failed, which is logged as a code only. */
async function answered<T>(
  module: string,
  context: CallContext,
  comparison: Promise<Result<T, { readonly code: string }>>,
): Promise<T | null> {
  let code: string;
  try {
    const result = await comparison;
    if (result.ok) return result.value;
    ({ code } = result.error);
  } catch {
    code = 'threw';
  }
  logFailedComparison(module, code, context);
  return null;
}
