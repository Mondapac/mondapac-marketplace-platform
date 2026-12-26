import { err, ok } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../../platform/events/event-subscriptions';
import type { SyncOfferDocuments } from '../../application/use-cases/sync-offer-documents.use-case';
import {
  INDEX_ON_DIET_REVIEW_DECIDED_SUBSCRIBER,
  INDEX_ON_DIET_REVIEW_REPORTED_SUBSCRIBER,
  INDEX_ON_HANDLING_CHANGED_SUBSCRIBER,
  catalogIndexSubscriptions,
} from './catalog-index.subscriptions';
import {
  INDEX_ON_BUYING_GATE_SUBSCRIBER,
  INDEX_ON_HANDLED_ALLERGENS_SUBSCRIBER,
  sellerAccessIndexSubscriptions,
} from './seller-access-index.subscriptions';

// The wiring of the diet facet re-syncs (diet and allergen plan, DA2 part 3; Sajad on PR 1991): a
// decided Diet review re-syncs the product's Offers, a changed shop-level "may contain" the
// seller's, and a refusal throws so the delivery is retried.

const delivery = {} as EventDelivery;
const PRODUCT = '01990000-0000-7000-8000-0000000000b1';
const SELLER = '01990000-0000-7000-8000-000000000051';
const REVIEW = '01990000-0000-7000-8000-0000000000d1';
const OFFER = '01990000-0000-7000-8000-0000000000e1';

function subscriptions(refuse = false) {
  const seen: unknown[] = [];
  const sync = {
    execute: (_context: unknown, input: unknown) => {
      seen.push(input);
      return Promise.resolve(refuse ? err({ code: 'x' }) : ok({ upserted: 0, deleted: 0 }));
    },
  } as unknown as SyncOfferDocuments;
  const all = [...catalogIndexSubscriptions(sync), ...sellerAccessIndexSubscriptions(sync)];
  return { seen, named: (name: string) => all.find((item) => item.name === name)! };
}

describe.each(['AU', 'ZZ'])('search diet facet subscriptions in %s', (marketId) => {
  const context = { market: { marketId } } as unknown as SubscriberContext;

  it("re-syncs the product's Offers when its Diet review is decided", async () => {
    const { seen, named } = subscriptions();
    await named(INDEX_ON_DIET_REVIEW_DECIDED_SUBSCRIBER).handle(
      { payload: { dietReviewId: REVIEW, productId: PRODUCT, outcome: 'approved' } } as never,
      delivery,
      context,
    );
    expect(seen).toEqual([{ productId: PRODUCT }]);
  });

  it("re-syncs the product's Offers when a buyer's report opens a Diet review", async () => {
    const { seen, named } = subscriptions();
    await named(INDEX_ON_DIET_REVIEW_REPORTED_SUBSCRIBER).handle(
      { payload: { dietReviewId: REVIEW, productId: PRODUCT } } as never,
      delivery,
      context,
    );
    expect(seen).toEqual([{ productId: PRODUCT }]);
  });

  it("re-syncs the seller's Offers when the allergens handled on site change", async () => {
    const { seen, named } = subscriptions();
    await named(INDEX_ON_HANDLED_ALLERGENS_SUBSCRIBER).handle(
      { payload: { sellerId: SELLER } } as never,
      delivery,
      context,
    );
    expect(seen).toEqual([{ sellerId: SELLER }]);
  });

  it("re-syncs the seller's Offers when the buying gate closed or opened it, and retries", async () => {
    const { seen, named } = subscriptions();
    const event = { payload: { sellerId: SELLER } } as never;
    await named(INDEX_ON_BUYING_GATE_SUBSCRIBER).handle(event, delivery, context);
    expect(seen).toEqual([{ sellerId: SELLER }]);
    await expect(
      subscriptions(true).named(INDEX_ON_BUYING_GATE_SUBSCRIBER).handle(event, delivery, context),
    ).rejects.toThrow();
  });

  it('re-syncs an Offer whose handling changed (the shop level follows the handling)', async () => {
    const { seen, named } = subscriptions();
    await named(INDEX_ON_HANDLING_CHANGED_SUBSCRIBER).handle(
      { payload: { offerId: OFFER } } as never,
      delivery,
      context,
    );
    expect(seen).toEqual([{ offerIds: [OFFER] }]);
  });

  it('throws on a refusal, so the delivery is retried', async () => {
    const { named } = subscriptions(true);
    await expect(
      named(INDEX_ON_DIET_REVIEW_DECIDED_SUBSCRIBER).handle(
        { payload: { dietReviewId: REVIEW, productId: PRODUCT, outcome: 'rejected' } } as never,
        delivery,
        context,
      ),
    ).rejects.toThrow('refused');
    await expect(
      named(INDEX_ON_HANDLED_ALLERGENS_SUBSCRIBER).handle(
        { payload: { sellerId: SELLER } } as never,
        delivery,
        context,
      ),
    ).rejects.toThrow('refused');
  });
});
