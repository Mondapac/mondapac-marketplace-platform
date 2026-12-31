import { describe, expect, it } from 'vitest';
import { payOrder } from '../src/checkout/actions.ts';
import { cardSetupOf, parseCardSetup, parseStripeMode } from '../src/storefront/config.ts';

const aud = (amount: number) => ({ amount, currency: 'AUD' });

/** A seller's delivery as the browser sends it. */
function choice(method: string, quoteId: string | null, total: number, window: unknown = null) {
  return { method, quoteId, window, total: aud(total) };
}

/** A Pay request for the sample cart, changed by `over`. */
function request(over: Record<string, unknown> = {}) {
  return {
    method: 'card',
    confirmationToken: null,
    address: { kind: 'saved', id: 'home' },
    lines: { brisket: 1, sourdough: 1 },
    delivery: {
      kedron: choice('instant', 'sample-kedron-instant', 1290),
      paddington: choice('pickup', null, 0),
    },
    discountCode: null,
    total: aud(5540 + 1290),
    ...over,
  };
}

describe('Pay (server action, sample ordering)', () => {
  it('places a sample order for the card', async () => {
    expect(await payOrder(request())).toEqual({
      kind: 'paid',
      reference: 'MP-20481',
      parts: {},
      orderId: null,
    });
  });

  it('says what changed before charging: a delivery price, then stock', async () => {
    const answer = await payOrder(
      request({
        delivery: { kedron: choice('instant', 'sample-kedron-instant', 990) },
      }),
    );
    expect(answer).toMatchObject({
      kind: 'price-changed',
      changes: [{ sellerId: 'kedron', was: aud(990), now: aud(1290) }],
    });
    // A method that is off at the seller cannot be paid for.
    expect(
      await payOrder(
        request({
          delivery: { paddington: choice('same_day', 'sample-paddington-same_day', 990) },
        }),
      ),
    ).toEqual({ kind: 'failed' });
  });

  it('answers failed for a Stripe token until ordering takes card payments', async () => {
    expect(await payOrder(request({ confirmationToken: 'ctoken_1Abc' }))).toEqual({
      kind: 'failed',
    });
  });

  it('refuses a request that is not one, charging nothing', async () => {
    for (const raw of [
      null,
      request({ method: 'paypal' }),
      // Stripe's hosted page is gone: the only method is the card on our page.
      request({ method: 'stripe' }),
      request({ method: 'stripe', confirmationToken: 'ctoken_1Abc' }),
      request({ confirmationToken: 'tok_visa' }),
      request({ address: { kind: 'saved', id: 'a b' } }),
      request({ lines: {} }),
      request({ lines: { brisket: 0 } }),
      request({ lines: { brisket: 1.5 } }),
      request({ lines: { brisket: 100 } }),
      request({ lines: ['brisket'] }),
      request({ lines: { nothing: 1 } }),
      request({ delivery: { kedron: choice('drone', 'q1', 1290) } }),
      request({ delivery: { kedron: choice('instant', null, 1290) } }),
      request({ delivery: { kedron: choice('instant', 'a b', 1290) } }),
      request({ delivery: { kedron: choice('pickup', 'q1', 0) } }),
      request({ delivery: { kedron: choice('instant', 'q1', 1290, { start: 'x', end: 'y' }) } }),
      request({ delivery: { kedron: choice('scheduled', 'q1', 790) } }),
      request({ delivery: { kedron: choice('scheduled', 'q1', 790, { start: 'x', end: 'y' }) } }),
      request({
        delivery: {
          kedron: { ...choice('instant', 'q1', 1290), total: { amount: 1290, currency: 'NZD' } },
        },
      }),
      request({ delivery: { kedron: { method: 'instant', quoteId: 'q1', window: null } } }),
      request({ total: { amount: -1, currency: 'AUD' } }),
      request({ total: { amount: 1, currency: 'aud' } }),
      request({ discountCode: '<b>' }),
      request({ lines: JSON.parse('{"__proto__": 1}') as unknown }),
      request({ lines: { constructor: 1 } }),
      request({ delivery: JSON.parse('{"__proto__": {"method": "pickup"}}') as unknown }),
      request({ delivery: { toString: choice('pickup', null, 0) } }),
    ])
      expect(await payOrder(raw)).toEqual({ kind: 'failed' });
  });
});

describe('card setup (STRIPE_TEST_PUBLISHABLE_KEY, STRIPE_PAYMENT_METHOD_CONFIGURATION)', () => {
  const PMC = 'pmc_1AbcCardsOnly';

  it('shows the sample without a key and Stripe with a test key and the API configuration', () => {
    expect(parseCardSetup(undefined, undefined)).toEqual({ kind: 'sample' });
    expect(parseCardSetup('  ', PMC)).toEqual({ kind: 'sample' });
    expect(parseCardSetup('pk_test_51AbcDEF', ` ${PMC} `)).toEqual({
      kind: 'stripe',
      publishableKey: 'pk_test_51AbcDEF',
      paymentMethodConfiguration: PMC,
    });
  });

  it("takes the API's keys over this site's own, and a key taken away there is off", () => {
    const own = parseCardSetup('pk_test_51Own000', PMC);
    const sample = parseCardSetup(undefined, undefined);
    const ok = (body: unknown) => ({ kind: 'ok' as const, body });
    const saved = {
      publishableKey: 'pk_test_51Saved0',
      paymentMethodConfiguration: 'pmc_Saved000',
    };
    expect(cardSetupOf(ok({ state: 'ready', ...saved }), own)).toEqual({
      kind: 'stripe',
      ...saved,
    });
    expect(cardSetupOf(ok({ state: 'unknown' }), own)).toBe(own);
    expect(cardSetupOf(ok({ state: 'unknown' }), sample)).toBe(sample);
    expect(cardSetupOf(ok({ state: 'off' }), own)).toEqual({ kind: 'off' });
    // A live key never reaches the buyer's browser, whatever the API says.
    for (const body of [
      { state: 'ready', ...saved, publishableKey: 'pk_live_51Saved0' },
      { state: 'ready', publishableKey: saved.publishableKey },
      { state: 'later' },
      null,
    ])
      expect(cardSetupOf(ok(body), own)).toEqual({ kind: 'off' });
  });

  it('shows no card fields while the API does not say which keys count', () => {
    const own = parseCardSetup('pk_test_51Own000', PMC);
    const sample = parseCardSetup(undefined, undefined);
    expect(cardSetupOf({ kind: 'failed' }, own)).toEqual({ kind: 'off' });
    expect(cardSetupOf({ kind: 'failed' }, sample)).toEqual({ kind: 'off' });
    expect(cardSetupOf({ kind: 'off' }, sample)).toBe(sample);
  });

  it('takes real cards only with STRIPE_MODE=live, and then no test key and no sample', () => {
    expect([undefined, '', 'test', ' live '].map(parseStripeMode)).toEqual([
      ...['test', 'test', 'test', 'live'],
    ]);
    expect(() => parseStripeMode('yes')).toThrow(/STRIPE_MODE/);
    const own = parseCardSetup('pk_live_51AbcDEF', PMC, 'live');
    expect(own).toMatchObject({ kind: 'stripe', publishableKey: 'pk_live_51AbcDEF' });
    expect(parseCardSetup(undefined, PMC, 'live')).toEqual({ kind: 'off' });
    expect(() => parseCardSetup('pk_test_51AbcDEF', PMC, 'live')).toThrow(/live-mode key/);
    const ready = (publishableKey: string) => ({
      kind: 'ok' as const,
      body: { state: 'ready', publishableKey, paymentMethodConfiguration: PMC },
    });
    expect(cardSetupOf(ready('pk_live_51Saved0'), own, 'live').kind).toBe('stripe');
    expect(cardSetupOf(ready('pk_test_51Saved0'), own, 'live')).toEqual({ kind: 'off' });
  });

  it('stops start-up on a live key or anything else in test mode', () => {
    for (const key of ['pk_live_51AbcDEF', 'sk_test_51AbcDEF', 'pk_test_', 'pk_test_51 Abc'])
      expect(() => parseCardSetup(key, PMC)).toThrow(/test-mode key/);
  });

  it('stops start-up on a key without the API configuration: Stripe would refuse every card', () => {
    for (const configuration of [undefined, '', '  ', 'pmc_', 'card', 'pm_1234567890', 'pmc_ab cd'])
      expect(() => parseCardSetup('pk_test_51AbcDEF', configuration)).toThrow(
        /STRIPE_PAYMENT_METHOD_CONFIGURATION/,
      );
  });
});
