import {
  FakeOrderMoney,
  FakeStripeBooks,
  ORDERS_DOWN_TEXT,
} from '../../../../test/support/money-check-fakes';
import {
  ACCOUNT,
  AMOUNT,
  buildTransferHarness,
  KEY,
  OTHER_SELLER,
  SELLER,
  T0,
} from '../../../../test/support/transfer-harness';
import type { MoneyCheckDay, MoneySubject } from '../contracts/payments-money-check.facade';
import { MONEY_CHECKS, type MoneyCheckName, type MoneyDifference } from '../domain/money-check';
import { StripeMoneyApiReader } from '../infrastructure/stripe-money-reader';
import type { MoneyCheckDependencies } from './money-check-dependencies';
import { CheckMoneyDay } from './use-cases/check-money-day.use-case';
import { LookAtMoneyAgain } from './use-cases/look-at-money-again.use-case';
import { RecordMissedTransfers } from './use-cases/record-missed-transfers.use-case';

// The nightly comparison with Stripe (accounting 1.3; payments.md 4.13), on both Market fixtures,
// over Stripe's REST answers: both directions, what is ours and what is another Market's, and a
// silence that is never taken for agreement.

const ORDER = '01990000-0000-7000-8000-0000000000a1';
const REFUND = '01990000-0000-7000-8000-0000000000a2';
const FEE = '01990000-0000-7000-8000-0000000000a3';
const DISPUTE = '01990000-0000-7000-8000-0000000000a4';
const OTHER = { AU: 'ZZ', ZZ: 'AU' } as const;

/** A captured charge as the list of movements shows it. */
const CHARGE = (currency: string) => ({
  id: 'ch_pi_1',
  object: 'charge',
  livemode: false,
  amount_captured: 4000,
  currency: currency.toLowerCase(),
  metadata: {},
  payment_intent: 'pi_1',
});

describe.each([['AU'], ['ZZ']] as const)('the money check in market %s', (code) => {
  const day = { from: T0.subtract({ hours: 24 }), to: T0 };
  const moved = T0.subtract({ hours: 12 });

  let h: ReturnType<typeof buildTransferHarness>;
  let stripe: FakeStripeBooks;
  let orders: FakeOrderMoney;
  let deps: MoneyCheckDependencies;
  let currency: string;

  beforeEach(async () => {
    h = buildTransferHarness(code);
    currency = h.facts.currency;
    stripe = new FakeStripeBooks();
    orders = new FakeOrderMoney();
    useKey('sk_test_0123');
    await h.seedAccount();
    // The transfer the webhook's own path reads is the one of the same books.
    h.transferGateway.readTransfer = (id) => {
      const body = stripe.objects.get(id)!;
      return Promise.resolve({
        ok: true as const,
        value: h.stripeTransfer({
          id,
          amountMinor: BigInt(body.amount as number),
          amountReversedMinor: BigInt(body.amount_reversed as number),
          destination: body.destination as string,
        }),
      });
    };
  });

  const useKey = (key: string | null) => {
    deps = {
      ...h.deps,
      stripeMoney: new StripeMoneyApiReader(key, stripe.fetch),
      orderMoney: orders,
    };
  };
  const deadline = T0.add({ minutes: 6 });
  const check = async (
    checks: readonly MoneyCheckName[] = MONEY_CHECKS,
  ): Promise<MoneyCheckDay> => {
    const result = await new CheckMoneyDay(h.gate, deps).execute(h.system, {
      ...day,
      checks,
      deadline,
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const again = async (...subjects: MoneySubject[]) => {
    const result = await new LookAtMoneyAgain(h.gate, deps).execute(h.system, {
      subjects,
      deadline,
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const learn = async (...transfers: string[]) => {
    const result = await new RecordMissedTransfers(h.gate, deps).execute(h.system, {
      transfers,
      deadline,
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value.recorded;
  };
  const found = async (name: MoneyCheckName): Promise<readonly MoneyDifference[]> => {
    const answer = (await check()).checks[name]!;
    if (answer.state !== 'done') throw new Error(answer.reason);
    return answer.differences;
  };
  const kinds = async (name: MoneyCheckName) => (await found(name)).map(({ kind }) => kind);

  // --- what Stripe holds
  const intent = (id: string, market: string | null = code) =>
    stripe.put({
      id,
      object: 'payment_intent',
      livemode: false,
      metadata: market === null ? {} : { market_id: market, order_id: ORDER },
    });
  const pay = (fields: Record<string, unknown> = {}, market: string | null = code) => {
    const pi = (fields.payment_intent as string | undefined) ?? 'pi_1';
    const charge = {
      id: `ch_${pi}`,
      object: 'charge',
      livemode: false,
      amount_captured: 4000,
      currency: currency.toLowerCase(),
      metadata: {},
      payment_intent: pi,
      billing_details: { email: 'buyer@example.test' },
      ...fields,
    };
    const held = intent(pi, market);
    held.latest_charge = charge.id;
    return stripe.move('charge', charge, moved);
  };
  const giveBack = (fields: Record<string, unknown> = {}, type = 'refund') =>
    stripe.move(
      type,
      {
        id: 're_1',
        object: 'refund',
        status: 'succeeded',
        amount: 1500,
        currency: currency.toLowerCase(),
        metadata: { market_id: code, refund_id: REFUND },
        payment_intent: 'pi_1',
        ...fields,
      },
      moved,
    );
  const send = (fields: Record<string, unknown> = {}, type = 'transfer') =>
    stripe.move(
      type,
      {
        id: 'tr_test_0001',
        object: 'transfer',
        livemode: false,
        amount: Number(AMOUNT),
        amount_reversed: 0,
        currency: currency.toLowerCase(),
        destination: ACCOUNT,
        metadata: { mp_key: KEY, market_id: code },
        ...fields,
      },
      moved,
    );

  // --- what our books hold
  const order = (fields: Partial<FakeOrderMoney['payments'][number]> = {}) =>
    orders.payments.push({
      orderId: ORDER,
      paymentIntentId: 'pi_1',
      paymentState: 'captured',
      cardMinor: 4000n,
      currency,
      at: moved,
      ...fields,
    });
  const refund = (fields: Partial<FakeOrderMoney['refunds'][number]> = {}) =>
    orders.refunds.push({
      refundId: REFUND,
      orderId: ORDER,
      cardState: 'succeeded',
      cardMinor: 1500n,
      currency,
      stripeRefundId: 're_1',
      at: moved,
      ...fields,
    });
  const transfer = async (fields: Record<string, unknown> = {}) => {
    await h.transfers.insert(h.market, {
      id: '01990000-0000-7000-8000-0000000000e9',
      instructionKey: KEY,
      sellerId: SELLER,
      accountRef: ACCOUNT,
      amountMinor: AMOUNT,
      currency,
      reference: '01990000-0000-7000-8000-0000000000e1',
      state: 'executed',
      providerTransferRef: 'tr_test_0001',
      failureCode: null,
      reversedMinor: 0n,
      sendCount: 1,
      leaseUntil: moved,
      abandonedAt: null,
      fenceBreachedAt: null,
      executedAt: moved,
      createdAt: moved,
      updatedAt: moved,
      version: 1,
      ...fields,
    } as never);
  };
  const fee = (fields: Record<string, unknown> = {}) =>
    h.deps.fees.insertCharge(h.market, {
      id: FEE,
      kind: 'payment-processing',
      orderId: ORDER,
      disputeId: null,
      amountMinor: 98n,
      taxMinor: null,
      currency,
      providerBalanceTxnRef: 'txn_1',
      chargedAt: moved,
      recordedAt: moved,
      ...fields,
    });

  /** The movements Stripe lists on a dispute: taken (below zero), given back (above). */
  const moves = (...amounts: number[]) =>
    amounts.map((amount, index) => ({
      id: `txn_dp_${index}`,
      object: 'balance_transaction',
      amount,
      currency: currency.toLowerCase(),
      reporting_category: amount < 0 ? 'dispute' : 'dispute_reversal',
    }));
  const contest = (
    fields: Record<string, unknown> = {},
    movement: Record<string, unknown> = {},
  ) => {
    intent('pi_1');
    return stripe.move(
      'adjustment',
      {
        id: 'dp_1',
        object: 'dispute',
        livemode: false,
        amount: 4000,
        currency: currency.toLowerCase(),
        payment_intent: 'pi_1',
        balance_transactions: moves(-4000),
        evidence: { customer_name: 'A buyer' },
        ...fields,
      },
      moved,
      movement,
    );
  };
  const dispute = (fields: Record<string, unknown> = {}) =>
    h.deps.disputes.insert(h.market, {
      id: DISPUTE,
      providerDisputeId: 'dp_1',
      orderId: ORDER,
      paymentIntentRef: 'pi_1',
      amountMinor: 4000n,
      currency,
      status: 'needs_response',
      reason: 'fraudulent',
      evidenceDueBy: null,
      fundsWithdrawn: true,
      fundsWithdrawnAt: moved,
      fundsReinstated: false,
      fundsReinstatedAt: null,
      outcome: null,
      openedAt: moved,
      createdAt: moved,
      updatedAt: moved,
      lastReadAt: moved,
      version: 1,
      ...fields,
    } as never);
  const returned = { fundsReinstated: true, fundsReinstatedAt: moved };

  it('agrees on a day where both sides say the same, and says what it compared', async () => {
    pay().fee = 98;
    order();
    await fee();
    giveBack();
    refund();
    send();
    await transfer();
    contest();
    await dispute();
    // Between the platform and its bank, and Stripe's own bill: in no book of ours.
    stripe.move('payout', { id: 'po_1', object: 'payout' }, moved);
    stripe.move('stripe_fee', null, moved);

    const answer = await check();
    for (const name of MONEY_CHECKS) {
      expect([name, answer.checks[name]]).toEqual([
        name,
        { state: 'done', compared: name === 'stripe-fees' ? 4 : 1, differences: [] },
      ]);
    }
    expect(answer.movedTransferKeys).toEqual([KEY]);
    // GET only, page by page, and nothing asked one by one while all agrees.
    expect(new Set(stripe.calls)).toEqual(new Set(['GET balance_transactions']));
    expect(h.securityEvents.events).toEqual([]);
  });

  it('runs only the checks it is asked for', async () => {
    order();
    await transfer({ state: 'abandoned', providerTransferRef: null, executedAt: null });
    send();
    const answer = await check(['refunds']);
    expect(answer).toEqual({
      checks: { refunds: { state: 'done', compared: 0, differences: [] } },
      movedTransferKeys: [],
      learnableTransfers: [],
    });
    expect(stripe.calls).toEqual(['GET balance_transactions']);
  });

  it('agrees on an empty day', async () => {
    expect((await check()).checks['buyer-payments']).toEqual({
      state: 'done',
      compared: 0,
      differences: [],
    });
  });

  describe('buyer payments', () => {
    it('tells money no order knows, without naming an order', async () => {
      pay();
      expect(await found('buyer-payments')).toEqual([
        {
          check: 'buyer-payments',
          kind: 'only-at-stripe',
          subjectType: 'stripe-object',
          subjectRef: 'ch_pi_1',
          providerRef: 'ch_pi_1',
          sellerIds: [],
          orderId: null,
          ours: null,
          stripe: { amountMinor: 4000n, currency, state: 'captured' },
        },
      ]);
    });

    it('tells an order paid by card that Stripe never charged', async () => {
      order();
      expect(await found('buyer-payments')).toMatchObject([
        { kind: 'only-here', subjectType: 'order', subjectRef: ORDER, providerRef: null },
      ]);
    });

    it('asks Stripe for the payment before it calls an order unpaid', async () => {
      order();
      const charge = pay();
      charge.created = Math.floor(day.from.epochMilliseconds / 1000) - 10;
      expect(await found('buyer-payments')).toEqual([]);
      expect(stripe.calls).toContain('GET payment_intents/pi_1');
    });

    it.each([
      ['amount', { cardMinor: 3999n }],
      ['currency', { currency: 'EUR' }],
      ['state', { paymentState: 'voided' }],
    ] as const)('tells another %s', async (kind, ours) => {
      pay();
      order(ours);
      expect(await found('buyer-payments')).toMatchObject([
        { kind, subjectRef: ORDER, providerRef: 'ch_pi_1', orderId: ORDER },
      ]);
    });

    it('compares what the card paid: an order paid with store credit alone is not looked for', async () => {
      order({ cardMinor: 0n, paymentIntentId: null });
      expect(await found('buyer-payments')).toEqual([]);
    });

    it('does not tell a row that was written while the day was read', async () => {
      pay();
      const read = orders.cardPayments.bind(orders);
      let reads = 0;
      orders.cardPayments = (context, request) => {
        reads += 1;
        if (reads === 2) order();
        return read(context, request);
      };
      expect(await found('buyer-payments')).toEqual([]);
    });
  });

  describe('whose money it is', () => {
    it.each([
      ['another Market that exists', OTHER[code], []],
      ['no Market', null, ['only-at-stripe']],
      ['a Market nobody knows', 'XX', ['only-at-stripe']],
    ] as const)('handles money tagged for %s', async (_name, tag, expected) => {
      pay({}, tag);
      expect(await kinds('buyer-payments')).toEqual(expected);
    });

    it('tells our own payment under the tag of another Market', async () => {
      pay({}, OTHER[code]);
      order();
      expect(await kinds('buyer-payments')).toEqual(['market']);
    });

    it.each([
      // The same account can be stored in two Markets: told, but nobody is held for it.
      ['another Market', OTHER[code], []],
      ['no Market', undefined, [SELLER]],
      ['a Market nobody knows', 'XX', [SELLER]],
    ])('tells a transfer to one of our sellers tagged for %s', async (_name, tag, sellerIds) => {
      send({ metadata: { market_id: tag } });
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'only-at-stripe', subjectRef: 'tr_test_0001', sellerIds },
      ]);
    });

    it('takes no key that is not one of ours', async () => {
      send({ metadata: { mp_key: `${KEY} or so`, market_id: code } });
      expect(await found('seller-transfers')).toMatchObject([{ kind: 'only-at-stripe' }]);
    });

    it('never takes a seller from what Stripe says', async () => {
      send({
        destination: 'acct_somebody_else',
        metadata: { market_id: code, seller_id: SELLER, payout_id: KEY },
      });
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'only-at-stripe', sellerIds: [] },
      ]);
    });
  });

  describe('refunds', () => {
    beforeEach(() => {
      intent('pi_1');
    });

    it('tells a refund made by hand at Stripe', async () => {
      giveBack({ id: 're_9', metadata: {} });
      expect(await found('refunds')).toMatchObject([
        { kind: 'only-at-stripe', subjectRef: 're_9', orderId: null },
      ]);
    });

    it.each([
      ['amount', { cardMinor: 1400n }, {}],
      ['state', { cardState: 'pending' }, {}],
      ['state', {}, { status: 'failed' }],
    ] as const)('tells another %s', async (kind, ours, theirs) => {
      giveBack(theirs, 'status' in theirs ? 'refund_failure' : 'refund');
      refund(ours);
      expect(await found('refunds')).toMatchObject([
        { kind, subjectType: 'refund', subjectRef: REFUND, orderId: ORDER },
      ]);
    });

    it('tells a second refund under our refund, and still looks for the first', async () => {
      giveBack();
      refund({ stripeRefundId: 're_2' });
      expect(await found('refunds')).toMatchObject([
        { kind: 'reference', subjectRef: REFUND, providerRef: 're_1' },
        { kind: 'only-here', subjectRef: REFUND, providerRef: null },
      ]);
    });

    it('tells a refund of ours that Stripe does not have', async () => {
      refund();
      expect(await kinds('refunds')).toEqual(['only-here']);
    });
  });

  describe('seller transfers', () => {
    it('tells a transfer found on a refused row, and leaves the row as it is', async () => {
      send();
      await transfer({
        state: 'refused',
        failureCode: 'provider-refused',
        providerTransferRef: null,
        executedAt: null,
      });
      expect(await found('seller-transfers')).toMatchObject([
        {
          kind: 'state',
          subjectType: 'payout',
          subjectRef: KEY,
          sellerIds: [SELLER],
          ours: { state: 'refused' },
          stripe: { state: 'executed' },
        },
      ]);
      expect(h.row()).toMatchObject({ state: 'refused', version: 1 });
    });

    it('tells an executed transfer that Stripe does not have', async () => {
      await transfer();
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'only-here', subjectRef: KEY, sellerIds: [SELLER] },
      ]);
    });

    it('tells a second transfer under the key of the first', async () => {
      send();
      send({ id: 'tr_twin' });
      await transfer();
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'reference', subjectRef: KEY, providerRef: 'tr_twin' },
      ]);
    });

    it('still looks for the first transfer when only the second one moved', async () => {
      send({ id: 'tr_twin' });
      await transfer();
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'reference', subjectRef: KEY, providerRef: 'tr_twin' },
        { kind: 'only-here', subjectRef: KEY, providerRef: null },
      ]);
    });

    it('names the payout and the seller of a transfer of ours that cannot be read', async () => {
      const moves = send({ amount: 'much' });
      moves.created = Math.floor(day.from.epochMilliseconds / 1000) - 10;
      await transfer();
      expect(await found('seller-transfers')).toMatchObject([
        {
          kind: 'unreadable',
          subjectType: 'payout',
          subjectRef: KEY,
          providerRef: 'tr_test_0001',
          sellerIds: [SELLER],
        },
      ]);
    });

    it('says that a key given up before anything was sent is of no money of ours', async () => {
      send();
      await transfer({
        state: 'abandoned',
        sellerId: null,
        accountRef: null,
        amountMinor: null,
        currency: null,
        reference: null,
        providerTransferRef: null,
        executedAt: null,
        sendCount: 0,
        abandonedAt: moved,
      });
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'state', ours: { amountMinor: 0n, state: 'abandoned' }, sellerIds: [SELLER] },
      ]);
    });

    it('names both sellers when the money went to the account of another', async () => {
      await h.seedAccount({ accountRef: 'acct_test_0002' }, OTHER_SELLER);
      send({ destination: 'acct_test_0002' });
      await transfer();
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'account', sellerIds: [SELLER, OTHER_SELLER] },
      ]);
    });

    it('waits while the send is still in flight', async () => {
      send();
      await transfer({
        state: 'sending',
        providerTransferRef: null,
        executedAt: null,
        leaseUntil: T0.add({ seconds: 30 }),
      });
      expect(await kinds('seller-transfers')).toEqual([]);
      expect(h.row()!.state).toBe('sending');
    });

    it('tells a transfer whose event never came, and records it only when asked', async () => {
      send();
      await transfer({
        state: 'abandoned',
        providerTransferRef: null,
        executedAt: null,
        abandonedAt: moved,
      });
      const answer = await check();
      expect(answer.checks['seller-transfers']).toMatchObject({ differences: [{ kind: 'state' }] });
      expect(answer.learnableTransfers).toEqual(['tr_test_0001']);
      // The comparison itself wrote nothing.
      expect(h.row()).toMatchObject({ state: 'abandoned', version: 1 });
      expect(h.audit.rows).toEqual([]);

      expect(await learn('tr_test_0001', 'tr_test_0001')).toBe(1);
      expect(h.row()).toMatchObject({ state: 'executed', providerTransferRef: 'tr_test_0001' });
      expect(h.audit.rows.map(({ action, after }) => [action, after])).toContainEqual([
        'payments.transfer.fence-breached',
        { sellerId: SELLER, path: 'money-check' },
      ]);
      // The next look finds both sides agreed, and there is nothing left to learn.
      expect(await kinds('seller-transfers')).toEqual([]);
      expect(await learn('tr_test_0001')).toBe(0);
    });

    it('records what Stripe took back when that event never came', async () => {
      send();
      send({ amount_reversed: 2000 }, 'transfer_refund');
      await transfer();
      expect(await found('seller-transfers')).toMatchObject([
        { kind: 'reversed', ours: { amountMinor: 0n }, stripe: { amountMinor: 2000n } },
      ]);
      expect(h.row()!.reversedMinor).toBe(0n);
      expect(await learn('tr_test_0001')).toBe(1);
      expect(h.row()!.reversedMinor).toBe(2000n);
      expect(h.audit.rows.map(({ action, after }) => [action, after])).toEqual([
        ['payments.transfer.reversal-recorded', { sellerId: SELLER, path: 'money-check' }],
      ]);
    });

    it('stops recording when Stripe does not answer, and refuses what is no transfer', async () => {
      send();
      await transfer({ state: 'abandoned', providerTransferRef: null, executedAt: null });
      h.transferGateway.readTransfer = () =>
        Promise.resolve({
          ok: false as const,
          error: { code: 'payment.provider-unavailable' as const },
        });
      expect(await learn('tr_test_0001')).toBe(0);
      expect(h.row()).toMatchObject({ state: 'abandoned', version: 1 });
      const useCase = new RecordMissedTransfers(h.gate, deps);
      for (const transfers of [['ch_1'], Array<string>(101).fill('tr_1')]) {
        expect(await useCase.execute(h.system, { transfers, deadline })).toEqual({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
      expect(await useCase.execute(h.anonymous, { transfers: [], deadline })).toMatchObject({
        error: { code: 'access.denied' },
      });
    });

    it('records nothing when the transfer is not exactly the one asked for', async () => {
      send({ amount: Number(AMOUNT) + 1 });
      await transfer({
        state: 'abandoned',
        providerTransferRef: null,
        executedAt: null,
        abandonedAt: moved,
      });
      const answer = await check();
      expect(answer.checks['seller-transfers']).toMatchObject({
        differences: [{ kind: 'amount' }, { kind: 'state' }],
      });
      expect(answer.learnableTransfers).toEqual([]);
      expect(h.row()).toMatchObject({ state: 'abandoned', version: 1 });
    });
  });

  describe('Stripe fees', () => {
    it('tells a fee we never read, and one Stripe does not have', async () => {
      pay().fee = 98;
      await fee({ providerBalanceTxnRef: 'txn_77' });
      expect(await found('stripe-fees')).toMatchObject([
        { kind: 'only-at-stripe', subjectRef: 'txn_1', stripe: { amountMinor: 98n } },
        { kind: 'only-here', subjectType: 'fee', subjectRef: FEE },
      ]);
    });

    it('tells another amount, and a fee on money that carries none', async () => {
      pay().fee = 97;
      await fee();
      send().fee = 5;
      expect(await found('stripe-fees')).toMatchObject([
        { kind: 'only-at-stripe', subjectRef: 'txn_2' },
        { kind: 'amount', subjectRef: FEE, orderId: ORDER },
      ]);
    });

    it('reads the fee of a dispute', async () => {
      contest({}, { fee: 2500 });
      await fee({ kind: 'dispute', disputeId: DISPUTE, amountMinor: 2500n });
      expect(await found('stripe-fees')).toEqual([]);
    });

    it.each<[string, MoneyCheckName | null, () => void]>([
      ['a type nobody knows', null, () => void stripe.move('magic', null, moved)],
      [
        'an adjustment without a dispute',
        'disputes',
        () => void stripe.move('adjustment', null, moved),
      ],
      [
        'a dispute without its movements',
        'disputes',
        () => void contest({ balance_transactions: undefined }),
      ],
      [
        'money of a dispute of a kind nobody knows',
        'disputes',
        () =>
          void contest({
            balance_transactions: [{ ...moves(-4000)[0], reporting_category: 'magic' }],
          }),
      ],
      ['a charge without an amount', 'buyer-payments', () => void pay({ amount_captured: 'much' })],
      ['a refund without a state', 'refunds', () => void giveBack({ status: 'odd' })],
      ['a transfer to nobody', 'seller-transfers', () => void send({ destination: null })],
      ['a payment without its fee', 'buyer-payments', () => void (pay().fee = 'none')],
    ])('tells %s, also in the check it belongs to', async (_name, own, put) => {
      put();
      const { checks } = await check();
      for (const name of MONEY_CHECKS) {
        const told = name === 'stripe-fees' || name === own;
        expect([name, checks[name]]).toMatchObject([
          name,
          {
            state: 'done',
            differences: told
              ? [
                  {
                    check: name,
                    kind: 'unreadable',
                    subjectType: 'stripe-object',
                    subjectRef: 'txn_1',
                    ours: null,
                    stripe: null,
                  },
                ]
              : [],
          },
        ]);
      }
    });
  });

  describe('disputes', () => {
    it('tells money the bank took for a dispute we do not know', async () => {
      contest();
      expect(await found('disputes')).toEqual([
        {
          check: 'disputes',
          kind: 'only-at-stripe',
          subjectType: 'stripe-object',
          subjectRef: 'dp_1',
          providerRef: 'dp_1',
          sellerIds: [],
          orderId: null,
          ours: null,
          stripe: { amountMinor: 4000n, currency, state: 'taken' },
        },
      ]);
    });

    it('tells a dispute Stripe does not have, once, also when both its moves are of the day', async () => {
      await dispute(returned);
      expect(await found('disputes')).toMatchObject([
        {
          kind: 'only-here',
          subjectType: 'dispute',
          subjectRef: DISPUTE,
          providerRef: null,
          orderId: ORDER,
          ours: { amountMinor: 4000n, state: 'returned' },
        },
      ]);
    });

    it('asks Stripe for the dispute before it calls it unknown there', async () => {
      await dispute({ ...returned, fundsWithdrawnAt: day.from.subtract({ hours: 24 }) });
      contest({ balance_transactions: moves(-4000, 4000) }).created =
        Math.floor(day.from.epochMilliseconds / 1000) - 10;
      expect(await found('disputes')).toEqual([]);
      expect(stripe.calls).toContain('GET disputes/dp_1');
    });

    it.each<
      [string, MoneyDifference['kind'], number[], Record<string, unknown>, Record<string, unknown>]
    >([
      ['another amount taken', 'amount', [-3999], {}, { amountMinor: 3999n, state: 'taken' }],
      [
        'money that came back and that we do not know of',
        'state',
        [-4000, 4000],
        {},
        { amountMinor: 4000n, state: 'returned' },
      ],
      [
        'only a part that came back',
        'state',
        [-4000, 1000],
        returned,
        { amountMinor: 4000n, state: 'part-returned' },
      ],
      [
        'a part that came back and that we do not know of',
        'state',
        [-4000, 1000],
        {},
        { amountMinor: 4000n, state: 'part-returned' },
      ],
      [
        'money that was taken again',
        'state',
        [-4000, 4000, -4000],
        returned,
        { amountMinor: 8000n, state: 'part-returned' },
      ],
    ])('tells %s', async (_name, kind, amounts, ours, there) => {
      contest({ balance_transactions: moves(...amounts) });
      await dispute(ours);
      expect(await found('disputes')).toContainEqual(
        expect.objectContaining({
          kind,
          subjectRef: DISPUTE,
          providerRef: 'dp_1',
          orderId: ORDER,
          stripe: { currency, ...there },
        }),
      );
    });

    it('tells another currency', async () => {
      contest();
      await dispute({ currency: 'EUR' });
      expect(await kinds('disputes')).toEqual(['currency']);
    });

    it('compares where the money is, not how much, when the balance has another currency', async () => {
      contest({
        balance_transactions: moves(-2711).map((move) => ({ ...move, currency: 'eur' })),
      });
      await dispute();
      expect(await found('disputes')).toEqual([]);
    });

    it('says nothing of an inquiry, whose money never moved, or of a dispute of another Market', async () => {
      contest({ id: 'dp_2', balance_transactions: [] });
      await dispute({ fundsWithdrawn: false, fundsWithdrawnAt: null });
      contest({ id: 'dp_3', metadata: { market_id: OTHER[code] } });
      expect(await found('disputes')).toEqual([]);
    });

    it('looks at one again by its own id', async () => {
      const subject: MoneySubject = {
        check: 'disputes',
        kind: 'state',
        subjectType: 'dispute',
        subjectRef: DISPUTE,
        providerRef: 'dp_1',
      };
      contest({ balance_transactions: moves(-4000, 4000) });
      await dispute();
      expect(await again(subject)).toMatchObject([
        { state: 'judged', differences: [{ kind: 'state' }] },
      ]);
      await h.deps.disputes.update(
        h.market,
        DISPUTE,
        1,
        { ...(await h.deps.disputes.findByRef(h.market, 'dp_1'))!, ...returned },
        T0,
      );
      expect(await again(subject)).toEqual([
        { state: 'judged', differences: [], learnableTransfer: null },
      ]);
    });
  });

  describe('a check that did not run', () => {
    const reasons = async () =>
      Object.values((await check()).checks).map((answer) =>
        answer.state === 'not-run' ? answer.reason : answer.state,
      );
    const all = (reason: string) => MONEY_CHECKS.map(() => reason);

    it.each([401, 403, 429, 500, 404])('is not run when Stripe answers %s', async (status) => {
      stripe.failing.set('balance_transactions', status);
      expect(await reasons()).toEqual(all('provider-unavailable'));
    });

    it.each([
      [null, 'no-key'],
      ['whatever', 'no-key'],
    ])('asks nothing with the key %s', async (key, reason) => {
      useKey(key);
      expect(await reasons()).toEqual(all(reason));
      expect(stripe.calls).toEqual([]);
    });

    it('does not take every 404 for "there is none"', async () => {
      await transfer();
      stripe.failing.set('transfers', 404);
      expect((await check()).checks['seller-transfers']).toEqual({
        state: 'not-run',
        reason: 'provider-unavailable',
      });
    });

    it('stops at the first object of the other mode than the key', async () => {
      pay({ livemode: true });
      expect(await reasons()).toEqual(all('live-mode'));
      useKey('sk_live_0123');
      pay();
      expect(await reasons()).toEqual(all('live-mode'));
    });

    it('stops at the deadline', async () => {
      h.clock.set(deadline);
      expect(await reasons()).toEqual(all('out-of-time'));
      expect(stripe.calls).toEqual([]);
    });

    it('leaves the transfer to learn for the next time when Stripe goes silent after it', async () => {
      send();
      await transfer({ state: 'abandoned', providerTransferRef: null, executedAt: null });
      refund();
      stripe.failing.set('refunds', 429);
      const answer = await check();
      expect(answer.checks.refunds).toMatchObject({ state: 'not-run' });
      expect(answer.learnableTransfers).toEqual(['tr_test_0001']);
      expect(h.row()).toMatchObject({ state: 'abandoned', version: 1 });
    });

    it('stops the checks that ask one by one when Stripe goes silent, and asks no more', async () => {
      await transfer();
      order();
      refund();
      stripe.failing.set('transfers', 429);
      expect(await reasons()).toEqual([
        'provider-unavailable',
        'provider-unavailable',
        'provider-unavailable',
        'done',
        'done',
      ]);
      expect(stripe.calls.filter((call) => !call.includes('balance_transactions'))).toEqual([
        'GET transfers/tr_test_0001',
      ]);
    });

    it('runs the other checks when ordering does not answer, and logs no error text', async () => {
      pay();
      orders.down = true;
      const written: string[] = [];
      const log = jest
        .spyOn(process.stderr, 'write')
        .mockImplementation((text) => (written.push(String(text)), true));
      const answer = await reasons();
      log.mockRestore();
      expect(answer).toEqual(['done', 'books-unavailable', 'books-unavailable', 'done', 'done']);
      expect(written.join('')).toContain('payments.money-check.failed');
      expect(written.join('')).not.toContain(ORDERS_DOWN_TEXT);
    });
  });

  describe('looking again', () => {
    const subject = (fields: Partial<MoneySubject> = {}): MoneySubject => ({
      check: 'buyer-payments',
      kind: 'only-at-stripe',
      subjectType: 'stripe-object',
      subjectRef: 'ch_pi_1',
      providerRef: 'ch_pi_1',
      ...fields,
    });

    it('still finds what is still so, and nothing once our side has it', async () => {
      pay();
      expect(await again(subject())).toMatchObject([
        { state: 'judged', differences: [{ kind: 'only-at-stripe', subjectRef: 'ch_pi_1' }] },
      ]);
      order();
      expect(await again(subject())).toEqual([
        { state: 'judged', differences: [], learnableTransfer: null },
      ]);
    });

    it('keeps what Stripe showed when it then denies the object', async () => {
      pay();
      stripe.objects.delete('ch_pi_1');
      const listed = stripe.transactions[0]!;
      listed.source = CHARGE(currency);
      expect(await kinds('buyer-payments')).toEqual(['only-at-stripe']);
      expect(await again(subject())).toEqual([{ state: 'unknown' }]);
    });

    it('reads a movement again, and lets it go once it can be read', async () => {
      const odd = pay({ amount_captured: null });
      const movement = subject({ kind: 'unreadable', subjectRef: 'txn_1', providerRef: 'txn_1' });
      expect(await again(movement)).toMatchObject([{ differences: [{ kind: 'unreadable' }] }]);
      stripe.objects.get('ch_pi_1')!.amount_captured = 4000;
      expect(await again(movement)).toMatchObject([{ differences: [{ kind: 'only-at-stripe' }] }]);
      order();
      expect(await again(movement)).toMatchObject([{ state: 'judged', differences: [] }]);
      odd.type = 'topup';
      expect(await again(movement)).toMatchObject([{ state: 'judged', differences: [] }]);
    });

    it('names a transfer to learn', async () => {
      send();
      await transfer({ state: 'abandoned', providerTransferRef: null, executedAt: null });
      const payout = subject({
        check: 'seller-transfers',
        kind: 'state',
        subjectType: 'payout',
        subjectRef: KEY,
        providerRef: 'tr_test_0001',
      });
      expect(await again(payout)).toMatchObject([{ learnableTransfer: 'tr_test_0001' }]);
      expect(h.row()).toMatchObject({ state: 'abandoned', version: 1 });
    });

    it('finds a payment through its order', async () => {
      order();
      const ofOrder = subject({
        kind: 'only-here',
        subjectType: 'order',
        subjectRef: ORDER,
        providerRef: null,
      });
      expect(await again(ofOrder)).toMatchObject([{ differences: [{ kind: 'only-here' }] }]);
      pay();
      expect(await again(ofOrder)).toMatchObject([{ state: 'judged', differences: [] }]);
    });

    it('does not know when Stripe is silent or cannot be read', async () => {
      pay({ amount_captured: null });
      expect(await again(subject())).toEqual([{ state: 'unknown' }]);
      stripe.failing.set('charges', 503);
      expect(await again(subject(), subject())).toEqual([
        { state: 'unknown' },
        { state: 'unknown' },
      ]);
    });
  });

  it('answers the system only, and refuses a window that is none', async () => {
    const useCase = new CheckMoneyDay(h.gate, deps);
    const checks = MONEY_CHECKS;
    expect(await useCase.execute(h.anonymous, { ...day, checks, deadline })).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    for (const request of [
      { from: T0, to: T0, checks, deadline },
      { ...day, checks: [], deadline },
      { ...day, checks: ['other' as MoneyCheckName], deadline },
    ]) {
      expect(await useCase.execute(h.system, request)).toEqual({
        ok: false,
        error: { code: 'validation.failed' },
      });
    }
  });

  it('calls Stripe outside every unit of work', async () => {
    const original = stripe.fetch;
    const depths: number[] = [];
    deps = {
      ...deps,
      stripeMoney: new StripeMoneyApiReader('sk_test_1', (url, init) => {
        depths.push(h.units.depth);
        return original(url, init);
      }),
    };
    send();
    await transfer({ reversedMinor: 1n });
    await check();
    expect(depths.length).toBeGreaterThan(1);
    expect(new Set(depths)).toEqual(new Set([0]));
  });
});
