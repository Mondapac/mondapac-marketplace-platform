import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { OfferPostReviewReferral } from '../../../catalog';
import {
  REFER_PUBLISHED_OFFER_SUBSCRIBER,
  publishedOfferSubscriptions,
} from '../../presentation/subscribers/post-review-flag.subscriptions';
import type { PostReviewFlag } from '../ports/first-price-reference';
import { ReferPublishedOffer } from './refer-published-offer.use-case';

// The flags of first prices set before the seller's approval reach catalog's post-publication
// review list when the Offer is published: `pricing.refer-published-offer` and its subscription.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

const OFFER = '01990000-0000-7000-8000-0000000e0001' as Id<'Offer'>;
const SELLER = '01990000-0000-7000-8000-00000000c001' as Id<'Seller'>;
const PRODUCT = '01990000-0000-7000-8000-00000000d001';
const record = (n: number) => `01990000-0000-7000-8000-0000000f000${n}` as Id<'RegularPriceRecord'>;
const FLAGS: readonly PostReviewFlag[] = [
  { recordId: record(1), reason: 'no-reference' },
  { recordId: record(2), reason: 'reference-unavailable' },
];
const DELIVERY: EventDelivery = {
  eventId: '01990000-0000-7000-8000-000000000e01' as Id<'event'>,
  subscriber: REFER_PUBLISHED_OFFER_SUBSCRIBER,
  attempt: 1,
};
const INPUT = { delivery: DELIVERY, offerId: OFFER, sellerId: SELLER };

describe.each(TEST_MARKET_IDS)('pricing.refer-published-offer in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');

  function rig(flags = FLAGS, answers: readonly ('ok' | 'refused' | 'duplicate')[] = []) {
    const calls: { context: CallContext; referral: OfferPostReviewReferral }[] = [];
    const reads: unknown[] = [];
    const unitOfWork = new FakeUnitOfWork();
    const refer = new ReferPublishedOffer(gate, {
      unitOfWork,
      reference: {
        checks: {
          postReviewFlagsOf: (of, offerId) => {
            reads.push([of.marketId, offerId]);
            return Promise.resolve(flags);
          },
        },
      },
      catalog: {
        referOfferForPostReview: (context, referral) => {
          calls.push({ context, referral });
          return Promise.resolve(
            answers[calls.length - 1] === 'refused'
              ? { ok: false as const, error: { code: 'conflict.retry' } }
              : {
                  ok: true as const,
                  value: {
                    code:
                      answers[calls.length - 1] === 'duplicate'
                        ? 'post-review.duplicate'
                        : 'post-review.opened',
                  },
                },
          );
        },
      },
    });
    return { refer, calls, reads, unitOfWork };
  }

  it('hands every stored flag of the Offer to catalog, keyed on its record', async () => {
    const r = rig();
    expect(await r.refer.execute(system, INPUT)).toEqual({ ok: true, value: { flags: 2 } });
    expect(r.reads).toEqual([[code, OFFER]]);
    expect(r.unitOfWork.units.map((unit) => unit.options.readOnly)).toEqual([true]);
    const common = { offerId: OFFER, sellerId: SELLER };
    expect(r.calls).toEqual([
      {
        context: system,
        referral: { ...common, reason: 'price-no-reference', sourceRef: record(1) },
      },
      {
        context: system,
        referral: { ...common, reason: 'price-reference-unavailable', sourceRef: record(2) },
      },
    ]);
  });

  it('takes a flag catalog already has, and goes on with the next', async () => {
    const r = rig(FLAGS, ['duplicate', 'ok']);
    expect(await r.refer.execute(system, INPUT)).toEqual({ ok: true, value: { flags: 2 } });
    expect(r.calls).toHaveLength(2);
  });

  it('calls nobody for an Offer without a flag', async () => {
    const r = rig([]);
    expect(await r.refer.execute(system, INPUT)).toEqual({ ok: true, value: { flags: 0 } });
    expect(r.calls).toEqual([]);
  });

  it('stops at a refusal and answers it', async () => {
    const r = rig(FLAGS, ['refused']);
    expect(await r.refer.execute(system, INPUT)).toEqual({
      ok: false,
      error: { code: 'pricing.post-review.refused', catalogCode: 'conflict.retry' },
    });
    expect(r.calls).toHaveLength(1);
  });

  it('takes the system actor only', async () => {
    const r = rig();
    const admin = testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '01990000-0000-7000-8000-0000000a0001' as Id<'Account'>,
      sessionId: '01990000-0000-7000-8000-0000000b0001' as Id<'Session'>,
      sellerId: null,
    });
    expect(await r.refer.execute(testCallContext(market, admin), INPUT)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(r.reads).toEqual([]);
  });

  it('listens to the publication, and throws on a refusal so the delivery is retried', async () => {
    const event = { payload: { offerId: OFFER, productId: PRODUCT, sellerId: SELLER } };
    const good = rig();
    const [sub] = publishedOfferSubscriptions(good.refer);
    expect(sub!.name).toBe('pricing.refer-published-offer');
    expect(sub!.event.type).toBe('catalog.offer-published.v1');
    await expect(sub!.handle(event as never, DELIVERY, system as never)).resolves.toBeUndefined();
    expect(good.calls).toHaveLength(2);
    const [bad] = publishedOfferSubscriptions(rig(FLAGS, ['ok', 'refused']).refer);
    await expect(bad!.handle(event as never, DELIVERY, system as never)).rejects.toThrow(
      'pricing.refer-published-offer refused: pricing.post-review.refused',
    );
  });
});
