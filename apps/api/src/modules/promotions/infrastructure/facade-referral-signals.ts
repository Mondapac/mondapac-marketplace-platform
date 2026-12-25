import type { OrderingFacade } from '../../ordering';
import type { PaymentsFacade } from '../../payments';
import { NOTHING_KNOWN, type ReferralSignals } from '../application/ports/referral-signals';
import type { ReferralMatches } from '../domain/credit';

/**
 * The {@link ReferralSignals} promotions holds: `ordering` imports `promotions`, so promotions
 * cannot import the two facades. `PromotionsOrderEventsModule` binds the reader at start-up; until
 * then, and for any failure, nothing is known.
 */
export class BoundReferralSignals implements ReferralSignals {
  #reader: ReferralSignals | null = null;

  bind(reader: ReferralSignals): void {
    this.#reader = reader;
  }

  async compare(...args: Parameters<ReferralSignals['compare']>): Promise<ReferralMatches> {
    if (this.#reader === null) return NOTHING_KNOWN;
    return this.#reader.compare(...args).catch(() => NOTHING_KNOWN);
  }
}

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
      this.ordering.compareOrderContact(context, request).catch(() => null),
      this.payments.compareOrderCard(context, request).catch(() => null),
    ]);
    return {
      address: contact?.ok ? contact.value.address : 'unknown',
      phone: contact?.ok ? contact.value.phone : 'unknown',
      card: card?.ok ? card.value : 'unknown',
    };
  }
}
