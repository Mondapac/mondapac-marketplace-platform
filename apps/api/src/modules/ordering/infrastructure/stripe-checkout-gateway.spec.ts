import { StripeCheckoutGateway, type StripeFetch } from './stripe-checkout-gateway';

// The Stripe adapter with a fake `fetch`: the PaymentIntent calls it builds (capture, void, the
// state read, refunds) with the stored idempotency key, the failure it returns for each kind of
// answer, and that the secret key never reaches an error. The card payment itself is in
// stripe-card-payment.spec.ts.

const KEY = 'sk_test_unit_secret_1234567890';
const PMC = 'pmc_unitCardsOnly12345';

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
      // A state Stripe adds later is never treated as safe to cancel.
      ['some_new_state', 'money-moving'],
    ])('reads %s as %s with one GET and no idempotency key', async (status, state) => {
      const { calls, fetchFn } = fake(200, { object: 'payment_intent', id: 'pi_test_1', status });
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

      expect(await gateway.paymentIntentState('pi_test_1')).toEqual({ ok: true, value: state });
      expect(calls.map((c) => [c.method, c.url, c.headers['Idempotency-Key']])).toEqual([
        [
          'GET',
          'https://api.stripe.com/v1/payment_intents/pi_test_1?expand[]=latest_charge',
          undefined,
        ],
      ]);
    });

    const charge = (over: Record<string, unknown> = {}) => ({
      object: 'charge',
      amount_refunded: 0,
      disputed: false,
      ...over,
    });
    const succeeded = (latest: unknown, received: unknown = 1000) => ({
      object: 'payment_intent',
      id: 'pi_test_1',
      status: 'succeeded',
      currency: 'aud',
      amount_received: received,
      latest_charge: latest,
    });

    it.each([
      ['all of it is still here', charge(), 'taken'],
      ['all of it was given back', charge({ amount_refunded: 1000 }), 'returned'],
      ['a part was given back', charge({ amount_refunded: 1 }), 'part-returned'],
      [
        'it was disputed and given back',
        charge({ disputed: true, amount_refunded: 1000 }),
        'returned',
      ],
    ])('reads money that was taken when %s', async (_label, latest, state) => {
      const { fetchFn } = fake(200, succeeded(latest));
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);
      expect(await gateway.paymentIntentState('pi_test_1')).toEqual({ ok: true, value: state });
    });

    /** A disputed payment: the PaymentIntent, then the list of its disputes. */
    const disputed = async (list: unknown, refunded = 0, status = 200) => {
      const urls: string[] = [];
      const gateway = new StripeCheckoutGateway(KEY, PMC, (url, { method }) => {
        urls.push(`${method} ${url}`);
        const intent = urls.length === 1;
        const body = intent
          ? succeeded(charge({ disputed: true, amount_refunded: refunded }))
          : list;
        return Promise.resolve({
          status: intent ? 200 : status,
          json: () => Promise.resolve(body),
        });
      });
      return { state: await gateway.paymentIntentState('pi_test_1'), urls };
    };
    const dispute = (over: Record<string, unknown> = {}) => ({
      object: 'dispute',
      payment_intent: 'pi_test_1',
      status: 'lost',
      amount: 1000,
      currency: 'aud',
      ...over,
    });
    const listOf = (...data: unknown[]) => ({ object: 'list', has_more: false, data });

    it.each([
      ['the buyer won all of it', listOf(dispute()), 0, 'returned'],
      [
        'two lost disputes make all of it',
        listOf(dispute({ amount: 400 }), dispute({ amount: 600 })),
        0,
        'returned',
      ],
      [
        'a refund and a lost dispute make all of it',
        listOf(dispute({ amount: 700 })),
        300,
        'returned',
      ],
      [
        'one was won, a later one lost',
        listOf(dispute({ status: 'won' }), dispute()),
        0,
        'returned',
      ],
      ['a part of it was lost', listOf(dispute({ amount: 999 })), 0, 'part-returned'],
      [
        'the bank has not decided',
        listOf(dispute({ status: 'needs_response' })),
        0,
        'part-returned',
      ],
      [
        'one is lost and one is open',
        listOf(dispute(), dispute({ status: 'under_review' })),
        0,
        'part-returned',
      ],
      ['Stripe adds a status', listOf(dispute({ status: 'new_status' })), 0, 'part-returned'],
      ['we won it', listOf(dispute({ status: 'won' })), 0, 'part-returned'],
      ['the list is empty', listOf(), 0, 'part-returned'],
      ['the list is cut off', { ...listOf(dispute()), has_more: true }, 0, 'part-returned'],
      [
        'it is of another payment',
        listOf(dispute({ payment_intent: 'pi_other' })),
        0,
        'part-returned',
      ],
      ['it is in another currency', listOf(dispute({ currency: 'jpy' })), 0, 'part-returned'],
      ['it has no amount', listOf(dispute({ amount: null })), 0, 'part-returned'],
      ['the answer is no list', { object: 'dispute' }, 0, 'part-returned'],
    ])('reads a disputed payment when %s', async (_label, list, refunded, state) => {
      const { state: read, urls } = await disputed(list, refunded);
      expect(read).toEqual({ ok: true, value: state });
      expect(urls[1]).toBe(
        'GET https://api.stripe.com/v1/disputes?payment_intent=pi_test_1&limit=100',
      );
    });

    it('does not guess when the disputes cannot be read', async () => {
      expect((await disputed({}, 0, 500)).state).toEqual({
        ok: false,
        error: { code: 'payment.provider-unavailable' },
      });
    });

    it.each([
      ['no charge', succeeded(null)],
      ['a charge that was not expanded', succeeded('ch_test_1')],
      ['another object', succeeded(charge({ object: 'refund' }))],
      ['no refunded amount', succeeded(charge({ amount_refunded: undefined }))],
      ['no dispute flag', succeeded(charge({ disputed: null }))],
      ['no received amount', { ...succeeded(charge()), amount_received: null }],
      ['nothing received', succeeded(charge(), 0)],
    ])('never reads money as taken from an answer with %s', async (_label, body) => {
      const { fetchFn } = fake(200, body);
      const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);
      expect(await gateway.paymentIntentState('pi_test_1')).toEqual({
        ok: false,
        error: { code: 'payment.provider-unavailable' },
      });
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

  it.each([
    [500, 'payment.provider-unavailable'],
    [429, 'payment.provider-unavailable'],
    [409, 'payment.provider-unavailable'],
    [400, 'payment.provider-rejected'],
    [402, 'payment.provider-rejected'],
  ])('maps a %i answer to %s without echoing the key or the body', async (status, code) => {
    const { fetchFn } = fake(status, { error: { message: `bad ${KEY}` } });
    const gateway = new StripeCheckoutGateway(KEY, PMC, fetchFn);

    const result = await gateway.capture('pi_test_1', 'capture-1');

    expect(result).toEqual({ ok: false, error: { code } });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('treats a network error, a timeout and an answer that is no object as unavailable', async () => {
    const boom = new StripeCheckoutGateway(KEY, PMC, () =>
      Promise.reject(new Error(`down ${KEY}`)),
    );
    expect(await boom.capture('pi_test_1', 'capture-1')).toEqual({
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
    expect(await slow.capture('pi_test_1', 'capture-1')).toEqual({
      ok: false,
      error: { code: 'payment.provider-unavailable' },
    });

    const odd = new StripeCheckoutGateway(KEY, PMC, fake(200, ['not', 'an', 'object']).fetchFn);
    expect(await odd.capture('pi_test_1', 'capture-1')).toEqual({
      ok: false,
      error: { code: 'payment.provider-unavailable' },
    });
  });

  it('sends nothing without a key (fail closed)', async () => {
    const { calls, fetchFn } = fake(200, { id: 'pi_test_1' });
    const gateway = new StripeCheckoutGateway(null, PMC, fetchFn);

    for (const answer of [
      await gateway.capture('pi_test_1', 'capture-1'),
      await gateway.voidAuthorisation('pi_test_1', 'void-1'),
      await gateway.paymentIntentState('pi_test_1'),
    ]) {
      expect(answer).toEqual({ ok: false, error: { code: 'payment.provider-unavailable' } });
    }
    expect(calls).toEqual([]);
  });

  describe('refund', () => {
    const REFUND = {
      paymentIntentId: 'pi_test_1',
      amount: 550n,
      orderId: '01990000-0000-7000-8000-0000000000aa',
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

    it('waits, and never refuses for good, without a key or with one Stripe no longer takes', async () => {
      const wait = { ok: false, error: { code: 'payment.provider-unavailable' } };
      const none = fake(200, { id: 're_test_1', status: 'succeeded' });
      expect(await new StripeCheckoutGateway(null, PMC, none.fetchFn).refund(REFUND)).toEqual(wait);
      expect(none.calls).toHaveLength(0);
      for (const status of [401, 403]) {
        const gateway = new StripeCheckoutGateway(KEY, PMC, fake(status).fetchFn);
        expect(await gateway.refund(REFUND)).toEqual(wait);
        expect(await gateway.readConfirmationToken('ctoken_test_1')).toEqual(wait);
      }
    });

    it('refuses a live key and a bad PaymentIntent without calling Stripe', async () => {
      for (const [key, request] of [
        ['sk_live_real_money_1234567890', REFUND],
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
