import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_AUDIENCE_OFFERS,
  MAX_AUDIENCE_ORDERS,
  MAX_AUDIENCE_QUOTES,
  type CustomerAudienceFacts,
  type CustomerOrderStatsFailure,
} from '../../contracts/ordering.facade';
import type { OrderingDependencies } from '../checkout-flow';

/** Orders older than this say nothing about a rule-based group (its conditions look back a year). */
const LOOK_BACK_HOURS = 365 * 24;
/** The newest orders read for the offers; a customer with more in a year keeps their newest. */
const ORDERS_READ = 100;

/**
 * `ordering.customer-audience-facts`: when one customer ordered in the last year, the offers they
 * bought and the delivery quotes they paid, for `customers`' rule-based groups (marketing plan
 * PR 5.2). Rule `system`. Ids and instants only.
 */
export class CustomerAudienceFactsQuery extends UseCase<
  { readonly accountId: string },
  CustomerAudienceFacts,
  CustomerOrderStatsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.customer-audience-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<OrderingDependencies, 'unitOfWork' | 'orders' | 'clock'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: string },
  ): Promise<Result<CustomerAudienceFacts, CustomerOrderStatsFailure>> {
    const parsed =
      typeof input?.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'validation.failed' });
    const accountId = parsed.value;
    const since = this.deps.clock.now().subtract({ hours: LOOK_BACK_HOURS });
    return this.deps.unitOfWork.run<CustomerAudienceFacts, CustomerOrderStatsFailure>(
      context.market,
      async () => {
        const purchases = await this.deps.orders.recentPurchasesOf(
          context.market,
          accountId,
          since,
          ORDERS_READ,
        );
        // Newest first, so the first time an offer or a quote is seen is its newest order.
        const offers = new Map<Id<'Offer'>, Temporal.Instant>();
        const quotes = new Map<string, Temporal.Instant>();
        for (const { confirmedAt, offerIds, deliveryQuoteIds } of purchases) {
          for (const offerId of offerIds)
            if (!offers.has(offerId)) offers.set(offerId, confirmedAt);
          for (const quoteId of deliveryQuoteIds)
            if (!quotes.has(quoteId)) quotes.set(quoteId, confirmedAt);
        }
        return ok({
          orderedAt: purchases.slice(0, MAX_AUDIENCE_ORDERS).map((row) => row.confirmedAt),
          offers: [...offers]
            .slice(0, MAX_AUDIENCE_OFFERS)
            .map(([offerId, orderedAt]) => ({ offerId, orderedAt })),
          deliveryQuotes: [...quotes]
            .slice(0, MAX_AUDIENCE_QUOTES)
            .map(([quoteId, orderedAt]) => ({ quoteId, orderedAt })),
        });
      },
      { readOnly: true },
    );
  }
}
