import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { MarketId } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import {
  CHECKOUT_GATEWAY,
  type CheckoutGateway,
} from '../src/modules/ordering/application/ports/checkout-gateway';
import { STRIPE_EVENT_INBOX } from '../src/modules/payments/application/ports/stripe-event-inbox';
import {
  STRIPE_TRANSFER_GATEWAY,
  type StripeTransferGateway,
} from '../src/modules/payments/application/ports/transfer-gateway';
import {
  STRIPE_MONEY_READER,
  type StripeMoneyReader,
} from '../src/modules/payments/application/ports/stripe-money-reader';
import { PROVIDER_MODE } from '../src/modules/commission-payouts/application/ports/provider-mode';
import type { ProviderMode } from '../src/modules/commission-payouts/domain/provider-mode';
import { CLOCK } from '../src/platform/clock/clock.module';
import { ConnectionValues } from '../src/platform/connections/connection-values';
import {
  CONNECTIONS,
  type Connections,
  type ConnectionState,
} from '../src/platform/connections/connections';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { cardPaymentEvent, MemoryInbox, stripeSignatureHeader } from './support/payments-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { SharedTestApps } from './support/shared-test-app';
import { TEST_MARKETS } from './support/test-config';

// The Stripe keys in the running application (ADR-0080): every part asks the Connections page's port at
// each call, so a key that was replaced or taken away counts at once and no adapter reads the environment
// itself. That a saved row beats the environment is proved in live-connections.spec. Every key here is invented and nothing reaches a network.

const NOW = Temporal.Instant.from('2026-12-27T01:00:00Z');
const KEY = 'sk_test_canary0123456789';
const BROWSER = {
  publishableKey: 'pk_test_canary0123456789',
  paymentMethodConfiguration: 'pmc_canary0123456789',
};
const [OLD, NEW, CONNECT] = ['a', 'b', 'c'].map((one) => `whsec_canary_${one.repeat(24)}`);

describe.each(TEST_MARKETS)('the Stripe keys in market %s', (code) => {
  const apps = new SharedTestApps();
  let app: NestExpressApplication;
  let keys: Readonly<Record<string, string>> | 'removed' | 'not-set';
  let hooks: readonly string[];
  const state = (values: typeof keys): ConnectionState =>
    typeof values === 'string'
      ? { source: 'none', revision: values, reason: values }
      : { source: 'panel', revision: '1', values: new ConnectionValues(values), overlap: null };
  const page: Connections = {
    stateOf: (marketId, service) => {
      expect([marketId, service]).toEqual([code as MarketId, 'stripe-webhooks']);
      return state(
        hooks.length === 0
          ? 'removed'
          : { 'platform-secret': hooks[0]!, 'connect-secret': CONNECT! },
      );
    },
    siteStateOf: (service) => {
      expect(service).toBe('stripe');
      return state(keys);
    },
    signedWith: (_marketId, _service, field, matches) =>
      (field === 'platform-secret' ? hooks : [CONNECT!]).some(matches),
  };

  beforeEach(async () => {
    keys = {
      ...{ 'secret-key': KEY, 'publishable-key': BROWSER.publishableKey },
      'payment-method-configuration': BROWSER.paymentMethodConfiguration,
    };
    hooks = [NEW!, OLD!];
    ({ app } = await apps.get('stripe-keys', {
      // The environment holds other ones, which no longer count.
      env: {
        ...{
          STRIPE_SECRET_KEY: 'sk_test_environment01',
          STRIPE_WEBHOOK_SECRET: `whsec_${'e'.repeat(24)}`,
        },
        STRIPE_TEST_PUBLISHABLE_KEY: 'pk_test_environment01',
        STRIPE_PAYMENT_METHOD_CONFIGURATION: 'pmc_environment01',
      },
      override: (builder) =>
        builder
          .overrideProvider(CONNECTIONS)
          .useValue(page)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(NOW))
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(STRIPE_EVENT_INBOX)
          .useValue(new MemoryInbox()),
    }));
  });
  afterAll(() => apps.close());

  const cardForm = () =>
    request(app.getHttpServer()).get('/checkout/card-form').set('x-market-id', code);
  const event = async (secret: string) => {
    const body = JSON.stringify(cardPaymentEvent({ marketId: code }));
    const answer = await request(app.getHttpServer())
      .post(`/payments/stripe/webhook/${code}`)
      .set('content-type', 'application/json')
      .set('stripe-signature', stripeSignatureHeader(body, NOW, secret))
      .send(body);
    return answer.status;
  };

  it("gives a buyer's browser the public values in use and never the secret key", async () => {
    const answer = await cardForm();
    expect([answer.status, answer.body]).toEqual([200, { state: 'ready', ...BROWSER }]);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.text).not.toContain('sk_test');
  });

  it('says off once an admin took the keys away, and that it knows none when it has none', async () => {
    const none = { publishableKey: null, paymentMethodConfiguration: null };
    keys = 'removed';
    expect((await cardForm()).body).toEqual({ state: 'off', ...none });
    keys = 'not-set';
    expect((await cardForm()).body).toEqual({ state: 'unknown', ...none });
    // The server's own set, without the browser's half.
    keys = { 'secret-key': KEY };
    expect((await cardForm()).body).toEqual({ state: 'unknown', ...none });
  });

  it('calls Stripe with the key of now, and not at all without one', async () => {
    const sent: unknown[] = [];
    const fetched = jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      sent.push((init?.headers as Record<string, string>).Authorization);
      return Promise.resolve(new Response('{}', { status: 400 }));
    });
    try {
      const gateway = app.get<CheckoutGateway>(CHECKOUT_GATEWAY);
      const transfers = app.get<StripeTransferGateway>(STRIPE_TRANSFER_GATEWAY);
      await gateway.paymentIntentState('pi_canary01');
      keys = { 'secret-key': 'sk_test_replaced0123' };
      await gateway.paymentIntentState('pi_canary01');
      expect(transfers.available()).toBe(true);
      keys = 'removed';
      expect(await gateway.paymentIntentState('pi_canary01')).toMatchObject({ ok: false });
      expect(transfers.available()).toBe(false);
      expect(sent).toEqual([`Bearer ${KEY}`, 'Bearer sk_test_replaced0123']);
    } finally {
      fetched.mockRestore();
    }
  });

  it('checks the money with the key of now, and is not run without one', async () => {
    const sent: unknown[] = [];
    const fetched = jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      sent.push((init?.headers as Record<string, string>).Authorization);
      return Promise.resolve(new Response('{}', { status: 401 }));
    });
    try {
      const money = app.get<StripeMoneyReader>(STRIPE_MONEY_READER);
      const silent = (reason: string) => ({ kind: 'silent', reason });
      expect(await money.refund('re_canary01')).toEqual(silent('provider-unavailable'));
      keys = { 'secret-key': 'sk_test_replaced0123' };
      expect(await money.refund('re_canary01')).toEqual(silent('provider-unavailable'));
      keys = 'removed';
      expect(await money.refund('re_canary01')).toEqual(silent('no-key'));
      expect(sent).toEqual([`Bearer ${KEY}`, 'Bearer sk_test_replaced0123']);
    } finally {
      fetched.mockRestore();
    }
  });

  it('uses no live key that got into the store of a test-mode server', async () => {
    keys = {
      ...{ 'secret-key': 'sk_live_canary0123', 'publishable-key': 'pk_live_canary0123' },
      'payment-method-configuration': BROWSER.paymentMethodConfiguration,
    };
    expect(app.get<StripeTransferGateway>(STRIPE_TRANSFER_GATEWAY).available()).toBe(false);
    expect((await cardForm()).body).toMatchObject({ state: 'off', publishableKey: null });
    expect(app.get<() => ProviderMode>(PROVIDER_MODE)()).toBe('test');
  });

  it('takes events of the new secret and of the one before it, and none once they are gone', async () => {
    expect(await event(NEW!)).toBeLessThan(300);
    expect(await event(OLD!)).toBeLessThan(300);
    expect(await event(`whsec_${'e'.repeat(24)}`)).toBe(400);
    hooks = [NEW!];
    expect(await event(OLD!)).toBe(400);
    hooks = [];
    expect(await event(NEW!)).toBe(503);
  });
});
