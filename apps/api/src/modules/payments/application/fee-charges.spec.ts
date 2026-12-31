import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeConnectGateway,
  FakeDisputeReader,
  FakeIdentityFacade,
  FakeIntentReader,
  FakeOrderingFacade,
  FakeTransferGateway,
  MemoryAccountStore,
  MemoryReportStore,
  MemoryDisputeStore,
  MemoryFeeStore,
  MemoryInbox,
  MemoryTransferPermitStore,
  MemoryTransferStore,
  RecordingPaymentsAudit,
  RecordingPaymentsOutbox,
  StaticPaymentsPolicy,
  TEST_WEBHOOK_SECRET,
  testKeyring,
} from '../../../../test/support/payments-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingSecurityEvents } from '../../../../test/support/recording-security-events';
import { expectSystemOnly, openGate } from '../../../../test/support/system-only-denial';
import {
  fixedSigningSecrets,
  StripeWebhookSignature,
} from '../infrastructure/stripe-webhook-signature';
import { feeRetrySeconds, MAX_REFUSED_FEE_READS } from '../domain/fee-charge';
import { mergeDisputeState } from '../domain/dispute';
import { backfillFeesJob } from '../presentation/jobs/backfill-fees.job';
import { readFeesJob } from '../presentation/jobs/read-fees.job';
import { PaymentsReportingFacadeImplementation } from '../presentation/payments-reporting.facade';
import { feeReadSubscriptions } from '../presentation/subscribers/fee-reads.subscriptions';
import { FEE_BACKFILL_PAGE, FEE_READ_BATCH } from './fee-flow';
import type { PaymentsDependencies } from './payments-dependencies';
import type { DisputeRecord } from './ports/dispute-store';
import type { DisputeSnapshot } from './ports/stripe-dispute-reader';
import type { BalanceTransactionFee, PaymentFeeSnapshot } from './ports/stripe-intent-reader';
import type { AccountFeeTotalQuery } from './use-cases/account-fee-total.use-case';
import { BackfillFees } from './use-cases/backfill-fees.use-case';
import { EnqueueFeeRead } from './use-cases/enqueue-fee-read.use-case';
import { OrderDisputeFactsQuery } from './use-cases/order-dispute-facts.use-case';
import { OrderFeeFactsQuery } from './use-cases/order-fee-facts.use-case';
import { ReadFees } from './use-cases/read-fees.use-case';

// Stripe's fees (net revenue PR 1.3) in memory on both Market fixtures: a paid order is queued
// once, the worker stores what Stripe states with one event per balance transaction, waits for a
// transaction that is not there yet, gives up only on refusals, and the history pass resumes; the
// reporting facade says when an order's fees are not known.

const T0 = Temporal.Instant.from('2026-12-25T01:00:00Z');
const orderId = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Order'>;
const ORDER = orderId(0xa1);
const PI = 'pi_test_0001';

describe.each([
  ['AU', 'aud', 'ZZ'],
  ['ZZ', 'jpy', 'AU'],
] as const)('Stripe fees in market %s', (code, currency, otherCode) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system', 'fee-0001-abcd');
  const otherSystem = testCallContext(
    testMarketContext(otherCode, 'default'),
    'system',
    'fee-0002-abcd',
  );
  const gate = openGate();

  let clock: FixedClock;
  let reader: FakeIntentReader;
  let disputeReader: FakeDisputeReader;
  let disputes: MemoryDisputeStore;
  let fees: MemoryFeeStore;
  let outbox: RecordingPaymentsOutbox;
  let ordering: FakeOrderingFacade;
  let enqueue: EnqueueFeeRead;
  let read: ReadFees;
  let backfill: BackfillFees;
  let facade: PaymentsReportingFacadeImplementation;
  let deps: PaymentsDependencies;

  beforeEach(() => {
    clock = new FixedClock(T0);
    reader = new FakeIntentReader();
    disputeReader = new FakeDisputeReader();
    disputes = new MemoryDisputeStore();
    fees = new MemoryFeeStore();
    outbox = new RecordingPaymentsOutbox();
    ordering = new FakeOrderingFacade();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      liveMode: false,
      inbox: new MemoryInbox(),
      signature: new StripeWebhookSignature(
        fixedSigningSecrets({ [code]: TEST_WEBHOOK_SECRET }),
        clock,
      ),
      reader,
      disputeReader,
      disputes,
      fees,
      outbox,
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
      securityEvents: new RecordingSecurityEvents(),
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    enqueue = new EnqueueFeeRead(gate, deps);
    read = new ReadFees(gate, deps);
    backfill = new BackfillFees(gate, deps);
    facade = new PaymentsReportingFacadeImplementation(
      new OrderFeeFactsQuery(gate, deps),
      new OrderDisputeFactsQuery(gate, deps),
      {} as AccountFeeTotalQuery,
    );
    ordering.payments.set(ORDER, PI);
  });

  const fee = (fields: Partial<BalanceTransactionFee> = {}): BalanceTransactionFee => ({
    ref: 'txn_test_0001',
    amount: 59n,
    tax: 5n,
    currency,
    createdAt: T0.subtract({ minutes: 1 }),
    ...fields,
  });
  const payment = (fields: Partial<PaymentFeeSnapshot> = {}) =>
    ok<PaymentFeeSnapshot>({
      id: PI,
      livemode: false,
      metadataOrderId: ORDER,
      metadataMarketId: code,
      fee: fee(),
      ...fields,
    });
  const dispute = (n: number, fields: Partial<DisputeRecord> = {}): DisputeRecord => ({
    id: orderId(0xd00 + n),
    providerDisputeId: `dp_test_${n}`,
    orderId: ORDER,
    paymentIntentRef: PI,
    amountMinor: 3000n,
    currency: currency.toUpperCase(),
    ...mergeDisputeState(
      null,
      {
        status: 'needs_response',
        reason: 'fraudulent',
        evidenceDueBy: null,
        fundsWithdrawn: true,
        fundsReinstated: false,
      },
      T0,
    ),
    openedAt: T0.add({ minutes: n }),
    createdAt: T0,
    updatedAt: T0,
    lastReadAt: T0,
    version: 1,
    ...fields,
  });
  const run = async () => {
    const result = await read.execute(system, {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const factsOf = async (...ids: Id<'Order'>[]) => {
    const result = await facade.orderFeeFacts(system, { orderIds: ids });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const later = (seconds: number) => clock.advance(Temporal.Duration.from({ seconds }));

  describe('queue', () => {
    it('queues a paid order once and calls Stripe only from the worker', async () => {
      expect(await enqueue.execute(system, ORDER)).toEqual(ok(undefined));
      expect(await enqueue.execute(system, ORDER)).toEqual(ok(undefined));

      expect([...fees.reads.values()]).toMatchObject([
        { kind: 'payment-processing', subjectId: ORDER, providerRef: PI, state: 'pending' },
      ]);
      expect(reader.feeReads).toEqual([]);
    });

    it('marks a paid order that never kept its PaymentIntent as unreadable', async () => {
      ordering.payments.set(ORDER, null);
      await enqueue.execute(system, ORDER);

      expect(await run()).toEqual({ read: 0, charges: 0, retried: 0, threw: 0, failed: [] });
      expect(await factsOf(ORDER)).toEqual([{ orderId: ORDER, state: 'unreadable', charges: [] }]);
    });

    it('knows at once that an order store credit paid in full has no fee', async () => {
      ordering.payments.set(ORDER, null);
      ordering.withoutCard.add(ORDER);
      await enqueue.execute(system, ORDER);
      expect(await run()).toEqual({ read: 0, charges: 0, retried: 0, threw: 0, failed: [] });
      expect(await factsOf(ORDER)).toEqual([{ orderId: ORDER, state: 'read', charges: [] }]);
      expect(reader.feeReads).toEqual([]);
    });

    it('its subscription throws on a refusal, so the delivery is tried again', async () => {
      const [subscribed] = feeReadSubscriptions(enqueue);
      const handle = (id: string) =>
        subscribed!.handle({ payload: { orderId: id } } as never, {} as never, system as never);

      await handle(ORDER);
      expect(fees.reads.size).toBe(1);
      await expect(handle(orderId(0xff))).rejects.toThrow('ordering.order-not-found');
    });
  });

  describe('read-fees', () => {
    beforeEach(() => enqueue.execute(system, ORDER));

    it('stores the fee exactly as Stripe states it, once, with one event', async () => {
      reader.feeAnswers.set(PI, payment());

      expect(await run()).toMatchObject({ read: 1, charges: 1, retried: 0 });
      const [charge] = [...fees.charges.values()];
      expect(charge).toMatchObject({
        kind: 'payment-processing',
        orderId: ORDER,
        disputeId: null,
        amountMinor: 59n,
        taxMinor: 5n,
        currency: currency.toUpperCase(),
        providerBalanceTxnRef: 'txn_test_0001',
      });
      expect(outbox.events).toEqual([
        expect.objectContaining({
          type: 'payments.fee-charged.v1',
          aggregateId: charge!.id,
          aggregateVersion: 1,
          payload: {
            feeChargeId: charge!.id,
            kind: 'payment-processing',
            orderId: ORDER,
            disputeId: null,
          },
        }),
      ]);

      later(3600);
      expect(await run()).toMatchObject({ read: 0 });
      expect(reader.feeReads).toEqual([PI]);
    });

    it('waits for a balance transaction that is not there yet, however long it takes', async () => {
      reader.feeAnswers.set(PI, payment({ fee: null }));
      for (let i = 1; i <= MAX_REFUSED_FEE_READS + 3; i += 1) {
        expect(await run()).toMatchObject({ read: 0, retried: 1, failed: [] });
        // Not due before its wait has passed.
        expect(await run()).toMatchObject({ retried: 0 });
        later(feeRetrySeconds(i));
      }
      expect(await factsOf(ORDER)).toMatchObject([{ state: 'waiting', charges: [] }]);
      reader.feeAnswers.set(PI, payment());

      expect(await run()).toMatchObject({ read: 1, charges: 1 });
    });

    it('a fee of zero is read, with no charge and no event', async () => {
      reader.feeAnswers.set(PI, payment({ fee: fee({ amount: 0n, tax: null }) }));

      expect(await run()).toMatchObject({ read: 1, charges: 0 });
      expect(outbox.events).toEqual([]);
      expect(await factsOf(ORDER)).toEqual([{ orderId: ORDER, state: 'read', charges: [] }]);
    });

    it.each<[string, () => ReturnType<typeof payment> | ReturnType<typeof err>]>([
      ['a live payment', () => payment({ livemode: true })],
      ['the payment of another order', () => payment({ metadataOrderId: orderId(0xb1) })],
      ['the payment of another Market', () => payment({ metadataMarketId: otherCode })],
      ['another PaymentIntent', () => payment({ id: 'pi_test_other' })],
      ['a refusal of Stripe', () => err({ code: 'payment.provider-rejected' as const })],
    ])('stores nothing for %s and gives up at last', async (_name, answer) => {
      reader.feeAnswers.set(PI, answer() as never);
      for (let i = 1; i < MAX_REFUSED_FEE_READS; i += 1) {
        expect(await run()).toMatchObject({ read: 0, retried: 1, failed: [] });
        later(feeRetrySeconds(i));
      }

      expect((await run()).failed).toEqual([{ kind: 'payment-processing', subjectId: ORDER }]);
      later(7 * 86_400);
      expect(await run()).toMatchObject({ read: 0, retried: 0, failed: [] });
      expect(fees.charges.size).toBe(0);
      expect(await factsOf(ORDER)).toMatchObject([{ state: 'unreadable' }]);
    });

    it('stops the run at the first answer Stripe does not give, and never gives up on it', async () => {
      const second = orderId(0xa2);
      ordering.payments.set(second, 'pi_test_0002');
      await enqueue.execute(system, second);
      for (let i = 0; i < 20; i += 1) {
        expect(await run()).toMatchObject({ retried: 1, failed: [] });
        later(21_600);
      }
      expect(reader.feeReads).toHaveLength(20);
    });

    it('a read that throws moves only itself back; the others go on', async () => {
      const second = orderId(0xa2);
      ordering.payments.set(second, 'pi_test_0002');
      await enqueue.execute(system, second);
      const answer = reader.readPaymentFee.bind(reader);
      reader.readPaymentFee = (id) => (id === PI ? Promise.reject(new Error('boom')) : answer(id));
      reader.feeAnswers.set(
        'pi_test_0002',
        payment({ id: 'pi_test_0002', metadataOrderId: second }),
      );

      expect(await run()).toMatchObject({ read: 1, threw: 1 });
    });

    it('reads a bounded batch', async () => {
      for (let i = 1; i <= FEE_READ_BATCH; i += 1) {
        const id = orderId(0x1000 + i);
        ordering.payments.set(id, `pi_test_b${i}`);
        reader.feeAnswers.set(
          `pi_test_b${i}`,
          payment({ id: `pi_test_b${i}`, metadataOrderId: id, fee: fee({ ref: `txn_b${i}` }) }),
        );
        await enqueue.execute(system, id);
      }
      reader.feeAnswers.set(PI, payment());

      expect(await run()).toMatchObject({ read: FEE_READ_BATCH });
      expect(await run()).toMatchObject({ read: 1 });
    });

    it("keeps to its own Market's queue", async () => {
      expect(await read.execute(otherSystem, {})).toMatchObject({ ok: true, value: { read: 0 } });
      expect(reader.feeReads).toEqual([]);
    });

    it('reads a queued dispute again and stores its fee', async () => {
      const row = dispute(1);
      await disputes.insert(market, row);
      await backfill.execute(system, {});
      reader.feeAnswers.set(PI, payment());
      const snapshot: DisputeSnapshot = {
        id: 'dp_test_1',
        livemode: false,
        status: 'needs_response',
        reason: 'fraudulent',
        amount: 3000n,
        currency,
        openedAt: T0,
        evidenceDueBy: null,
        fundsWithdrawn: true,
        fundsReinstated: false,
        fees: [fee({ ref: 'txn_dp_1', amount: 2500n, tax: 227n })],
        paymentIntent: { id: PI, metadataOrderId: ORDER, metadataMarketId: code },
      };
      disputeReader.answer = ok(snapshot);

      expect(await run()).toMatchObject({ read: 2, charges: 2 });
      const [facts] = await factsOf(ORDER);
      expect(facts).toMatchObject({ state: 'read' });
      expect(facts!.charges.map((c) => [c.kind, c.disputeId, c.amount, c.tax])).toEqual(
        expect.arrayContaining([
          ['payment-processing', null, 59n, 5n],
          ['dispute', row.id, 2500n, 227n],
        ]),
      );
    });
  });

  describe('backfill-fees', () => {
    const fill = async () => {
      const result = await backfill.execute(system, {});
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };

    it('queues the history in pages over several runs, then rests for a day', async () => {
      ordering.payments.clear();
      const total = FEE_BACKFILL_PAGE * 2 + 1;
      for (let i = 0; i < total; i += 1)
        ordering.payments.set(orderId(0x1000 + i), `pi_test_h${i}`);

      expect(await fill()).toEqual({ pages: 2, queued: FEE_BACKFILL_PAGE * 2 });
      later(300);
      expect(await fill()).toEqual({ pages: 1, queued: 1 });
      expect(fees.reads.size).toBe(total);
      expect(await fill()).toEqual({ pages: 0, queued: 0 });
      expect(ordering.capturedRequests.map((r) => r.after)).toEqual([
        null,
        orderId(0x1000 + FEE_BACKFILL_PAGE - 1),
        orderId(0x1000 + FEE_BACKFILL_PAGE * 2 - 1),
      ]);
      expect(ordering.capturedRequests.every((r) => r.window.from === null)).toBe(true);
      expect(reader.feeReads).toEqual([]);
    });

    it('settles an order without a card on its way, and only that one', async () => {
      const covered = orderId(0xa3);
      ordering.payments.set(covered, null);
      ordering.withoutCard.add(covered);
      await fill();
      const facts = await factsOf(ORDER, covered);
      expect(facts.map((fact) => fact.state)).toEqual(['waiting', 'read']);
    });

    it('a day later looks at the days since once more, a net under the event', async () => {
      await fill();
      const missed = orderId(0xa2);
      ordering.payments.set(missed, 'pi_test_0002');
      later(23 * 3600);
      expect(await fill()).toEqual({ pages: 0, queued: 0 });
      later(3600);

      expect(await fill()).toEqual({ pages: 1, queued: 1 });
      expect(ordering.capturedRequests.at(-1)?.window).toEqual({
        from: T0.subtract({ hours: 24 }),
        to: clock.now(),
      });
    });

    it('queues the disputes that withdrew money, not an inquiry', async () => {
      await disputes.insert(market, dispute(1));
      await disputes.insert(
        market,
        dispute(2, {
          ...mergeDisputeState(
            null,
            {
              status: 'warning_closed',
              reason: 'general',
              evidenceDueBy: null,
              fundsWithdrawn: false,
              fundsReinstated: false,
            },
            T0,
          ),
        }),
      );

      expect(await fill()).toEqual({ pages: 1, queued: 2 });
      expect(
        [...fees.reads.values()].filter((r) => r.kind === 'dispute').map((r) => r.providerRef),
      ).toEqual(['dp_test_1']);
    });
  });

  describe('reporting facade', () => {
    it('answers every order asked for once; one it does not know is waiting', async () => {
      await enqueue.execute(system, ORDER);
      reader.feeAnswers.set(PI, payment());
      await run();
      const unknown = orderId(0xee);

      const facts = await factsOf(ORDER, unknown, ORDER);
      expect(facts.map((f) => [f.orderId, f.state])).toEqual([
        [ORDER, 'read'],
        [unknown, 'waiting'],
      ]);
      expect(Object.keys(facts[0]!.charges[0]!).sort()).toEqual([
        'amount',
        'chargedAt',
        'currency',
        'disputeId',
        'feeChargeId',
        'kind',
        'tax',
      ]);
      const elsewhere = await facade.orderFeeFacts(otherSystem, { orderIds: [ORDER] });
      expect(elsewhere).toEqual(ok([{ orderId: ORDER, state: 'waiting', charges: [] }]));
    });

    it('a withdrawal whose fee is not read keeps the order waiting; an inquiry does not', async () => {
      await enqueue.execute(system, ORDER);
      reader.feeAnswers.set(PI, payment());
      await run();
      await disputes.insert(market, dispute(1, { fundsWithdrawn: false, fundsWithdrawnAt: null }));
      expect(await factsOf(ORDER)).toMatchObject([{ state: 'read' }]);
      await disputes.insert(market, dispute(2));
      expect(await factsOf(ORDER)).toMatchObject([{ state: 'waiting' }]);
    });

    it('answers the disputes with ids and money only, and whether they are of the payment', async () => {
      await enqueue.execute(system, ORDER);
      await disputes.insert(market, dispute(1));
      await disputes.insert(
        market,
        dispute(2, { status: 'lost', outcome: 'lost', paymentIntentRef: 'pi_test_other' }),
      );

      const facts = await facade.orderDisputeFacts(system, { orderIds: [ORDER] });
      expect(facts).toEqual(
        ok([
          {
            disputeId: dispute(1).id,
            orderId: ORDER,
            amount: 3000n,
            currency: currency.toUpperCase(),
            inquiry: false,
            closed: false,
            fundsWithdrawn: true,
            fundsReinstated: false,
            outcome: null,
            ofOrderPayment: true,
          },
          expect.objectContaining({
            disputeId: dispute(2).id,
            closed: true,
            outcome: 'lost',
            ofOrderPayment: false,
          }),
        ]),
      );
      expect(await facade.orderDisputeFacts(otherSystem, { orderIds: [ORDER] })).toEqual(ok([]));
    });

    it('refuses a malformed or oversized request', async () => {
      const many = Array.from({ length: 101 }, (_x, i) => orderId(i));
      for (const orderIds of [many, ['nope'], null, undefined] as never[]) {
        expect(await facade.orderFeeFacts(system, { orderIds })).toEqual(
          err({ code: 'validation.failed' }),
        );
        expect(await facade.orderDisputeFacts(system, { orderIds })).toEqual(
          err({ code: 'validation.failed' }),
        );
      }
    });
  });

  it('refuses every caller but the system, in all five use cases', async () => {
    await expectSystemOnly(code, (context) => enqueue.execute(context, ORDER));
    await expectSystemOnly(code, (context) => read.execute(context, {}));
    await expectSystemOnly(code, (context) => backfill.execute(context, {}));
    await expectSystemOnly(code, (context) => facade.orderFeeFacts(context, { orderIds: [ORDER] }));
    await expectSystemOnly(code, (context) =>
      facade.orderDisputeFacts(context, { orderIds: [ORDER] }),
    );
    expect(fees.reads.size).toBe(0);
  });

  it('the jobs run their use case with the context of the scheduler', async () => {
    const context = system as never;
    await backfillFeesJob(backfill).run(context);
    expect(fees.reads.size).toBe(1);
    reader.feeAnswers.set(PI, payment());
    await readFeesJob(read).run(context);
    expect(fees.charges.size).toBe(1);
  });
});
