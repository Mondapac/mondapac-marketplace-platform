import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeIntentReader, FakeOrderingFacade } from '../../../../test/support/payments-fakes';
import {
  compareOrderCard,
  COMPARISON_DEADLINE_MS,
  MAX_COMPARED_PAYMENTS,
} from './card-comparison-flow';
import type { PaymentIntentSnapshot } from './ports/stripe-intent-reader';

// The card of a referred buyer's order against the referrer's own payments (marketing 3.2, R16).

const ORDER = '01990000-0000-7000-8000-000000000001';
const REFERRER = '01990000-0000-7000-8000-0000000000c1';

describe.each(['AU', 'ZZ'])('compareOrderCard in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system', 'card-0001-abcd');
  const cards = new Map<string, Partial<PaymentIntentSnapshot>>();
  let reader: FakeIntentReader;
  let ordering: FakeOrderingFacade;

  beforeEach(() => {
    cards.clear();
    reader = new FakeIntentReader();
    ordering = new FakeOrderingFacade();
    jest.spyOn(reader, 'readPaymentIntent').mockImplementation((ref) => {
      const card = cards.get(ref);
      return Promise.resolve(
        card === undefined
          ? err({ code: 'payment.provider-unavailable' as const })
          : ok({
              metadataOrderId: ref === 'pi_order' ? ORDER : null,
              metadataMarketId: code,
              cardFingerprint: null,
              cardIsWallet: false,
              ...card,
            } as PaymentIntentSnapshot),
      );
    });
  });

  const compare = (order: string | null, ...others: string[]) => {
    ordering.comparable.set(ORDER, { order, otherAccount: others });
    return compareOrderCard({ ordering, reader }, context, {
      orderId: ORDER,
      otherAccountId: REFERRER,
    });
  };

  it('finds one card in any payment of the other account, a wallet payment included', async () => {
    cards.set('pi_order', { cardFingerprint: 'fp_a', cardIsWallet: true });
    cards.set('pi_1', { cardFingerprint: 'fp_b' });
    cards.set('pi_2', { cardFingerprint: 'fp_a', cardIsWallet: true });
    expect(await compare('pi_order', 'pi_1', 'pi_2')).toEqual(ok('same'));
  });

  it('says different only when every card is known and none came through a wallet', async () => {
    cards.set('pi_order', { cardFingerprint: 'fp_a' });
    cards.set('pi_1', { cardFingerprint: 'fp_b' });
    expect(await compare('pi_order', 'pi_1')).toEqual(ok('different'));
    cards.set('pi_wallet', { cardFingerprint: 'fp_c', cardIsWallet: true });
    expect(await compare('pi_order', 'pi_1', 'pi_wallet')).toEqual(ok('unknown'));
    cards.set('pi_order', { cardFingerprint: 'fp_a', cardIsWallet: true });
    expect(await compare('pi_order', 'pi_1')).toEqual(ok('unknown'));
  });

  it('knows nothing without a payment, an answer of Stripe, or this Market and order', async () => {
    cards.set('pi_1', { cardFingerprint: 'fp_a' });
    expect(await compare(null, 'pi_1')).toEqual(ok('unknown'));
    expect(await compare('pi_order', 'pi_1')).toEqual(ok('unknown'));
    cards.set('pi_order', { cardFingerprint: 'fp_a', metadataOrderId: REFERRER });
    expect(await compare('pi_order', 'pi_1')).toEqual(ok('unknown'));
    cards.set('pi_order', { cardFingerprint: 'fp_a' });
    expect(await compare('pi_order')).toEqual(ok('unknown'));
    expect(await compare('pi_order', 'pi_gone')).toEqual(ok('unknown'));
    cards.set('pi_1', {
      cardFingerprint: 'fp_a',
      metadataMarketId: 'QQ',
    });
    expect(await compare('pi_order', 'pi_1')).toEqual(ok('unknown'));
  });

  it('gives up on a slow Stripe before the event handler runs out of time', async () => {
    jest.useFakeTimers();
    try {
      jest.spyOn(reader, 'readPaymentIntent').mockReturnValue(new Promise(() => undefined));
      const answer = compare('pi_order', 'pi_1');
      await jest.advanceTimersByTimeAsync(COMPARISON_DEADLINE_MS);
      expect(await answer).toEqual(ok('unknown'));
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops reading once the deadline has passed', async () => {
    jest.useFakeTimers();
    try {
      let answerFirst = () => undefined as void;
      const read = jest.spyOn(reader, 'readPaymentIntent').mockImplementation(
        () =>
          new Promise((resolve) => {
            answerFirst = () =>
              resolve(
                ok({
                  metadataOrderId: ORDER,
                  metadataMarketId: code,
                  cardFingerprint: 'fp_a',
                } as unknown as PaymentIntentSnapshot),
              );
          }),
      );
      const answer = compare('pi_order', 'pi_1');
      await jest.advanceTimersByTimeAsync(COMPARISON_DEADLINE_MS);
      expect(await answer).toEqual(ok('unknown'));
      answerFirst();
      await jest.advanceTimersByTimeAsync(0);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reads a bounded number of payments, and passes on what ordering refuses', async () => {
    cards.set('pi_order', { cardFingerprint: 'fp_a' });
    const read = jest.spyOn(reader, 'readPaymentIntent');
    await compare('pi_order', ...Array.from({ length: 20 }, (_, n) => `pi_${n}`));
    expect(read).toHaveBeenCalledTimes(1 + MAX_COMPARED_PAYMENTS);
    ordering.comparable.clear();
    expect(
      await compareOrderCard({ ordering, reader }, context, {
        orderId: ORDER,
        otherAccountId: REFERRER,
      }),
    ).toEqual(err({ code: 'ordering.order-not-found' }));
  });
});
