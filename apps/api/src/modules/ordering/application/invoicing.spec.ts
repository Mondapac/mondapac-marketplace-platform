import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeLabels,
  FakeSellerZones,
  FakeShipToCipher,
  MemoryOrders,
  testReference,
} from '../../../../test/support/ordering-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import type { Invoice, InvoiceParties } from '../domain/invoice';
import type { OrderLine, OrderState, SellerOrder } from '../domain/order';
import { anyInvoices, ownInvoices, ownSellerInvoices } from './invoice-read-flow';
import {
  INVOICE_STUCK_ATTEMPTS,
  issueInvoices,
  planInvoices,
  type InvoicingDependencies,
} from './invoicing-flow';
import type { InvoiceRepository, InvoiceTask } from './ports/invoicing';
import { orderUnitKey } from './ports/order-labels';

// Invoices of paid orders (tax 3.1) in memory, on both Market fixtures: AU prices hold the tax, ZZ
// adds it on top and counts in another currency.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const T0 = Temporal.Instant.from('2026-12-27T15:30:00Z');
const BUYER = id<'Account'>(0xb1);
const SELLER_A = id<'Seller'>(0xa);
const SELLER_B = id<'Seller'>(0xb);

class MemoryInvoices implements InvoiceRepository {
  readonly tasks = new Map<string, InvoiceTask & { state: string; due: Temporal.Instant }>();
  readonly numbers = new Map<string, bigint>();
  readonly rows: Invoice[] = [];

  addTasks(
    _m: MarketContext,
    tasks: readonly Omit<InvoiceTask, 'attempts'>[],
    now: Temporal.Instant,
  ) {
    for (const task of tasks) {
      if (this.tasks.has(task.sellerOrderId)) continue;
      this.tasks.set(task.sellerOrderId, { ...task, attempts: 0, state: 'pending', due: now });
    }
    return Promise.resolve();
  }
  findDueTasks(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.tasks.values()]
        .filter((t) => t.state === 'pending' && Temporal.Instant.compare(t.due, now) <= 0)
        .slice(0, limit),
    );
  }
  claimTask(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.tasks.get(sellerOrderId)?.state === 'pending');
  }
  countRefusal(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, due: Temporal.Instant) {
    const task = this.tasks.get(sellerOrderId)!;
    this.tasks.set(sellerOrderId, { ...task, attempts: task.attempts + 1, due });
    return Promise.resolve(task.attempts + 1);
  }
  nextNumber(_m: MarketContext, sellerId: Id<'Seller'>) {
    const next = (this.numbers.get(sellerId) ?? 0n) + 1n;
    this.numbers.set(sellerId, next);
    return Promise.resolve(next);
  }
  issue(_m: MarketContext, invoice: Invoice) {
    this.rows.push(invoice);
    this.tasks.set(invoice.sellerOrderId, {
      ...this.tasks.get(invoice.sellerOrderId)!,
      state: 'issued',
    });
    return Promise.resolve();
  }
  listOfOrder(_m: MarketContext, orderId: Id<'Order'>) {
    return Promise.resolve(this.rows.filter((row) => row.orderId === orderId));
  }
  findOfSellerOrder(_m: MarketContext, of: Id<'SellerOrder'>, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      this.rows.find((row) => row.sellerOrderId === of && row.sellerId === sellerId) ?? null,
    );
  }
}

describe.each([
  { code: 'AU', currency: 'AUD', inclusive: true, limit: 100_000n },
  { code: 'ZZ', currency: 'JPY', inclusive: false, limit: 5_000n },
] as const)('invoices of paid orders in Market $code', ({ code, currency, inclusive, limit }) => {
  const market = testMarketContext(code, 'default');
  const system: CallContext = testCallContext(market, 'system');
  const as = (population: 'admin' | 'seller' | 'customer', sellerId: Id<'Seller'> | null = null) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: BUYER,
        sessionId: id<'Session'>(0x5e),
        sellerId,
      }),
    );
  let clock: FixedClock;
  let orders: MemoryOrders;
  let invoices: MemoryInvoices;
  let labels: FakeLabels;
  let shipTo: FakeShipToCipher;
  let gate: { open: boolean | 'down' };
  let people: {
    sellers: Map<string, InvoiceParties['seller'] | null>;
    buyer: string | null;
    sellerReads: number;
  };
  let deps: InvoicingDependencies;

  /** The price paid to a seller for its goods, however the Market shows tax. */
  const line = (n: number, over: Partial<OrderLine> = {}): OrderLine =>
    ({
      id: id<'OrderLine'>(0x100 + n),
      sellerOrderId: id<'SellerOrder'>(0x20),
      offerId: id<'Offer'>(0x300 + n),
      variantId: id<'Variant'>(0x400 + n),
      quantity: 1,
      unitPrice: money(inclusive ? 3300n : 3000n, currency),
      lineAmount: inclusive ? 3300n : 3000n,
      discountAmount: 0n,
      discountSellerShare: 0n,
      discountPlatformShare: 0n,
      taxInclusive: inclusive,
      taxRateBps: 1000,
      taxAmount: 300n,
      taxCategoryCode: 'standard',
      ...over,
    }) as OrderLine;
  const paidFor = (lines: readonly OrderLine[]) =>
    lines.reduce(
      (sum, each) =>
        sum +
        each.lineAmount -
        each.discountAmount +
        (each.taxInclusive ? 0n : (each.taxAmount ?? 0n)),
      0n,
    );
  const part = (lines: readonly OrderLine[], over: Partial<SellerOrder> = {}): SellerOrder =>
    ({
      id: id<'SellerOrder'>(0x20),
      sellerId: SELLER_A,
      position: 1,
      shipping: 990n,
      shippingDiscount: 0n,
      shippingTax: 90n,
      shippingTaxInclusive: true,
      sellerRegistered: true,
      total: paidFor(lines) + 990n,
      ...over,
    }) as SellerOrder;
  async function paid(
    lines: readonly OrderLine[] = [line(1)],
    sellerOrders: readonly SellerOrder[] = [part(lines)],
    over: Partial<OrderState> = {},
  ): Promise<OrderState> {
    const order = {
      id: id<'Order'>(0x10),
      reference: testReference(),
      marketId: market.marketId,
      accountId: BUYER,
      status: 'confirmed',
      total: money(
        sellerOrders.reduce((sum, each) => sum + each.total, 0n),
        currency,
      ),
      shipToSealed: null,
      sellerOrders,
      lines,
      ...over,
    } as OrderState;
    for (const each of lines) {
      labels.units.set(orderUnitKey(each), {
        productName: 'Olive oil',
        variantLabel: '500 ml',
        categoryId: null,
        productId: id<'Product'>(0x500),
        primaryImageId: null,
      });
    }
    await orders.insert(market, order);
    await planInvoices(deps, system, { orderId: order.id });
    return order;
  }
  const issue = async () => {
    const result = await issueInvoices(deps, system);
    if (!result.ok) throw new Error('issueInvoices never refuses');
    return result.value;
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    orders = new MemoryOrders();
    invoices = new MemoryInvoices();
    labels = new FakeLabels();
    shipTo = new FakeShipToCipher();
    gate = { open: true };
    const details = (name: string) => ({
      legalName: `${name} Pty Ltd`,
      storeName: name,
      taxNumber: { scheme: 'abn', number: '51 824 753 556' },
    });
    people = {
      sellers: new Map([
        [SELLER_A, details('Al Noor')],
        [SELLER_B, details('Bismi')],
      ]),
      buyer: 'Maryam Rahimi',
      sellerReads: 0,
    };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      orders,
      invoices,
      gate: {
        isOpen: () =>
          gate.open === 'down' ? Promise.reject(new Error('down')) : Promise.resolve(gate.open),
      },
      limits: { buyerNamedFrom: () => Promise.resolve(limit) },
      people: {
        sellerOf: (_context, sellerId) => {
          people.sellerReads += 1;
          return Promise.resolve(people.sellers.get(sellerId) ?? null);
        },
        buyerNameOf: () => Promise.resolve(people.buyer),
      },
      cipher: {
        seal: (_m, invoiceId, parties) =>
          Promise.resolve(`${invoiceId}|${JSON.stringify(parties)}`),
        open: (_m, invoiceId, sealed) =>
          Promise.resolve(
            sealed === ''
              ? null
              : (JSON.parse(sealed.slice(invoiceId.length + 1)) as InvoiceParties),
          ),
      },
      labels,
      sellerZones: new FakeSellerZones('Australia/Brisbane'),
      shipTo,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  it('issues a tax invoice for the goods of a registered seller, without the delivery', async () => {
    const order = await paid();

    expect(await issue()).toEqual({ issued: 1, failed: [], stuck: [] });

    const read = await ownInvoices(deps, as('customer'), BUYER, { orderId: order.id });
    expect(read).toMatchObject({
      ok: true,
      value: [
        {
          kind: 'tax-document',
          documentNumber: 'INV-000001',
          // 01:30 of the next day where the seller is.
          issuedOn: Temporal.PlainDate.from('2026-12-28'),
          seller: { legalName: 'Al Noor Pty Ltd', taxNumber: { number: '51 824 753 556' } },
          buyer: { state: 'not-needed', name: null },
          lines: [
            { position: 1, productName: 'Olive oil', variantLabel: '500 ml', taxRateBps: 1000 },
          ],
          total: { amount: 3300n, currency },
          tax: { amount: 300n },
          platformPaid: { amount: 0n },
          buyerPaid: { amount: 3300n },
          delivery: { amount: 990n },
        },
      ],
    });
    // A second run has nothing left to do.
    expect(await issue()).toEqual({ issued: 0, failed: [], stuck: [] });
  });

  it('shows a plain invoice without tax for a seller that was not registered', async () => {
    const lines = [line(1, { taxRateBps: 0, taxAmount: 0n })];
    people.sellers.set(SELLER_A, { legalName: 'A. Noor', storeName: 'Al Noor', taxNumber: null });
    const order = await paid(lines, [part(lines, { sellerRegistered: false })]);

    await issue();

    const read = await ownInvoices(deps, as('customer'), BUYER, { orderId: order.id });
    expect(read).toMatchObject({
      ok: true,
      value: [{ kind: 'plain-document', tax: null, lines: [{ tax: null }] }],
    });
  });

  it('issues nothing when the order does not say whether the seller was registered', async () => {
    const lines = [line(1)];
    await paid(lines, [part(lines, { sellerRegistered: null })]);
    expect(invoices.tasks.size).toBe(0);
  });

  it('gives each seller its own numbers, from 1', async () => {
    const lines = [line(1), line(2, { sellerOrderId: id<'SellerOrder'>(0x21) })];
    const first = [
      part([lines[0]!]),
      part([lines[1]!], { id: id<'SellerOrder'>(0x21), sellerId: SELLER_B, position: 2 }),
    ];
    await paid(lines, first);
    const again = [line(3, { sellerOrderId: id<'SellerOrder'>(0x22) })];
    await paid(again, [part(again, { id: id<'SellerOrder'>(0x22) })], {
      id: id<'Order'>(0x11),
      reference: testReference(),
    });

    expect((await issue()).issued).toBe(3);
    expect(invoices.rows.map((row) => [row.sellerId, row.documentNumber])).toEqual([
      [SELLER_A, 'INV-000001'],
      [SELLER_B, 'INV-000001'],
      [SELLER_A, 'INV-000002'],
    ]);
  });

  describe('a discount that the platform pays', () => {
    // The brief's example: goods of 33.00, the platform pays 8.00, the buyer pays 25.00.
    const discounted = (tax: bigint) =>
      line(1, { discountAmount: 800n, discountPlatformShare: 800n, taxAmount: tax });

    it('leaves the seller’s sale and its tax whole when the order froze that rule', async () => {
      const order = await paid([discounted(300n)], undefined, {
        platformDiscountTax: 'does-not-reduce',
      });
      await issue();
      expect(await ownInvoices(deps, as('customer'), BUYER, { orderId: order.id })).toMatchObject({
        value: [
          {
            total: { amount: 3300n },
            tax: { amount: 300n },
            platformPaid: { amount: 800n },
            buyerPaid: { amount: 2500n },
            lines: [{ discount: { amount: 0n } }],
          },
        ],
      });
    });

    it('is an ordinary discount when the order froze the other rule', async () => {
      const tax = inclusive ? 227n : 220n;
      const order = await paid([discounted(tax)], undefined, { platformDiscountTax: 'reduces' });
      await issue();
      const total = inclusive ? 2500n : 2420n;
      expect(await ownInvoices(deps, as('customer'), BUYER, { orderId: order.id })).toMatchObject({
        value: [
          {
            total: { amount: total },
            tax: { amount: tax },
            platformPaid: { amount: 0n },
            buyerPaid: { amount: total },
            lines: [{ discount: { amount: 800n } }],
          },
        ],
      });
    });

    it('is never guessed: without the frozen rule no invoice is issued', async () => {
      await paid([discounted(300n)]);
      expect((await issue()).failed).toMatchObject([{ code: 'ordering.invoice.amounts-unusable' }]);
    });
  });

  it('takes the seller’s own discount off the sale', async () => {
    const lines = [
      line(1, {
        discountAmount: inclusive ? 1100n : 1000n,
        discountSellerShare: inclusive ? 1100n : 1000n,
        taxAmount: 200n,
      }),
    ];
    await paid(lines);
    await issue();
    expect(invoices.rows).toMatchObject([{ gross: 2200n, tax: 200n, platformPaid: 0n }]);
  });

  it('issues no invoice whose sums are not what the order charged', async () => {
    const lines = [line(1)];
    await paid(lines, [part(lines, { total: 1n })]);
    expect((await issue()).failed).toMatchObject([{ code: 'ordering.invoice.amounts-unusable' }]);
    expect(invoices.numbers.size).toBe(0);
  });

  describe('the buyer’s name', () => {
    const withTotal = (total: bigint) => {
      const lines = [line(1)];
      return paid(lines, undefined, { total: money(total, currency) });
    };

    it('is on every invoice of an order whose whole total reaches the Market’s limit', async () => {
      const order = await withTotal(limit);
      await issue();
      expect(await ownInvoices(deps, as('customer'), BUYER, { orderId: order.id })).toMatchObject({
        value: [{ buyer: { state: 'named', name: 'Maryam Rahimi' } }],
      });
    });

    it('is neither read nor kept one unit below it', async () => {
      await withTotal(limit - 1n);
      await issue();
      expect(invoices.rows[0]!.partiesSealed).not.toContain('Maryam');
    });

    it('comes from the delivery details when the account has none, and is never left out', async () => {
      people.buyer = null;
      const sealed = await shipTo.seal(market, BUYER, {
        recipientFirstName: 'Sara',
        recipientLastName: 'Ahmadi',
      } as never);
      if (!sealed.ok) throw new Error('seal');
      const order = await withTotal(limit);
      expect((await issue()).failed).toMatchObject([
        { code: 'ordering.invoice.buyer-name-missing' },
      ]);
      expect(people.sellerReads).toBe(0);
      orders.rows.set(order.id, { ...order, shipToSealed: sealed.value });
      clock.set(T0.add({ minutes: 1 }));
      expect((await issue()).issued).toBe(1);
      expect(invoices.rows[0]!.partiesSealed).toContain('Sara Ahmadi');
    });

    it('is shown to the buyer and to an admin who may see customers, never to the shop', async () => {
      const order = await withTotal(limit);
      await issue();
      const withheld = { value: [{ buyer: { state: 'withheld', name: null } }] };
      expect(await anyInvoices(deps, as('admin'), { orderId: order.id })).toMatchObject(withheld);
      labels.customers.set(BUYER, {} as never);
      expect(await anyInvoices(deps, as('admin'), { orderId: order.id })).toMatchObject({
        value: [{ buyer: { state: 'named' } }],
      });
      const sellerOrderId = order.sellerOrders[0]!.id;
      const shop = await ownSellerInvoices(deps, as('seller', SELLER_A), { sellerOrderId });
      expect(shop).toMatchObject(withheld);
      expect(
        JSON.stringify(shop, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
      ).not.toContain('Maryam');
    });
  });

  it('answers nothing of another customer’s order or another shop’s seller order', async () => {
    const order = await paid();
    await issue();
    expect(
      await ownInvoices(deps, as('customer'), id<'Account'>(0xb2), { orderId: order.id }),
    ).toEqual(err({ code: 'ordering.order-not-found' }));
    const sellerOrderId = order.sellerOrders[0]!.id;
    expect(await ownSellerInvoices(deps, as('seller', SELLER_B), { sellerOrderId })).toEqual(
      ok([]),
    );
    expect(await ownSellerInvoices(deps, as('customer'), { sellerOrderId })).toEqual(
      err({ code: 'access.denied' }),
    );
  });

  describe('the switch', () => {
    it('leaves an order paid while it was off without an invoice for good', async () => {
      gate.open = false;
      await paid();
      gate.open = true;
      expect(await issue()).toEqual({ issued: 0, failed: [], stuck: [] });
      expect(invoices.tasks.size).toBe(0);
    });

    it('stops the open tasks while it is off, and shows what was issued before', async () => {
      const order = await paid();
      gate.open = false;
      expect((await issue()).issued).toBe(0);
      gate.open = true;
      expect((await issue()).issued).toBe(1);
      gate.open = false;
      expect(await ownInvoices(deps, as('customer'), BUYER, { orderId: order.id })).toMatchObject({
        value: [{ documentNumber: 'INV-000001' }],
      });
    });

    it('is a fault, never a "no", when it cannot be read', async () => {
      gate.open = 'down';
      await expect(paid()).rejects.toThrow('down');
      await expect(issue()).rejects.toThrow('down');
    });
  });

  it('issues once when the event comes twice', async () => {
    const order = await paid();
    await planInvoices(deps, system, { orderId: order.id });
    await issue();
    await planInvoices(deps, system, { orderId: order.id });
    expect((await issue()).issued).toBe(0);
    expect(invoices.rows).toHaveLength(1);
  });

  it('gives a registered seller without its tax number no invoice, waits longer after each try and reports it once', async () => {
    people.sellers.set(SELLER_A, { legalName: 'A', storeName: 'A', taxNumber: null });
    const order = await paid();
    const code = 'ordering.invoice.seller-tax-number-missing';
    const sellerOrderId = order.sellerOrders[0]!.id;
    const waits: number[] = [];
    for (let attempt = 1; attempt <= INVOICE_STUCK_ATTEMPTS + 1; attempt += 1) {
      const { failed, stuck } = await issue();
      expect(failed).toEqual([{ sellerOrderId, code }]);
      expect(stuck).toEqual(
        attempt === INVOICE_STUCK_ATTEMPTS ? [{ sellerOrderId, attempts: attempt, code }] : [],
      );
      const { due } = invoices.tasks.get(sellerOrderId)!;
      waits.push(due.since(clock.now()).total('minutes'));
      expect((await issue()).failed).toEqual([]);
      clock.set(due);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32]);
    expect(invoices.numbers.size).toBe(0);
  });

  it('goes on with the others when one seller’s facts fail, and logs no name', async () => {
    const lines = [line(1), line(2, { sellerOrderId: id<'SellerOrder'>(0x21) })];
    await paid(lines, [
      part([lines[0]!]),
      part([lines[1]!], { id: id<'SellerOrder'>(0x21), sellerId: SELLER_B, position: 2 }),
    ]);
    const { sellerOf } = deps.people;
    deps = {
      ...deps,
      people: {
        ...deps.people,
        sellerOf: (context, sellerId, sellerOrderId) =>
          sellerId === SELLER_A
            ? Promise.reject(new Error('Al Noor Pty Ltd is unreadable'))
            : sellerOf(context, sellerId, sellerOrderId),
      },
    };
    const result = await issue();
    expect(result).toMatchObject({
      issued: 1,
      failed: [{ code: 'ordering.invoice.unavailable' }],
    });
    expect(JSON.stringify(result)).not.toContain('Al Noor');
  });

  it('says that the names were removed once the retention ended', async () => {
    const order = await paid(undefined, undefined, { total: money(limit, currency) });
    await issue();
    invoices.rows[0] = { ...invoices.rows[0]!, partiesSealed: '' };
    expect(await ownInvoices(deps, as('customer'), BUYER, { orderId: order.id })).toMatchObject({
      value: [
        { seller: null, buyer: { state: 'removed', name: null }, documentNumber: 'INV-000001' },
      ],
    });
  });
});
