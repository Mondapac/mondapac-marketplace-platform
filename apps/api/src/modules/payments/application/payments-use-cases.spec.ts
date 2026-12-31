import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  cardPaymentEvent,
  checkoutSessionEvent,
  FakeConnectGateway,
  FakeIdentityFacade,
  FakeOrderingFacade,
  FakeTransferGateway,
  MemoryAccountStore,
  MemoryReportStore,
  RecordingPaymentsAudit,
  StaticPaymentsPolicy,
  testKeyring,
  FakeIntentReader,
  MemoryInbox,
  MemoryTransferPermitStore,
  MemoryTransferStore,
  stripeSignatureHeader,
  TEST_WEBHOOK_SECRET,
  FakeDisputeReader,
  MemoryDisputeStore,
  MemoryFeeStore,
  RecordingPaymentsOutbox,
} from '../../../../test/support/payments-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { LOG_SERIALIZERS } from '../../../platform/logging/log-serializers';
import {
  fixedSigningSecrets,
  StripeWebhookSignature,
} from '../infrastructure/stripe-webhook-signature';
import { DEFAULT_MAX_RUN_MS } from '../../../platform/scheduler/job-registry';
import { applyStripeEventsJob } from '../presentation/jobs/apply-stripe-events.job';
import { APPLY_BATCH, MIN_RETRY_SECONDS, retryDelaySeconds } from './apply-flow';
import { MAX_ATTEMPTS } from './ports/stripe-event-inbox';
import type { PaymentsDependencies } from './payments-dependencies';
import type { KeptEventType } from './ports/stripe-event-inbox';
import type { PaymentIntentSnapshot } from './ports/stripe-intent-reader';
import { ApplyStripeEvents } from './use-cases/apply-stripe-events.use-case';
import { ReceiveStripeEvent } from './use-cases/receive-stripe-event.use-case';
import { RecordingSecurityEvents } from '../../../../test/support/recording-security-events';

// The Stripe webhook receiver in memory on both Market fixtures (AU in AUD, ZZ in JPY): the
// signature on the exact bytes first, test mode and platform account only, one row per event id,
// and the worker acting only on what Stripe returns when the object is read again. The events are
// those of the card payment on the MondaPac page; its own cases are in card-payment-events.spec.ts.
const HELD = 'payment_intent.amount_capturable_updated';
const FAILED = 'payment_intent.payment_failed';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const ORDER = '01990000-0000-7000-8000-0000000000a1';

describe.each([
  ['AU', 'aud', 'ZZ'],
  ['ZZ', 'jpy', 'AU'],
] as const)('payments use cases in market %s', (code, currency, otherCode) => {
  const market = testMarketContext(code, 'default');
  const anonymous = testCallContext(market, 'anonymous', 'pay-0001-abcd');
  const system = testCallContext(market, 'system', 'pay-0002-abcd');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let inbox: MemoryInbox;
  let reader: FakeIntentReader;
  let ordering: FakeOrderingFacade;
  let deps: PaymentsDependencies;
  let securityEvents: RecordingSecurityEvents;
  let receive: ReceiveStripeEvent;
  let apply: ApplyStripeEvents;

  const intent = (fields: Partial<PaymentIntentSnapshot> = {}): PaymentIntentSnapshot => ({
    id: 'pi_test_0001',
    livemode: false,
    status: 'requires_capture',
    currency,
    amountCapturable: 3000n,
    amountReceived: 0n,
    metadataOrderId: ORDER,
    metadataMarketId: code,
    metadataPaymentFlow: 'card-intent',
    paymentMethodType: 'card',
    cardBrand: 'visa',
    cardFingerprint: 'fp_test',
    cardIsWallet: false,
    ...fields,
  });

  beforeEach(() => {
    securityEvents = new RecordingSecurityEvents();
    clock = new FixedClock(T0);
    inbox = new MemoryInbox();
    reader = new FakeIntentReader();
    ordering = new FakeOrderingFacade();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      liveMode: false,
      inbox,
      signature: new StripeWebhookSignature(
        fixedSigningSecrets({ [code]: TEST_WEBHOOK_SECRET }),
        clock,
      ),
      reader,
      disputeReader: new FakeDisputeReader(),
      disputes: new MemoryDisputeStore(),
      fees: new MemoryFeeStore(),
      outbox: new RecordingPaymentsOutbox(),
      ordering,
      accounts: new MemoryAccountStore(),
      reports: new MemoryReportStore(),
      connect: new FakeConnectGateway(),
      transfers: new MemoryTransferStore(),
      permits: new MemoryTransferPermitStore(),
      transferGateway: new FakeTransferGateway(),
      keyring: testKeyring(),
      policy: new StaticPaymentsPolicy(),
      identity: new FakeIdentityFacade(),
      audit: new RecordingPaymentsAudit(),
      securityEvents,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    receive = new ReceiveStripeEvent(gate, deps);
    apply = new ApplyStripeEvents(gate, deps);
  });

  const signed = (event: Record<string, unknown>) => {
    const body = Buffer.from(JSON.stringify(event));
    return { payload: body, signature: stripeSignatureHeader(body, T0) };
  };
  const deliver = (event: Record<string, unknown>) => receive.execute(anonymous, signed(event));

  describe('receive-stripe-event', () => {
    it('stores a signed card payment event of this Market once, and a repeat is a duplicate', async () => {
      const event = cardPaymentEvent({ marketId: code });

      expect(await deliver(event)).toEqual(ok('recorded'));
      expect(await deliver(event)).toEqual(ok('duplicate'));
      expect(inbox.rows.size).toBe(1);
      expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
        type: HELD,
        objectId: 'pi_test_0001',
        attempts: 0,
        processedAt: null,
      });
      expect(ordering.confirms).toEqual([]);
    });

    it('acknowledges a type it does not act on without storing it', async () => {
      const event = cardPaymentEvent({ type: 'charge.succeeded', marketId: code });

      expect(await deliver(event)).toEqual(ok('ignored'));
      expect(inbox.rows.size).toBe(0);
    });

    it('acknowledges a hosted Checkout event without storing it: the hosted page is gone (PR5)', async () => {
      for (const type of [
        'checkout.session.completed',
        'checkout.session.expired',
        'checkout.session.async_payment_failed',
      ]) {
        expect(await deliver(checkoutSessionEvent({ type, marketId: code }))).toEqual(
          ok('ignored'),
        );
      }
      expect(inbox.rows.size).toBe(0);
    });

    it('refuses a bad signature before reading the body', async () => {
      const event = cardPaymentEvent({ marketId: code });
      const body = Buffer.from(JSON.stringify(event));
      const cases = [
        stripeSignatureHeader(body, T0, 'whsec_another0secret00'),
        stripeSignatureHeader(Buffer.from(`${JSON.stringify(event)} `), T0),
        stripeSignatureHeader(body, T0.subtract({ seconds: 301 })),
        stripeSignatureHeader(body, T0.add({ seconds: 301 })),
        undefined,
        ['t=1', 'v1=00'],
        't=,v1=',
      ];
      for (const signature of cases) {
        expect(await receive.execute(anonymous, { payload: body, signature })).toEqual(
          err({ code: 'payments.signature-invalid' }),
        );
      }
      // Each failure is a security event (SOC package 1); the address only when known.
      expect(securityEvents.events).toHaveLength(cases.length);
      expect(securityEvents.events[0]).toEqual({
        type: 'payments.webhook-signature.failed',
        targetId: null,
        ip: null,
        payload: { provider: 'stripe' },
        actor: 'anonymous',
        marketId: code,
      });
      await receive.execute(anonymous, {
        payload: body,
        signature: undefined,
        clientAddress: '203.0.113.9',
      });
      expect(securityEvents.events.at(-1)?.ip).toBe('203.0.113.9');
      // Within the tolerance, one matching v1 among others passes.
      const good = stripeSignatureHeader(body, T0.subtract({ seconds: 299 }));
      const header = `${good},v1=${'0'.repeat(64)}`;
      expect(await receive.execute(anonymous, { payload: body, signature: header })).toEqual(
        ok('recorded'),
      );
    });

    it("answers unavailable when this Market has no signing secret, and never uses another Market's", async () => {
      deps = {
        ...deps,
        signature: new StripeWebhookSignature(
          fixedSigningSecrets({ [otherCode]: TEST_WEBHOOK_SECRET }),
          clock,
        ),
      };
      receive = new ReceiveStripeEvent(gate, deps);

      expect(await deliver(cardPaymentEvent({ marketId: code }))).toEqual(
        err({ code: 'payments.webhook-unavailable' }),
      );
    });

    it('refuses live-mode and connected-account events', async () => {
      for (const event of [
        cardPaymentEvent({ marketId: code, livemode: true }),
        cardPaymentEvent({ marketId: code, account: 'acct_123' }),
        cardPaymentEvent({ marketId: code, type: 'payment_intent.succeeded', livemode: true }),
      ]) {
        expect(await deliver(event)).toEqual(err({ code: 'payments.event-refused' }));
      }
      expect(inbox.rows.size).toBe(0);
    });

    it("acknowledges another Market's event, or one without a Market, and never stores it", async () => {
      expect(await deliver(cardPaymentEvent({ marketId: otherCode }))).toEqual(ok('other-market'));
      const unmarked = cardPaymentEvent({ marketId: code });
      (unmarked.data as { object: { metadata: object } }).object.metadata = {
        payment_flow: 'card-intent',
      };
      expect(await deliver(unmarked)).toEqual(ok('other-market'));
      expect(inbox.rows.size).toBe(0);
    });

    it('refuses a signed body that is not a well-formed event', async () => {
      const malformed = [
        { ...cardPaymentEvent({ marketId: code }), id: 'not-an-event-id' },
        { ...cardPaymentEvent({ marketId: code }), livemode: 'false' },
        { ...cardPaymentEvent({ marketId: code }), data: { object: { object: 'payment_intent' } } },
        {
          ...cardPaymentEvent({ marketId: code }),
          data: { object: { id: 'pi_1', object: 'checkout.session' } },
        },
        {
          ...cardPaymentEvent({ marketId: code }),
          data: { object: { id: 'cs_test_1', object: 'payment_intent' } },
        },
      ];
      for (const event of malformed) {
        expect(await deliver(event)).toEqual(err({ code: 'validation.failed' }));
      }
      for (const raw of ['[]', 'not json', 'ÿ']) {
        const body = Buffer.from(raw, raw === 'ÿ' ? 'latin1' : 'utf8');
        expect(
          await receive.execute(anonymous, {
            payload: body,
            signature: stripeSignatureHeader(body, T0),
          }),
        ).toEqual(err({ code: 'validation.failed' }));
      }
    });
  });

  describe('apply-stripe-events', () => {
    const store = async (type: string, id = 'evt_test_0001') => {
      expect(await deliver(cardPaymentEvent({ id, type, marketId: code }))).toEqual(ok('recorded'));
    };

    it('confirms a held payment with what Stripe returns, as the system actor, once', async () => {
      await store(HELD);
      reader.intentAnswer = ok(intent());

      const result = await apply.execute(system, {});

      expect(result).toEqual(ok({ applied: 1, retried: 0, threw: 0, problems: [] }));
      expect(reader.intentReads).toEqual(['pi_test_0001']);
      expect(ordering.confirms).toHaveLength(1);
      expect(ordering.confirms[0]?.context).toBe(system);
      expect(ordering.confirms[0]?.payment).toEqual({
        orderId: ORDER,
        paymentIntentId: 'pi_test_0001',
        amount: { amount: 3000n, currency: currency.toUpperCase() },
        card: { methodType: 'card', brand: 'visa' },
        captured: false,
        attempt: 1,
      });
      expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
        outcome: 'confirmed',
        processedAt: T0,
      });
      // Done events are not taken again.
      expect(await apply.execute(system, {})).toEqual(
        ok({ applied: 0, retried: 0, threw: 0, problems: [] }),
      );
      expect(ordering.confirms).toHaveLength(1);
    });

    it('passes the received amount of a payment captured by an earlier, unfinished confirm', async () => {
      await store(HELD);
      ordering.confirmAnswer = ok('already-confirmed');
      reader.intentAnswer = ok(
        intent({ status: 'succeeded', amountCapturable: 0n, amountReceived: 3000n }),
      );

      await apply.execute(system, {});

      expect(ordering.confirms[0]?.payment.amount).toEqual({
        amount: 3000n,
        currency: currency.toUpperCase(),
      });
      expect(inbox.get(code, 'evt_test_0001')?.outcome).toBe('already-confirmed');
    });

    it('ignores a hold event whose payment is no longer held', async () => {
      await store(HELD);
      reader.intentAnswer = ok(intent({ status: 'canceled', amountCapturable: 0n }));

      await apply.execute(system, {});

      expect(ordering.confirms).toEqual([]);
      expect(inbox.get(code, 'evt_test_0001')?.outcome).toBe('ignored');
    });

    it('ignores a hosted Checkout event stored before the hosted page was removed, and logs it', async () => {
      // Stored by the receiver before PR5: the worker never reads it from Stripe and never asks
      // ordering, and never retries it.
      await inbox.record(market, {
        eventId: 'evt_test_cs01',
        type: 'checkout.session.completed' as KeptEventType,
        objectId: 'cs_test_0001',
        receivedAt: T0,
      });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      const result = await apply.execute(system, {});

      expect(result).toEqual(ok({ applied: 1, retried: 0, threw: 0, problems: [] }));
      expect(inbox.get(code, 'evt_test_cs01')).toMatchObject({ outcome: 'ignored', attempts: 1 });
      expect(reader.intentReads).toEqual([]);
      expect(ordering.confirms).toEqual([]);
      expect(ordering.cancels).toEqual([]);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'payments.apply-stripe-events.retired-type',
          eventId: 'evt_test_cs01',
          type: 'checkout.session.completed',
          marketId: code,
        }),
      );
      warn.mockRestore();
    });

    it('tries again later with a growing delay, then marks the event failed', async () => {
      await store(HELD);
      reader.intentAnswer = err({ code: 'payment.provider-unavailable' });

      expect(await apply.execute(system, {})).toEqual(
        ok({ applied: 0, retried: 1, threw: 0, problems: [] }),
      );
      // Taken before it was applied: one attempt, and never due again within the job lock's minute.
      expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
        attempts: 1,
        nextAttemptAt: T0.add({ seconds: 60 }),
      });
      // Not due yet: nothing is read.
      expect(await apply.execute(system, {})).toEqual(
        ok({ applied: 0, retried: 0, threw: 0, problems: [] }),
      );
      expect(reader.intentReads).toHaveLength(1);

      // ordering's temporary fault is a retry too.
      reader.intentAnswer = ok(intent());
      ordering.confirmAnswer = err({ code: 'ordering.try-again' });
      for (let attempt = 2; attempt < MAX_ATTEMPTS; attempt += 1) {
        clock.set(inbox.get(code, 'evt_test_0001')!.nextAttemptAt);
        expect(await apply.execute(system, {})).toEqual(
          ok({ applied: 0, retried: 1, threw: 0, problems: [] }),
        );
        expect(inbox.get(code, 'evt_test_0001')?.attempts).toBe(attempt);
      }
      clock.set(inbox.get(code, 'evt_test_0001')!.nextAttemptAt);
      expect(await apply.execute(system, {})).toEqual(
        ok({
          applied: 1,
          retried: 0,
          threw: 0,
          problems: [{ eventId: 'evt_test_0001', outcome: 'failed' }],
        }),
      );
      expect(inbox.get(code, 'evt_test_0001')?.outcome).toBe('failed');
      expect([1, 2, 3, 9, 12].map(retryDelaySeconds)).toEqual([10, 20, 40, 2560, 3600]);
    });

    it('marks an order ordering does not know as rejected, and a PaymentIntent Stripe refuses too', async () => {
      await store(HELD, 'evt_test_0001');
      reader.intentAnswer = ok(intent());
      ordering.confirmAnswer = err({ code: 'ordering.order-not-found' });
      await apply.execute(system, {});
      await store(HELD, 'evt_test_0002');
      reader.intentAnswer = err({ code: 'payment.provider-rejected' });
      await apply.execute(system, {});

      expect(inbox.get(code, 'evt_test_0001')?.outcome).toBe('rejected');
      expect(inbox.get(code, 'evt_test_0002')?.outcome).toBe('rejected');
    });

    it('marks an event failed when ordering refuses the system actor', async () => {
      await store(HELD);
      reader.intentAnswer = ok(intent());
      ordering.confirmAnswer = err({ code: 'access.denied' });

      expect(await apply.execute(system, {})).toEqual(
        ok({
          applied: 1,
          retried: 0,
          threw: 0,
          problems: [{ eventId: 'evt_test_0001', outcome: 'failed' }],
        }),
      );
    });

    it('never applies an event again when Stripe delivers it after it was applied', async () => {
      await store(HELD);
      reader.intentAnswer = ok(intent());
      await apply.execute(system, {});

      expect(await deliver(cardPaymentEvent({ marketId: code }))).toEqual(ok('duplicate'));
      expect(await apply.execute(system, {})).toEqual(
        ok({ applied: 0, retried: 0, threw: 0, problems: [] }),
      );
      expect(ordering.confirms).toHaveLength(1);
    });

    it('takes at most one batch per run, oldest first', async () => {
      for (let n = 0; n < APPLY_BATCH + 2; n += 1) {
        await store(FAILED, `evt_test_${n.toString().padStart(3, '0')}`);
      }
      reader.intentAnswer = ok(intent({ status: 'requires_payment_method', amountCapturable: 0n }));

      expect(await apply.execute(system, {})).toEqual(
        ok({ applied: APPLY_BATCH, retried: 0, threw: 0, problems: [] }),
      );
      expect(await apply.execute(system, {})).toEqual(
        ok({ applied: 2, retried: 0, threw: 0, problems: [] }),
      );
    });

    describe('one event never holds up the others (per-event error isolation)', () => {
      /** The error lines logged while `work` runs. */
      const errorLines = async (work: () => Promise<unknown>) => {
        const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        try {
          await work();
          return spy.mock.calls.map((call) => call[0] as Record<string, unknown>);
        } finally {
          spy.mockRestore();
        }
      };
      const thrown = () =>
        Object.assign(new Error('duplicate key value (order_id)=(secret-value)'), {
          code: 'P2002',
        });
      const storeThree = async () => {
        for (const id of ['evt_test_0001', 'evt_test_0002', 'evt_test_0003']) {
          await store(HELD, id);
        }
        reader.intentAnswer = ok(intent());
      };

      it('never makes a taken event due again before the job lock is released (Mojtaba)', () => {
        // The lock is held for the job's longest run; a run overlapping a slow one must not find
        // the event that run is still applying. Raising the job's maxRunMs needs a longer wait.
        const job = applyStripeEventsJob(apply);
        expect(job.maxRunMs ?? DEFAULT_MAX_RUN_MS).toBeLessThanOrEqual(MIN_RETRY_SECONDS * 1000);
      });

      it('applies the next events of the run when the first one throws, and moves it back', async () => {
        await storeThree();
        jest.spyOn(ordering, 'confirmPayment').mockRejectedValueOnce(thrown());

        const lines = await errorLines(async () =>
          expect(await apply.execute(system, {})).toEqual(
            ok({ applied: 2, retried: 1, threw: 1, problems: [] }),
          ),
        );

        expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
          attempts: 1,
          nextAttemptAt: T0.add({ seconds: 60 }),
          processedAt: null,
          outcome: null,
        });
        expect(inbox.get(code, 'evt_test_0002')?.outcome).toBe('confirmed');
        expect(inbox.get(code, 'evt_test_0003')?.outcome).toBe('confirmed');
        expect(lines.map((line) => line.msg)).toEqual(['payments.apply-stripe-events.threw']);
      });

      it('logs ids, the type, the attempt and the error by its serializer only, never its message', async () => {
        await store(HELD);
        reader.intentAnswer = ok(intent());
        const error = thrown();
        jest.spyOn(ordering, 'confirmPayment').mockRejectedValueOnce(error);

        const [line] = await errorLines(() => apply.execute(system, {}));

        expect(Object.keys(line!).sort()).toEqual(
          ['attempts', 'correlationId', 'err', 'eventId', 'marketId', 'msg', 'step', 'type'].sort(),
        );
        expect(line).toMatchObject({
          msg: 'payments.apply-stripe-events.threw',
          step: 'apply',
          eventId: 'evt_test_0001',
          type: HELD,
          attempts: 1,
          marketId: code,
          correlationId: system.correlationId,
        });
        expect(line!.err).toBe(error);
        // What the line is written as: the name and code, no message and no value.
        const written = JSON.stringify({ ...line, err: LOG_SERIALIZERS.err(line!.err) });
        expect(written).toContain('P2002');
        expect(written).not.toContain('secret-value');
        expect(written).not.toContain('duplicate key');
      });

      it('marks an event that throws on every attempt failed at the last one, never rejected', async () => {
        await store(HELD);
        reader.intentAnswer = ok(intent());
        jest.spyOn(ordering, 'confirmPayment').mockRejectedValue(thrown());

        const lines = await errorLines(async () => {
          for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
            expect(await apply.execute(system, {})).toEqual(
              ok({ applied: 0, retried: 1, threw: 1, problems: [] }),
            );
            expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
              attempts: attempt,
              outcome: null,
            });
            clock.set(inbox.get(code, 'evt_test_0001')!.nextAttemptAt);
          }
          expect(await apply.execute(system, {})).toEqual(
            ok({
              applied: 1,
              retried: 0,
              threw: 1,
              problems: [{ eventId: 'evt_test_0001', outcome: 'failed' }],
            }),
          );
        });

        expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
          attempts: MAX_ATTEMPTS,
          outcome: 'failed',
        });
        expect(
          lines.filter((line) => line.msg === 'payments.apply-stripe-events.threw'),
        ).toHaveLength(MAX_ATTEMPTS);
        // Every wait is at least the job lock's minute, then the usual back-off.
        expect(clock.now().since(T0).total('seconds')).toBe(
          Array.from({ length: MAX_ATTEMPTS - 1 }, (_v, n) =>
            Math.max(60, retryDelaySeconds(n + 1)),
          ).reduce((a, b) => a + b, 0),
        );
      });

      it('goes on when writing the outcome throws, and the next attempt ends the same way', async () => {
        await store(HELD, 'evt_test_0001');
        await store(HELD, 'evt_test_0002');
        reader.intentAnswer = ok(intent());
        inbox.finishError = thrown();

        const lines = await errorLines(async () =>
          expect(await apply.execute(system, {})).toEqual(
            ok({ applied: 1, retried: 0, threw: 1, problems: [] }),
          ),
        );
        expect(lines).toMatchObject([{ step: 'finish', eventId: 'evt_test_0001', attempts: 1 }]);
        expect(inbox.get(code, 'evt_test_0001')).toMatchObject({ attempts: 1, outcome: null });
        expect(inbox.get(code, 'evt_test_0002')?.outcome).toBe('confirmed');

        // Applied again after its delay: ordering is idempotent and answers already-confirmed.
        clock.set(inbox.get(code, 'evt_test_0001')!.nextAttemptAt);
        ordering.confirmAnswer = ok('already-confirmed');
        expect(await apply.execute(system, {})).toEqual(
          ok({ applied: 1, retried: 0, threw: 0, problems: [] }),
        );
        expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
          attempts: 2,
          outcome: 'already-confirmed',
        });
      });

      it('marks an event taken the last time and never finished failed, without applying it', async () => {
        // It killed the process on every attempt: each was taken, none reached its end.
        await store(HELD);
        const row = inbox.get(code, 'evt_test_0001')!;
        inbox.rows.set(`${code}/evt_test_0001`, { ...row, attempts: MAX_ATTEMPTS });
        reader.intentAnswer = ok(intent());

        expect(await apply.execute(system, {})).toEqual(
          ok({
            applied: 1,
            retried: 0,
            threw: 0,
            problems: [{ eventId: 'evt_test_0001', outcome: 'failed' }],
          }),
        );
        expect(reader.intentReads).toEqual([]);
        expect(ordering.confirms).toEqual([]);
        expect(inbox.get(code, 'evt_test_0001')).toMatchObject({
          attempts: MAX_ATTEMPTS,
          outcome: 'failed',
        });
      });

      it('does not apply an event another run took first', async () => {
        await store(HELD);
        reader.intentAnswer = ok(intent());
        jest.spyOn(inbox, 'claim').mockResolvedValueOnce(false);

        expect(await apply.execute(system, {})).toEqual(
          ok({ applied: 0, retried: 0, threw: 0, problems: [] }),
        );
        expect(reader.intentReads).toEqual([]);
        expect(ordering.confirms).toEqual([]);
        expect(inbox.get(code, 'evt_test_0001')).toMatchObject({ attempts: 0, outcome: null });
      });

      it('never lets a late run overwrite the outcome of a newer attempt', async () => {
        await store(HELD);
        reader.intentAnswer = ok(intent());
        // A newer run takes the event while this one is applying it.
        jest.spyOn(ordering, 'confirmPayment').mockImplementationOnce(() => {
          const row = inbox.get(code, 'evt_test_0001')!;
          inbox.rows.set(`${code}/evt_test_0001`, { ...row, attempts: row.attempts + 1 });
          return Promise.resolve(ok('confirmed' as const));
        });

        expect(await apply.execute(system, {})).toEqual(
          ok({ applied: 0, retried: 0, threw: 0, problems: [] }),
        );
        expect(inbox.get(code, 'evt_test_0001')).toMatchObject({ attempts: 2, outcome: null });
      });

      it('stops the run when an event cannot be taken, after logging what it found', async () => {
        // The first event is given up at once; the second cannot be taken (no database).
        await store(HELD, 'evt_test_0001');
        await store(HELD, 'evt_test_0002');
        const row = inbox.get(code, 'evt_test_0001')!;
        inbox.rows.set(`${code}/evt_test_0001`, { ...row, attempts: MAX_ATTEMPTS });
        reader.intentAnswer = ok(intent());
        const down = new Error('database unreachable');
        inbox.claimError = down;

        const lines = await errorLines(async () =>
          expect(apply.execute(system, {})).rejects.toBe(down),
        );

        expect(reader.intentReads).toEqual([]);
        expect(ordering.confirms).toEqual([]);
        expect(inbox.get(code, 'evt_test_0002')).toMatchObject({ attempts: 0, outcome: null });
        expect(lines).toEqual([
          {
            msg: 'payments.apply-stripe-events.failed',
            marketId: code,
            correlationId: system.correlationId,
            eventId: 'evt_test_0001',
            outcome: 'failed',
          },
        ]);
      });
    });

    it('is refused to anyone but the system actor', async () => {
      const result = await apply.execute(anonymous, {});

      expect(result.ok).toBe(false);
      expect(reader.intentReads).toEqual([]);
    });
  });
});
