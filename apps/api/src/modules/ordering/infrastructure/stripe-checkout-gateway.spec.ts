import { Temporal } from '@mondapac/shared-kernel';
import { StripeCheckoutGateway, type StripeFetch } from './stripe-checkout-gateway';

// The Stripe adapter with a fake `fetch`: the request it builds (manual capture, the card-only
// payment method configuration, one package per seller, the stored idempotency key), the failure it returns for each kind of
// answer, and that the secret key never reaches an error.

const KEY = 'sk_test_unit_secret_1234567890';
const PMC = 'pmc_unitCardsOnly12345';
const REQUEST = {
  orderId: '01990000-0000-7000-8000-0000000000aa',
  marketId: 'AU',
  currency: 'AUD',
  packages: [
    { label: 'MondaPac order, package 1', amount: 2099n },
    { label: 'MondaPac order, package 2', amount: 750n },
  ],
  successUrl: 'https://storefront.au.mondapac.test/checkout/success?order=x',
  cancelUrl: 'https://storefront.au.mondapac.test/checkout/cancelled?order=x',
  expiresAt: Temporal.Instant.from('2026-10-14T10:30:00Z'),
  idempotencyKey: 'checkout-01990000-0000-7000-8000-0000000000aa',
};

function fake(status: number, body: unknown = {}) {
  const calls: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: URLSearchParams;
  }[] = [];
  const fetchFn: StripeFetch = (url, init) => {
    calls.push({
      url,
      method: init.method,
      headers: init.headers,
      body: new URLSearchParams(init.body),
    });
    return Promise.resolve({ status, json: () => Promise.resolve(body) });
  };
  return { calls, fetchFn };
}

describe('StripeCheckoutGateway', () => {
  it('opens a manual-capture, card-only session with one line per seller package', async () => {
    const { calls, fetchFn } = fake(200, {
      id: 'cs_test_1',
      url: 'https://checkout.stripe.com/c/pay/cs_test_1',
    });
    const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

    const session = await gateway.createSession(REQUEST);

    expect(session).toEqual({
      ok: true,
      value: { sessionId: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' },
    });
    const [call] = calls;
    expect(call?.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(call?.headers).toMatchObject({
      Authorization: `Bearer ${KEY}`,
      'Idempotency-Key': REQUEST.idempotencyKey,
    });
    const form = call!.body;
    expect(form.get('mode')).toBe('payment');
    expect(form.get('payment_intent_data[capture_method]')).toBe('manual');
    // Stripe refuses payment_method_types now: the card-only configuration names the methods.
    expect(form.get('payment_method_configuration')).toBe(PMC);
    expect(form.get('payment_method_types[0]')).toBeNull();
    expect(form.get('client_reference_id')).toBe(REQUEST.orderId);
    expect(form.get('expires_at')).toBe(String(Date.parse('2026-10-14T10:30:00Z') / 1000));
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('2099');
    expect(form.get('line_items[1][price_data][unit_amount]')).toBe('750');
    expect(form.get('line_items[0][price_data][currency]')).toBe('aud');
    expect(form.get('success_url')).toBe(REQUEST.successUrl);
    expect(form.toString()).not.toContain(KEY);
  });

  it('captures and voids with the given key, and does nothing for a malformed id', async () => {
    const { calls, fetchFn } = fake(200, { id: 'pi_test_1' });
    const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

    expect(await gateway.capture('pi_test_1', 'capture-1')).toEqual({ ok: true, value: true });
    expect(await gateway.voidAuthorisation('pi_test_1', 'void-1')).toEqual({
      ok: true,
      value: true,
    });
    expect(calls.map((c) => [c.url, c.headers['Idempotency-Key']])).toEqual([
      ['https://api.stripe.com/v1/payment_intents/pi_test_1/capture', 'capture-1'],
      ['https://api.stripe.com/v1/payment_intents/pi_test_1/cancel', 'void-1'],
    ]);
    expect(await gateway.capture('../pi', 'k')).toEqual({
      ok: false,
      error: { code: 'payment.provider-rejected' },
    });
    expect(calls).toHaveLength(2);
  });

  describe('paymentIntentState (BUG-045)', () => {
    it.each([
      ['requires_payment_method', 'unpaid'],
      ['requires_confirmation', 'unpaid'],
      ['requires_action', 'unpaid'],
      ['canceled', 'cancelled'],
      ['requires_capture', 'money-moving'],
      ['processing', 'money-moving'],
      ['succeeded', 'money-moving'],
      // A state Stripe adds later is never treated as safe to cancel.
      ['some_new_state', 'money-moving'],
    ])('reads %s as %s with one GET and no idempotency key', async (status, state) => {
      const { calls, fetchFn } = fake(200, { object: 'payment_intent', id: 'pi_test_1', status });
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

      expect(await gateway.paymentIntentState('pi_test_1')).toEqual({ ok: true, value: state });
      expect(calls.map((c) => [c.method, c.url, c.headers['Idempotency-Key']])).toEqual([
        ['GET', 'https://api.stripe.com/v1/payment_intents/pi_test_1', undefined],
      ]);
    });

    it('refuses a malformed id without a call', async () => {
      const { calls, fetchFn } = fake(200, {});
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);
      expect(await gateway.paymentIntentState('../pi_1')).toEqual({
        ok: false,
        error: { code: 'payment.provider-rejected' },
      });
      expect(calls).toEqual([]);
    });

    it.each([
      [
        'another object',
        200,
        { object: 'refund', id: 'pi_test_1', status: 'canceled' },
        'unavailable',
      ],
      [
        'another id',
        200,
        { object: 'payment_intent', id: 'pi_other', status: 'canceled' },
        'unavailable',
      ],
      ['a server error', 500, {}, 'unavailable'],
      ['an unknown intent', 404, { error: { type: 'invalid_request_error' } }, 'rejected'],
    ])('answers %s as a failure, never as a state', async (_label, status, body, code) => {
      const { fetchFn } = fake(status, body);
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);
      expect(await gateway.paymentIntentState('pi_test_1')).toEqual({
        ok: false,
        error: { code: `payment.provider-${code}` },
      });
    });
  });

  describe('checkoutSessionState (BUG-056)', () => {
    const ORDER = REQUEST.orderId;
    const session = (overrides: Record<string, unknown> = {}) => ({
      object: 'checkout.session',
      id: 'cs_test_1',
      livemode: false,
      status: 'complete',
      client_reference_id: ORDER,
      metadata: { order_id: ORDER, market_id: 'AU' },
      payment_intent: {
        object: 'payment_intent',
        id: 'pi_test_1',
        status: 'requires_capture',
        currency: 'aud',
        amount_capturable: 2849,
        amount_received: 0,
      },
      ...overrides,
    });

    it('reads the session with its PaymentIntent in one GET and no idempotency key', async () => {
      const { calls, fetchFn } = fake(200, session());
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

      expect(await gateway.checkoutSessionState('cs_test_1')).toEqual({
        ok: true,
        value: {
          status: 'complete',
          livemode: false,
          orderId: ORDER,
          intent: { id: 'pi_test_1', state: 'money-moving', heldAmount: 2849n, currency: 'aud' },
        },
      });
      expect(calls.map((c) => [c.method, c.url, c.headers['Idempotency-Key']])).toEqual([
        [
          'GET',
          'https://api.stripe.com/v1/checkout/sessions/cs_test_1?expand[]=payment_intent',
          undefined,
        ],
      ]);
    });

    it('answers what was received for a captured intent, and no amount while it is processing', async () => {
      const captured = fake(
        200,
        session({
          payment_intent: {
            object: 'payment_intent',
            id: 'pi_test_1',
            status: 'succeeded',
            currency: 'aud',
            amount_capturable: 0,
            amount_received: 2849,
          },
        }),
      );
      const read = await new StripeCheckoutGateway(KEY, PMC, captured.fetchFn).checkoutSessionState(
        'cs_test_1',
      );
      expect(read.ok && read.value.intent?.heldAmount).toBe(2849n);

      const processing = fake(
        200,
        session({
          payment_intent: {
            object: 'payment_intent',
            id: 'pi_test_1',
            status: 'processing',
            currency: 'aud',
            amount_capturable: 0,
            amount_received: 0,
          },
        }),
      );
      const moving = await new StripeCheckoutGateway(
        KEY,
        PMC,
        processing.fetchFn,
      ).checkoutSessionState('cs_test_1');
      expect(moving.ok && moving.value.intent).toEqual({
        id: 'pi_test_1',
        state: 'money-moving',
        heldAmount: null,
        currency: 'aud',
      });
    });

    it('reads an expired session without a PaymentIntent', async () => {
      const { fetchFn } = fake(200, session({ status: 'expired', payment_intent: null }));
      const read = await new StripeCheckoutGateway(KEY, PMC, fetchFn).checkoutSessionState(
        'cs_test_1',
      );
      expect(read).toEqual({
        ok: true,
        value: { status: 'expired', livemode: false, orderId: ORDER, intent: null },
      });
    });

    it('names no order when the two order references disagree', async () => {
      const { fetchFn } = fake(200, session({ client_reference_id: 'another-order' }));
      const read = await new StripeCheckoutGateway(KEY, PMC, fetchFn).checkoutSessionState(
        'cs_test_1',
      );
      expect(read.ok && read.value.orderId).toBeNull();
    });

    it('refuses a malformed id without a call', async () => {
      const { calls, fetchFn } = fake(200, session());
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);
      expect(await gateway.checkoutSessionState('../cs_1')).toEqual({
        ok: false,
        error: { code: 'payment.provider-rejected' },
      });
      expect(calls).toEqual([]);
    });

    it.each([
      ['another object', 200, session({ object: 'payment_intent' }), 'unavailable'],
      ['another id', 200, session({ id: 'cs_test_other' }), 'unavailable'],
      ['a status Stripe adds later', 200, session({ status: 'some_new_state' }), 'unavailable'],
      [
        'a malformed PaymentIntent',
        200,
        session({ payment_intent: { object: 'payment_intent', id: 'x', currency: 'aud' } }),
        'unavailable',
      ],
      ['an unexpanded PaymentIntent', 200, session({ payment_intent: 'pi_test_1' }), 'unavailable'],
      ['a server error', 500, {}, 'unavailable'],
      ['an unknown session', 404, { error: { type: 'invalid_request_error' } }, 'rejected'],
    ])('answers %s as a failure, never as a state', async (_label, status, body, code) => {
      const { fetchFn } = fake(status, body);
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);
      expect(await gateway.checkoutSessionState('cs_test_1')).toEqual({
        ok: false,
        error: { code: `payment.provider-${code}` },
      });
    });
  });

  it.each([
    [500, 'payment.provider-unavailable'],
    [429, 'payment.provider-unavailable'],
    [409, 'payment.provider-unavailable'],
    [400, 'payment.provider-rejected'],
    [402, 'payment.provider-rejected'],
  ])('maps a %i answer to %s without echoing the key or the body', async (status, code) => {
    const { fetchFn } = fake(status, { error: { message: `bad ${KEY}` } });
    const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

    const result = await gateway.createSession(REQUEST);

    expect(result).toEqual({ ok: false, error: { code } });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('treats a network error, a timeout and a session without an https url as unavailable', async () => {
    const boom = new StripeCheckoutGateway(KEY, PMC, () =>
      Promise.reject(new Error(`down ${KEY}`)),
    );
    expect(await boom.createSession(REQUEST)).toEqual({
      ok: false,
      error: { code: 'payment.provider-unavailable' },
    });

    const slow = new StripeCheckoutGateway(
      KEY,
      PMC,
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
      5,
    );
    expect(await slow.createSession(REQUEST)).toEqual({
      ok: false,
      error: { code: 'payment.provider-unavailable' },
    });

    const odd = new StripeCheckoutGateway(
      KEY,
      PMC,
      fake(200, { id: 'cs_test_1', url: 'http://x' }).fetchFn,
    );
    expect(await odd.createSession(REQUEST)).toEqual({
      ok: false,
      error: { code: 'payment.provider-unavailable' },
    });
  });

  it('opens no session without the card-only payment method configuration (fail closed)', async () => {
    const { calls, fetchFn } = fake(200, { id: 'cs_test_1', url: 'https://x' });
    const gateway = new StripeCheckoutGateway(KEY, null, fetchFn);

    expect(await gateway.createSession(REQUEST)).toEqual({
      ok: false,
      error: { code: 'payment.provider-unavailable' },
    });
    expect(calls).toHaveLength(0);
  });

  it.each(['', 'pmc_', 'card', 'pm_1234567890'])(
    'treats %j as no configuration: no session (Stripe would use the account default)',
    async (value) => {
      const { calls, fetchFn } = fake(200, { id: 'cs_test_1', url: 'https://x' });
      const gateway = new StripeCheckoutGateway(KEY, value, fetchFn);

      expect(await gateway.createSession(REQUEST)).toEqual({
        ok: false,
        error: { code: 'payment.provider-unavailable' },
      });
      expect(calls).toHaveLength(0);
    },
  );

  it('sends nothing without a key (fail closed)', async () => {
    const { calls, fetchFn } = fake(200, { id: 'cs_test_1', url: 'https://x' });
    const gateway = new StripeCheckoutGateway(null, PMC, fetchFn);

    expect(await gateway.createSession(REQUEST)).toEqual({
      ok: false,
      error: { code: 'payment.provider-unavailable' },
    });
    await gateway.expireSession('cs_test_1');
    expect(calls).toEqual([]);
  });

  it('expires a session best effort and ignores a malformed id', async () => {
    const { calls, fetchFn } = fake(200, {});
    const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

    await gateway.expireSession('cs_test_1');
    await gateway.expireSession('cs_test_1/../../x');

    expect(calls.map((c) => c.url)).toEqual([
      'https://api.stripe.com/v1/checkout/sessions/cs_test_1/expire',
    ]);
  });
  describe('refund', () => {
    const REFUND = {
      paymentIntentId: 'pi_test_1',
      amount: 550n,
      orderId: REQUEST.orderId,
      refundId: '01990000-0000-7000-8000-0000000000bb',
      marketId: 'AU',
      idempotencyKey: 'refund-01990000-0000-7000-8000-0000000000bb',
    };

    it('refunds part of the PaymentIntent with the stored key and answers the refund id', async () => {
      const { calls, fetchFn } = fake(200, { id: 're_test_1', status: 'succeeded' });
      const answer = await new StripeCheckoutGateway(KEY, PMC, fetchFn).refund(REFUND);

      expect(answer).toEqual({ ok: true, value: { refundId: 're_test_1', status: 'succeeded' } });
      expect(calls[0]?.url).toBe('https://api.stripe.com/v1/refunds');
      expect(calls[0]?.headers['Idempotency-Key']).toBe(REFUND.idempotencyKey);
      expect(calls[0]?.body.get('payment_intent')).toBe('pi_test_1');
      expect(calls[0]?.body.get('amount')).toBe('550');
      expect(calls[0]?.body.get('metadata[refund_id]')).toBe(REFUND.refundId);
    });

    it.each([
      ['succeeded', 'succeeded'],
      ['pending', 'pending'],
      ['requires_action', 'pending'],
      ['failed', 'failed'],
      ['canceled', 'failed'],
    ] as const)(
      'answers a Stripe refund %s as %s: only succeeded is money back',
      async (stripe, status) => {
        const { fetchFn } = fake(200, { id: 're_test_2', status: stripe });
        expect(await new StripeCheckoutGateway(KEY, PMC, fetchFn).refund(REFUND)).toEqual({
          ok: true,
          value: { refundId: 're_test_2', status },
        });
      },
    );

    it('treats an unknown status or a missing refund id as no answer', async () => {
      for (const body of [{ id: 're_test_2', status: 'weird' }, { status: 'succeeded' }]) {
        expect(
          await new StripeCheckoutGateway(KEY, PMC, fake(200, body).fetchFn).refund(REFUND),
        ).toEqual({ ok: false, error: { code: 'payment.provider-unavailable' } });
      }
    });

    it('reads a refund back by its id with a GET, test mode only', async () => {
      const { calls, fetchFn } = fake(200, { id: 're_test_9', status: 'succeeded' });
      expect(await new StripeCheckoutGateway(KEY, PMC, fetchFn).refundStatus('re_test_9')).toEqual({
        ok: true,
        value: { refundId: 're_test_9', status: 'succeeded' },
      });
      expect(calls.map((c) => [c.method, c.url])).toEqual([
        ['GET', 'https://api.stripe.com/v1/refunds/re_test_9'],
      ]);
      const other = fake(200, { id: 're_test_other', status: 'succeeded' });
      expect(
        (await new StripeCheckoutGateway(KEY, PMC, other.fetchFn).refundStatus('re_test_9')).ok,
      ).toBe(false);
      // A refund Stripe already made: no refusal may read as `failed` (Hassan M1-R).
      for (const [key, id] of [
        ['sk_live_real_money_1234567890', 're_test_9'],
        [KEY, '../charges'],
      ] as const) {
        const none = fake(200, { id, status: 'succeeded' });
        expect(await new StripeCheckoutGateway(key, PMC, none.fetchFn).refundStatus(id)).toEqual({
          ok: false,
          error: { code: 'payment.provider-unavailable' },
        });
        expect(none.calls).toHaveLength(0);
      }
      for (const status of [401, 404]) {
        expect(
          await new StripeCheckoutGateway(KEY, PMC, fake(status).fetchFn).refundStatus('re_test_9'),
        ).toEqual({ ok: false, error: { code: 'payment.provider-unavailable' } });
      }
    });

    it('refuses a live key, a missing key and a bad PaymentIntent without calling Stripe', async () => {
      for (const [key, request] of [
        ['sk_live_real_money_1234567890', REFUND],
        [null, REFUND],
        [KEY, { ...REFUND, paymentIntentId: 'not-an-intent' }],
        [KEY, { ...REFUND, amount: 0n }],
      ] as const) {
        const { calls, fetchFn } = fake(200, { id: 're_test_1', status: 'succeeded' });
        const answer = await new StripeCheckoutGateway(key, PMC, fetchFn).refund(request);
        expect(answer).toEqual({ ok: false, error: { code: 'payment.provider-rejected' } });
        expect(calls).toHaveLength(0);
      }
    });

    it('answers unavailable on a server error and rejected on a client error', async () => {
      expect((await new StripeCheckoutGateway(KEY, PMC, fake(500).fetchFn).refund(REFUND)).ok).toBe(
        false,
      );
      expect(await new StripeCheckoutGateway(KEY, PMC, fake(503).fetchFn).refund(REFUND)).toEqual({
        ok: false,
        error: { code: 'payment.provider-unavailable' },
      });
      expect(await new StripeCheckoutGateway(KEY, PMC, fake(400).fetchFn).refund(REFUND)).toEqual({
        ok: false,
        error: { code: 'payment.provider-rejected' },
      });
    });
  });
});
