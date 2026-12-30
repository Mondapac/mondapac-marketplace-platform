import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeCommissionDocumentCipher,
  MemoryCommissionDocuments,
  MemoryCommissionPostings,
} from '../../../../test/support/commission-document-fakes';
import { ScriptedAccess } from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { DOCUMENT_STUCK_ATTEMPTS } from '../../../platform/issued-documents/document-tasks';
import {
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
} from '../contracts/permissions';
import type { CommissionDocumentParty } from '../domain/commission-document';
import { isCredit, type LedgerKind } from '../domain/ledger';
import type { Payout, PayoutItem } from '../domain/payout';
import {
  issueCommissionInvoices,
  issueCommissionNotes,
  type CommissionDocumentDependencies,
} from './commission-document-flow';
import { viewCommissionInvoice } from './commission-document-read-flow';

// Mondapac's invoices for commission in memory (tax 3.5), on both Market fixtures.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const T0 = Temporal.Instant.from('2026-12-27T15:30:00Z');
const SELLER = id<'Seller'>(0xa);
const OTHER = id<'Seller'>(0xb);
const order = (n: number) => id<'SellerOrder'>(0x100 + n);
const refund = (n: number) => id<'Refund'>(0x200 + n);
const NOTHING = { issued: 0, issuerMissing: false, failed: [], stuck: [] };

describe.each([
  { code: 'AU', currency: 'AUD', taxBps: 1000 },
  { code: 'ZZ', currency: 'JPY', taxBps: 800 },
] as const)('commission invoices in Market $code', ({ code, currency, taxBps }) => {
  const market = testMarketContext(code, 'default');
  const system: CallContext = testCallContext(market, 'system');
  let clock: FixedClock;
  let documents: MemoryCommissionDocuments;
  let postings: MemoryCommissionPostings;
  let payouts: Map<string, { payout: Payout; items: readonly PayoutItem[] }>;
  let access: ScriptedAccess;
  let cipher: FakeCommissionDocumentCipher;
  let gate: { invoices: boolean; notes: boolean };
  let rule: { returnedCommission: 'own-document' | 'next-invoice'; maxWaitDays: number };
  let issuer: CommissionDocumentParty | null;
  let seller: CommissionDocumentParty | null;
  let sellerReads: number;
  let locks: number;
  let deps: CommissionDocumentDependencies;

  const taxOn = (amount: bigint) => (amount * BigInt(taxBps) + 5000n) / 10_000n;
  const row = (
    n: number,
    kind: LedgerKind,
    amountMinor: bigint,
    over: { rateBps?: number; baseAmount?: bigint; sourceId?: string } = {},
  ) => {
    postings.rows.push({
      sellerOrderId: order(n),
      orderId: id<'Order'>(0x300 + n),
      ...{ kind, amountMinor, rateBps: null, baseAmount: null, sourceId: null, ...over },
      occurredAtMs: clock.now().epochMilliseconds,
      recordedAtMs: clock.now().epochMilliseconds,
    });
  };
  /** A paid seller order at 15 %; `taxed` false: placed before Mondapac's registration. */
  const sale = (n: number, goods: bigint, taxed = true) => {
    const commission = (goods * 1500n) / 10_000n;
    row(n, 'sale', goods);
    row(n, 'commission', commission, { rateBps: 1500, baseAmount: goods });
    if (taxed) {
      row(n, 'commission-tax', taxOn(commission), { rateBps: taxBps, baseAmount: commission });
    }
  };
  /** A refund of `goods`, posted with the task it owes, as the ledger does. */
  const refunded = async (n: number, r: number, goods: bigint) => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const commission = (goods * 1500n) / 10_000n;
    const sourceId = refund(r);
    row(n, 'refund-sale', goods, { sourceId });
    row(n, 'refund-commission', commission, { rateBps: 1500, baseAmount: goods, sourceId });
    row(n, 'refund-commission-tax', taxOn(commission), {
      ...{ rateBps: taxBps, baseAmount: commission, sourceId },
    });
    await documents.oweReturn(
      market,
      { refundId: sourceId, sellerId: SELLER, sellerOrderId: order(n) },
      clock.now(),
    );
  };
  const worth = (n: number) =>
    postings.rows
      .filter(({ sellerOrderId }) => sellerOrderId === order(n))
      .reduce((sum, e) => sum + (isCredit(e.kind) ? e.amountMinor : -e.amountMinor), 0n);
  /** A final payout of these orders as they are worth now. */
  const paidOut = async (p: number, orders: readonly number[], settle = true) => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const payout = {
      ...{ id: id<'Payout'>(0x400 + p), sellerId: SELLER, currency, createdAt: clock.now() },
      state: 'paid',
    } as unknown as Payout;
    const items = orders.map((n) => ({ sellerOrderId: order(n), amount: worth(n) }));
    payouts.set(payout.id, { payout, items });
    for (const { sellerOrderId } of items) postings.held.add(sellerOrderId);
    if (settle) await documents.oweInvoice(market, payout, clock.now());
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    return payout;
  };
  const unwrap = <T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false }) => {
    if (!result.ok) throw new Error('a job never refuses');
    return result.value;
  };
  const invoices = async () => unwrap(await issueCommissionInvoices(deps, system));
  const notes = async () => unwrap(await issueCommissionNotes(deps, system));
  /** Every posting that has a document, each once (the fake throws on a second). */
  const documented = () =>
    documents.lines().map(({ sellerOrderId, refundId }) => `${sellerOrderId}|${refundId ?? ''}`);

  beforeEach(() => {
    clock = new FixedClock(T0);
    documents = new MemoryCommissionDocuments();
    postings = new MemoryCommissionPostings();
    payouts = new Map();
    access = new ScriptedAccess();
    access.zonesBySeller.set(SELLER, { zone: 'Australia/Brisbane' } as never);
    cipher = new FakeCommissionDocumentCipher();
    gate = { invoices: true, notes: true };
    rule = { returnedCommission: 'own-document', maxWaitDays: 28 };
    issuer = { legalName: 'Mondapac Pty Ltd', businessNumber: { scheme: 'abn', number: '1' } };
    seller = { legalName: 'Al Noor Pty Ltd', businessNumber: { scheme: 'abn', number: '2' } };
    sellerReads = 0;
    locks = 0;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      payouts: { findWithItems: (_m, payoutId) => Promise.resolve(payouts.get(payoutId) ?? null) },
      cursors: {
        hold: () => {
          locks += 1;
          return Promise.resolve(true);
        },
      },
      documents,
      postings,
      gate: {
        invoicesAreOpen: () => Promise.resolve(gate.invoices),
        notesAreOpen: () => Promise.resolve(gate.invoices && gate.notes),
      },
      rule: { inForce: () => Promise.resolve({ ...rule, versionId: null }) },
      people: {
        issuer: () => Promise.resolve(issuer),
        seller: () => {
          sellerReads += 1;
          return Promise.resolve(seller);
        },
      },
      cipher,
      access,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  it('invoices the commission of a payout and the tax on it, on the day the seller has', async () => {
    sale(1, 10_000n);
    sale(2, 3_330n);
    const payout = await paidOut(1, [1, 2]);

    expect(await invoices()).toEqual({ ...NOTHING, issued: 1 });

    const [{ document }] = documents.documents as [(typeof documents.documents)[number]];
    expect(document).toMatchObject({
      ...{ kind: 'invoice', payoutId: payout.id, documentNumber: 'COM-7KQ4M-000001', currency },
      // Each order's tax is rounded on its own, as the ledger did.
      charged: { commission: 1999n, tax: taxOn(1500n) + taxOn(499n) },
      returned: { commission: 0n, tax: 0n },
    });
    // 01:30 of the next day where the seller is.
    expect(document.issuedOn.toString()).toBe('2026-12-28');
    expect(await invoices()).toEqual(NOTHING);
    expect(locks).toBe(1);
  });

  it('issues nothing while it is off, and catches up once it is on', async () => {
    gate.invoices = false;
    sale(1, 10_000n);
    await paidOut(1, [1]);
    await refunded(1, 1, 5_000n);
    expect(await invoices()).toEqual(NOTHING);
    expect(await notes()).toEqual(NOTHING);
    expect(sellerReads).toBe(0);

    gate.invoices = true;
    expect(await invoices()).toMatchObject({ issued: 1 });
    expect(await notes()).toMatchObject({ issued: 1 });
  });

  it('needs no invoice for a seller whose orders carry no tax, and reads no name', async () => {
    sale(1, 10_000n, false);
    const payout = await paidOut(1, [1]);
    expect(await invoices()).toEqual(NOTHING);
    expect(documents.invoiceTasks.get(payout.id)?.state).toBe('not-needed');
    expect(sellerReads).toBe(0);
  });

  it('leaves an order without the tax off an invoice that has others', async () => {
    sale(1, 10_000n, false);
    sale(2, 10_000n);
    await paidOut(1, [1, 2]);
    await invoices();
    expect(documented()).toEqual([`${order(2)}|`]);
  });

  it('puts a refund that the payout counted on the same invoice, and a later one on a note', async () => {
    sale(1, 10_000n);
    await refunded(1, 1, 2_000n);
    await paidOut(1, [1]);
    await refunded(1, 2, 3_000n);
    // Before the invoice there is nothing to adjust.
    expect(await notes()).toEqual(NOTHING);

    await invoices();
    expect(documents.documents[0]!.document).toMatchObject({
      charged: { commission: 1500n, tax: taxOn(1500n) },
      returned: { commission: 300n, tax: taxOn(300n) },
    });
    expect(documents.returnTasks.get(refund(1))?.state).toBe('documented');

    expect(await notes()).toMatchObject({ issued: 1 });
    expect(documents.documents[1]!.document).toMatchObject({
      ...{ kind: 'adjustment', documentNumber: 'CMA-7KQ4M-000001', refundId: refund(2) },
      ...{ invoiceId: documents.documents[0]!.document.id, payoutId: null },
      returned: { commission: 450n, tax: taxOn(450n) },
    });
    expect(await notes()).toEqual(NOTHING);
    expect(documented()).toHaveLength(3);
  });

  it('takes the returned commission off the next invoice when the rule says so', async () => {
    rule = { returnedCommission: 'next-invoice', maxWaitDays: 28 };
    sale(1, 10_000n);
    await paidOut(1, [1]);
    await invoices();
    await refunded(1, 1, 5_000n);
    expect(await notes()).toEqual(NOTHING);

    sale(2, 10_000n);
    await paidOut(2, [2]);
    await invoices();
    expect(documents.documents[1]!.document).toMatchObject({
      documentNumber: 'COM-7KQ4M-000002',
      charged: { commission: 1500n },
      returned: { commission: 750n, tax: taxOn(750n) },
    });
    expect(documents.documents[1]!.lines.map(({ basis }) => basis)).toEqual(['payout', 'earlier']);
    clock.advance(Temporal.Duration.from({ hours: 24 * 40 }));
    expect(await notes()).toEqual(NOTHING);
  });

  it('gives a return a note of its own when no invoice took it in time', async () => {
    rule = { returnedCommission: 'next-invoice', maxWaitDays: 28 };
    sale(1, 100_000n);
    await paidOut(1, [1]);
    await invoices();
    await refunded(1, 1, 90_000n);
    // An invoice too small for it is never lowered below zero: the return waits.
    sale(2, 1_000n);
    await paidOut(2, [2]);
    await invoices();
    expect(documents.documents[1]!.document.returned).toEqual({ commission: 0n, tax: 0n });

    clock.advance(Temporal.Duration.from({ hours: 27 * 24 }));
    expect(await notes()).toEqual(NOTHING);
    clock.advance(Temporal.Duration.from({ hours: 2 * 24 }));
    expect(await notes()).toMatchObject({ issued: 1 });
  });

  it('follows the rule of today for the returns that wait, in both directions', async () => {
    rule = { returnedCommission: 'next-invoice', maxWaitDays: 28 };
    sale(1, 10_000n);
    await paidOut(1, [1]);
    await invoices();
    await refunded(1, 1, 1_000n);
    expect(await notes()).toEqual(NOTHING);
    rule = { ...rule, returnedCommission: 'own-document' };
    expect(await notes()).toMatchObject({ issued: 1 });

    await refunded(1, 2, 1_000n);
    rule = { ...rule, returnedCommission: 'next-invoice' };
    expect(await notes()).toEqual(NOTHING);
    sale(2, 10_000n);
    await paidOut(2, [2]);
    await invoices();
    expect(documented()).toHaveLength(4);
  });

  it('bills the commission of an order that brings no money, and none of one fully refunded', async () => {
    sale(1, 10_000n);
    row(1, 'dispute-debit', 10_000n);
    sale(2, 10_000n);
    await refunded(2, 1, 10_000n);
    sale(3, 10_000n);
    await paidOut(1, [3]);
    await invoices();
    const lines = documents.documents[0]!.lines;
    expect(lines.map(({ sellerOrderId, basis }) => [sellerOrderId, basis])).toEqual([
      [order(3), 'payout'],
      [order(1), 'outside'],
    ]);
    expect(documents.returnTasks.get(refund(1))?.state).toBe('not-needed');

    // The next payout does not bill it again.
    sale(4, 10_000n);
    await paidOut(2, [4]);
    await invoices();
    expect(documented()).toHaveLength(3);
  });

  it('leaves an order held by a payout that is still on its way to that payout', async () => {
    sale(1, 10_000n);
    sale(2, 10_000n);
    await paidOut(1, [1], false);
    await refunded(1, 1, 10_000n);
    await paidOut(2, [2]);
    await invoices();
    expect(documented()).toEqual([`${order(2)}|`]);
    expect(documents.returnTasks.get(refund(1))?.state).toBe('pending');
  });

  it('issues nothing without its own name or number, and says so once', async () => {
    issuer = null;
    sale(1, 10_000n);
    const payout = await paidOut(1, [1]);
    expect(await invoices()).toEqual({ ...NOTHING, issuerMissing: true });
    expect(await notes()).toEqual({ ...NOTHING, issuerMissing: true });
    expect(documents.invoiceTasks.get(payout.id)).toMatchObject({ state: 'pending', attempts: 0 });
  });

  it.each([
    ['the seller has no details', 'commission-payouts.document.seller-details-missing'],
    ['the zone cannot be read', 'commission-payouts.document.unavailable'],
    ['the payout is not there', 'commission-payouts.document.ledger-inconsistent'],
  ])('tries again later when %s, and reports it once it is stuck', async (why, refusal) => {
    sale(1, 10_000n);
    const payout = await paidOut(1, [1]);
    if (why === 'the seller has no details') seller = null;
    if (why === 'the zone cannot be read') access.unavailable = true;
    if (why === 'the payout is not there') payouts.clear();
    for (let attempt = 1; attempt <= DOCUMENT_STUCK_ATTEMPTS; attempt += 1) {
      expect(await invoices()).toMatchObject({
        issued: 0,
        failed: [{ subjectId: payout.id, code: refusal }],
        stuck:
          attempt === DOCUMENT_STUCK_ATTEMPTS ? [{ subjectId: payout.id, attempts: attempt }] : [],
      });
      clock.advance(Temporal.Duration.from({ hours: 6 }));
    }
    expect(documents.numbers.size).toBe(0);
  });

  describe('reading an invoice', () => {
    let mayShow = true;
    let asked: string[] = [];
    beforeEach(() => {
      mayShow = true;
      asked = [];
    });
    const as = (population: 'admin' | 'seller', sellerId: Id<'Seller'> | null = null) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          ...{ accountId: id<'Account'>(0xb1), sessionId: id<'Session'>(0x5e), sellerId },
          permissions: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key, COMMISSION_PAYOUTS_EARNINGS_VIEW.key],
        } as never),
      );
    const read = (context: CallContext, audience: 'admin' | 'seller', payoutId: unknown) =>
      viewCommissionInvoice(
        {
          ...{ unitOfWork: deps.unitOfWork, documents, cipher },
          payouts: { find: (_m, wanted) => Promise.resolve(payouts.get(wanted)?.payout ?? null) },
          identity: {
            mayShow: (_c, sellerId) => {
              asked.push(sellerId);
              return Promise.resolve(mayShow);
            },
          },
          orderLabels: {
            labelsOf: () =>
              Promise.resolve({
                sellerOrders: new Map([[order(1), { reference: 'MP-1' }]]),
              } as never),
          } as never,
        },
        context,
        audience,
        { payoutId },
      );

    it('shows the invoice with its notes to its seller and to an admin', async () => {
      sale(1, 10_000n);
      const payout = await paidOut(1, [1]);
      const missing = 'commission-payouts.commission-invoice-not-found';
      expect(await read(as('seller', SELLER), 'seller', payout.id)).toMatchObject({
        error: { code: missing },
      });
      await invoices();
      await refunded(1, 1, 1_000n);
      await notes();
      const expected = ok(
        expect.objectContaining({
          ...{ payoutId: payout.id, documentNumber: 'COM-7KQ4M-000001', noteCount: 1 },
          parties: { issuer, recipient: seller },
          lines: [expect.objectContaining({ kind: 'charge', commission: 1500n })],
          notes: [
            expect.objectContaining({ documentNumber: 'CMA-7KQ4M-000001', orderReference: 'MP-1' }),
          ],
        }),
      );
      expect(await read(as('seller', SELLER), 'seller', payout.id)).toEqual(expected);
      expect(asked).toEqual([]);
      expect(await read(as('admin'), 'admin', payout.id)).toEqual(expected);
      expect(asked).toEqual([SELLER]);
    });

    it('withholds the name and number of the seller from an admin without the key for them', async () => {
      sale(1, 10_000n);
      const payout = await paidOut(1, [1]);
      await invoices();
      await refunded(1, 1, 1_000n);
      await notes();
      mayShow = false;
      expect(await read(as('admin'), 'admin', payout.id)).toMatchObject({
        value: {
          parties: { issuer, recipient: null },
          notes: [{ parties: { issuer, recipient: null } }],
        },
      });
    });

    it('answers another seller as if there were no such payout', async () => {
      sale(1, 10_000n);
      const payout = await paidOut(1, [1]);
      await invoices();
      const unknown = await read(as('seller', OTHER), 'seller', id(0xfff));
      expect(unknown).toMatchObject({ error: { code: 'commission-payouts.payout-not-found' } });
      expect(await read(as('seller', OTHER), 'seller', payout.id)).toEqual(unknown);
      expect(await read(as('admin'), 'seller', payout.id)).toMatchObject({
        error: { code: 'access.denied' },
      });
    });

    it('still shows the amounts once the names were erased', async () => {
      sale(1, 10_000n);
      const payout = await paidOut(1, [1]);
      await invoices();
      cipher.destroyed.add(documents.documents[0]!.document.id);
      expect(await read(as('admin'), 'admin', payout.id)).toMatchObject({
        value: { parties: null, charged: { commission: 1500n } },
      });
    });
  });
});
