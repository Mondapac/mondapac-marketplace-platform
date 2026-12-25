import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetCsrfToken, payByCard, readCheckoutSummary } from '../src/account/customer-api.ts';

const ORDER = '0b6f2a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b';
const ADDRESS = '7d1e2f3a-4b5c-4d6e-8f7a-9b0c1d2e3f4a';
const order = { addressId: ADDRESS, deliveryMethods: { s1: { method: 'pickup' as const } } };

const calls: { path: string; method: string; headers: Record<string, string>; body: unknown }[] =
  [];

function answerWith(status: number, json: unknown, headers: Record<string, string> = {}) {
  calls.length = 0;
  forgetCsrfToken();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({
        path: url,
        method: init?.method ?? 'GET',
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      const session = url.endsWith('identity/customer/session');
      return Promise.resolve(
        new Response(JSON.stringify(session ? { email: 'e', csrfToken: 'tok' } : json), {
          status: session ? 200 : status,
          headers: { 'content-type': 'application/json', ...(session ? {} : headers) },
        }),
      );
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('checkout and Pay through the relay', () => {
  it('posts the order with the token and the seen total as minor-unit digits, with the CSRF token', async () => {
    answerWith(200, { orderId: ORDER, status: 'authorised', clientSecret: null });
    const result = await payByCard(order, 'ctoken_1', { amount: 5490, currency: 'AUD' });
    expect(result).toEqual({
      kind: 'ok',
      value: { orderId: ORDER, status: 'authorised', clientSecret: null },
    });
    const sent = calls.find((c) => c.path === '/api/orders/pay')!;
    expect(sent.method).toBe('POST');
    expect(sent.headers['x-csrf-token']).toBe('tok');
    expect(sent.body).toEqual({
      ...order,
      confirmationToken: 'ctoken_1',
      expectedTotal: { amount: '5490', currency: 'AUD' },
    });
  });

  it('names the store credit the buyer saw, and sends no token when it pays the whole order', async () => {
    answerWith(200, { orderId: ORDER, status: 'authorised', clientSecret: null });
    const aud = (amount: number) => ({ amount, currency: 'AUD' });
    await payByCard(order, 'ctoken_1', aud(5490), aud(1000));
    await payByCard(order, null, aud(5490), aud(5490));
    const [mixed, whole] = calls.filter((c) => c.path === '/api/orders/pay');
    expect(mixed!.body).toEqual({
      ...order,
      confirmationToken: 'ctoken_1',
      expectedTotal: { amount: '5490', currency: 'AUD' },
      useCredit: true,
      expectedCredit: { amount: '1000', currency: 'AUD' },
    });
    expect(whole!.body).toEqual({
      ...order,
      expectedTotal: { amount: '5490', currency: 'AUD' },
      useCredit: true,
      expectedCredit: { amount: '5490', currency: 'AUD' },
    });
    expect(await payByCard(order, null, aud(5490), aud(0.5))).toEqual({ kind: 'failed' });
  });

  it('reads the store credit of a summary only when its figures add up', async () => {
    const aud = (amount: string) => ({ amount, currency: 'AUD' });
    const credit = {
      available: aud('5000'),
      usable: aud('1500'),
      cardAmount: aud('2000'),
      held: aud('0'),
      confirmation: 'not-needed',
      lockedUntil: null,
    };
    const read = async (over: object | null) => {
      answerWith(200, {
        items: aud('3500'),
        itemDiscount: aud('0'),
        delivery: aud('0'),
        deliveryDiscount: aud('0'),
        tax: aud('0'),
        total: aud('3500'),
        credit: over === null ? null : { ...credit, ...over },
      });
      const answer = await readCheckoutSummary(order);
      return answer.kind === 'ok' ? answer.value.credit : undefined;
    };
    expect(await read({})).toEqual({
      available: { amount: 5000, currency: 'AUD' },
      usable: { amount: 1500, currency: 'AUD' },
      cardAmount: { amount: 2000, currency: 'AUD' },
      held: { amount: 0, currency: 'AUD' },
      needsConfirmation: false,
      lockedUntil: null,
    });
    expect((await read({ confirmation: 'needed' }))?.needsConfirmation).toBe(true);
    expect((await read({ confirmation: undefined }))?.needsConfirmation).toBe(true);
    for (const wrong of [
      null,
      { cardAmount: aud('1999') },
      { available: aud('1000') },
      { usable: { amount: '1500', currency: 'NZD' } },
      { lockedUntil: 'soon' },
      { held: undefined },
    ])
      expect(await read(wrong)).toBeNull();
  });

  it('keeps the secret of a bank check, and never reads an accepted Pay it does not know as failed', async () => {
    answerWith(200, { orderId: ORDER, status: 'requires-action', clientSecret: 'pi_s' });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toEqual({
      kind: 'ok',
      value: { orderId: ORDER, status: 'requires-action', clientSecret: 'pi_s' },
    });
    // The API took the payment but its answer cannot be read: the card may be charged (BUG-041).
    answerWith(200, { orderId: ORDER, status: 'captured', clientSecret: null });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'payment.outcome-unknown',
    });
    answerWith(200, { orderId: 'x', status: 'authorised', clientSecret: null });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'payment.outcome-unknown',
    });
    // A route that charges nothing (the summary): an answer it does not know stays failed.
    answerWith(200, { orderId: 'x' });
    expect((await readCheckoutSummary(order)).kind).toBe('failed');
  });

  it('says the outcome is not known when Pay got no answer, or the relay could not hear one (BUG-041)', async () => {
    answerWith(504, { statusCode: 504, code: 'payment.outcome-unknown' });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'payment.outcome-unknown',
    });

    forgetCsrfToken();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.endsWith('identity/customer/session')
          ? Promise.resolve(
              new Response(JSON.stringify({ email: 'e', csrfToken: 'tok' }), { status: 200 }),
            )
          : Promise.reject(new TypeError('network')),
      ),
    );
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'payment.outcome-unknown',
    });
    // Any other route that got no answer is still `failed`.
    expect((await readCheckoutSummary(order)).kind).toBe('failed');
  });

  it('gives the refusal of a second Pay while the first may still be running, with its wait', async () => {
    answerWith(
      409,
      { statusCode: 409, code: 'ordering.payment-in-progress' },
      { 'retry-after': '40' },
    );
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'ordering.payment-in-progress',
      details: { retryAfterSeconds: 40 },
    });
  });

  it('reads every server error on Pay as an outcome not known, never as nothing charged', async () => {
    for (const [status, code] of [
      [500, 'internal'],
      [502, ''],
      [503, 'ordering.payment-unavailable'],
      // Deliberate: even a refusal made before any charge reads as "being confirmed".
      [503, 'ordering.check-unavailable'],
      [504, ''],
    ] as const) {
      answerWith(status, code === '' ? {} : { statusCode: status, code });
      expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
        kind: 'invalid',
        code: 'payment.outcome-unknown',
      });
    }
    // The summary moves no money: its server errors stay `failed`.
    answerWith(500, { statusCode: 500, code: 'internal' });
    expect((await readCheckoutSummary(order)).kind).toBe('failed');
  });

  it('sends no Pay from a browser that knows it is offline, but a connection lost while waiting is unknown', async () => {
    answerWith(200, {});
    vi.stubGlobal('navigator', { onLine: false });
    expect((await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).kind).toBe(
      'failed',
    );
    expect(calls.find((c) => c.path === '/api/orders/pay')).toBeUndefined();

    // Sent while online; the signal is lost during the wait.
    const online = { onLine: true };
    vi.stubGlobal('navigator', online);
    forgetCsrfToken();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.endsWith('identity/customer/session'))
          return Promise.resolve(
            new Response(JSON.stringify({ email: 'e', csrfToken: 'tok' }), { status: 200 }),
          );
        online.onLine = false;
        return Promise.reject(new TypeError('network lost'));
      }),
    );
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'payment.outcome-unknown',
    });
  });

  it('gives the refusal and its details for a declined card (402) and a change (409)', async () => {
    answerWith(402, { statusCode: 402, code: 'ordering.card-declined' });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'ordering.card-declined',
    });
    answerWith(409, {
      statusCode: 409,
      code: 'ordering.price-changed',
      details: { total: { amount: '7', currency: 'AUD' } },
    });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toMatchObject({
      kind: 'invalid',
      code: 'ordering.price-changed',
      details: { total: { amount: '7', currency: 'AUD' } },
    });
  });

  it("reads a throttle's wait from Retry-After when the body does not carry it", async () => {
    answerWith(429, { statusCode: 429, code: 'request.throttled' }, { 'retry-after': '120' });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toEqual({
      kind: 'throttled',
      retryAfterSeconds: 120,
    });
    answerWith(429, { statusCode: 429, code: 'request.throttled' });
    expect(await payByCard(order, 'ctoken_1', { amount: 1, currency: 'AUD' })).toEqual({
      kind: 'throttled',
      retryAfterSeconds: undefined,
    });
  });

  it('never sends a total that is not whole minor units', async () => {
    answerWith(200, { orderId: ORDER, status: 'authorised', clientSecret: null });
    expect(await payByCard(order, 'ctoken_1', { amount: 54.9, currency: 'AUD' })).toEqual({
      kind: 'failed',
    });
    expect(calls.some((c) => c.path === '/api/orders/pay')).toBe(false);
  });
});
