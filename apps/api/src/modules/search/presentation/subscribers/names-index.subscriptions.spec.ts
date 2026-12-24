import { err, ok } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../../platform/events/event-subscriptions';
import type { RequestOfferReindex } from '../../application/use-cases/request-offer-reindex.use-case';
import type { SyncOfferDocuments } from '../../application/use-cases/sync-offer-documents.use-case';
import {
  INDEX_ON_CATEGORY_CHANGED_SUBSCRIBER,
  INDEX_ON_CATEGORY_MOVED_SUBSCRIBER,
  INDEX_ON_SELLER_APPROVED_SUBSCRIBER,
  INDEX_ON_TOPIC_CHANGED_SUBSCRIBER,
  namesIndexSubscriptions,
} from './names-index.subscriptions';

// The wiring of search's name subscriptions (search 1a; QA note on #799): each event names what
// to re-sync, the approval waits for the public store, and a refusal throws so the delivery is
// retried.

const delivery = {} as EventDelivery;
const context = { market: { marketId: 'ZZ' } } as unknown as SubscriberContext;
const CATEGORY = '01990000-0000-7000-8000-0000000000ca';
const SELLER = '01990000-0000-7000-8000-000000000051';
const TOPIC = '01990000-0000-7000-8000-0000000000d1';

function subscriptions(refuse = false, handedOff = false) {
  const seen: unknown[] = [];
  const requested: unknown[] = [];
  const sync = {
    execute: (_context: unknown, input: unknown) => {
      seen.push(input);
      return Promise.resolve(
        refuse
          ? err({ code: 'x' })
          : ok({ upserted: 0, deleted: 0, ...(handedOff ? { handedOff } : {}) }),
      );
    },
  } as unknown as SyncOfferDocuments;
  const reindex = {
    execute: (_context: unknown, input: unknown) => {
      requested.push(input);
      return Promise.resolve(ok({ requested: true }));
    },
  } as unknown as RequestOfferReindex;
  const all = namesIndexSubscriptions(sync, reindex);
  return { seen, requested, named: (name: string) => all.find((item) => item.name === name)! };
}

describe('search name subscriptions', () => {
  it('re-syncs the documents of a changed or moved category', async () => {
    const { seen, named } = subscriptions();
    await named(INDEX_ON_CATEGORY_CHANGED_SUBSCRIBER).handle(
      { payload: { categoryId: CATEGORY } } as never,
      delivery,
      context,
    );
    await named(INDEX_ON_CATEGORY_MOVED_SUBSCRIBER).handle(
      { payload: { categoryId: CATEGORY, checkedIds: [] } } as never,
      delivery,
      context,
    );

    expect(seen).toEqual([{ categoryId: CATEGORY }, { categoryId: CATEGORY }]);
  });

  it("re-syncs an approved seller's Offers once sellers shows the public store", async () => {
    const { seen, named } = subscriptions();
    await named(INDEX_ON_SELLER_APPROVED_SUBSCRIBER).handle(
      { payload: { sellerId: SELLER } } as never,
      delivery,
      context,
    );

    expect(seen).toEqual([{ sellerId: SELLER, publicStoreRequired: true }]);
  });

  it('re-syncs the Offers of a changed tag, and hands a tag on too many of them to the reindex', async () => {
    const small = subscriptions();
    const large = subscriptions(false, true);
    for (const { named } of [small, large]) {
      await named(INDEX_ON_TOPIC_CHANGED_SUBSCRIBER).handle(
        { payload: { topicId: TOPIC } } as never,
        delivery,
        context,
      );
    }

    expect(small.seen).toEqual([{ topicId: TOPIC }]);
    expect(small.requested).toEqual([]);
    expect(large.requested).toEqual([{ reason: 'scope-too-large' }]);
  });

  it('throws on a refusal, so the delivery is retried', async () => {
    const { named } = subscriptions(true);

    await expect(
      named(INDEX_ON_SELLER_APPROVED_SUBSCRIBER).handle(
        { payload: { sellerId: SELLER } } as never,
        delivery,
        context,
      ),
    ).rejects.toThrow('refused: x');
  });
});
