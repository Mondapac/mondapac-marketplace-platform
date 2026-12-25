import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  ListRegistry,
  MemoryInvoiceLayouts,
  ScriptedFleet,
} from '../../../../test/support/shipping-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SHIPPING_COURIER_INVOICE_MANAGE, SHIPPING_COURIER_INVOICE_VIEW } from '../contracts';
import type { CourierInvoice } from '../domain/courier-invoice';
import { LateBoundInvoiceOrderFacts } from '../infrastructure/late-bound-invoice-order-facts';
import type { InvoiceOrderFacts } from './ports/invoice-order-facts';
import type { CourierInvoiceDependencies } from './shipping-dependencies';
import { AddCourierInvoice } from './use-cases/add-courier-invoice.use-case';

// What adding an invoice refuses before it stores anything, on both Market fixtures. The check of
// the lines is in domain/courier-invoice-match.spec.ts, the stored result and the race in
// test/db/shipping-courier-invoice-create.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
/** 24 December in Brisbane, still 23 December in UTC. */
const NOW = Temporal.Instant.from('2026-12-23T15:00:00Z');
const KEYS: readonly string[] = [
  SHIPPING_COURIER_INVOICE_VIEW.key,
  SHIPPING_COURIER_INVOICE_MANAGE.key,
];
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const base64 = (text: string) => Buffer.from(text).toString('base64');
const MAPPING = {
  columns: {
    amount: 1,
    courierReference: 0,
    orderReference: null,
    kind: null,
    date: null,
    gst: null,
  },
  dateFormat: null,
  amountsIncludeGst: true,
  noGst: false,
  kindWords: [],
};

describe.each(['AU', 'ZZ'] as const)('adding a courier invoice in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id<'Account'>(1),
      sessionId: id<'Session'>(2),
      sellerId: null,
    }),
  );
  let granted: readonly string[];
  let stored: CourierInvoice[];
  let orderFacts: InvoiceOrderFacts;
  let audited: number;

  beforeEach(() => {
    granted = KEYS;
    stored = [];
    audited = 0;
    orderFacts = { read: () => Promise.resolve({ byReference: new Map(), facts: new Map() }) };
  });

  const run = (fields: object = {}) => {
    let next = 0x100;
    const gate = createUseCaseGate(markets, {
      check: (_context, { rule }) =>
        Promise.resolve(
          rule.kind === 'permissions' && rule.allOf.every((key) => granted.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    });
    return new AddCourierInvoice(gate, {
      unitOfWork: new FakeUnitOfWork(),
      clock: new FixedClock(NOW),
      ids: { next: () => id((next += 1)) },
      audit: { record: () => Promise.resolve(void (audited += 1)) },
      policy: {
        currency: () => (code === 'AU' ? 'AUD' : 'JPY'),
        timeZone: () => 'Australia/Brisbane',
      },
      fleets: new ListRegistry([new ScriptedFleet('uber_direct', null)]),
      invoiceLayouts: new MemoryInvoiceLayouts(),
      invoices: {
        lockFleet: () => Promise.resolve(),
        numberTaken: () => Promise.resolve(false),
        bookingsOf: () => Promise.resolve([]),
        fallbacksOf: () => Promise.resolve(new Map()),
        chargesOf: () => Promise.resolve(new Set()),
        insert: (_market: unknown, invoice: CourierInvoice) => {
          stored.push(invoice);
          return Promise.resolve();
        },
      },
      orderFacts,
      invoiceFileParser: { format: 'xlsx', sniff: () => false, parse: () => ok(undefined) },
    } as unknown as CourierInvoiceDependencies).execute(admin, {
      fleet: 'uber_direct',
      number: ' INV-7 ',
      issuedOn: '2026-12-24',
      totalMinor: '-500',
      data: base64('Delivery ID,Fee\r\ndel_1,500\r\nTotal,500\r\n'),
      mapping: MAPPING,
      ...fields,
    });
  };

  it("takes the Market's own day, a credit total and a file without dates", async () => {
    expect(await run()).toMatchObject({
      ok: true,
      value: { lineCount: 1, undecidedCount: 1, skipped: [{ rowNumber: 3, reason: 'total' }] },
    });
    expect(stored).toEqual([
      expect.objectContaining({
        number: 'INV-7',
        issuedOn: '2026-12-24',
        totalMinor: -500n,
        periodFrom: null,
        periodTo: null,
      }),
    ]);
    expect(audited).toBe(1);
  });

  it('needs both keys', async () => {
    for (const key of KEYS) {
      granted = [key];
      expect(await run()).toEqual({ ok: false, error: { code: 'access.denied' } });
    }
  });

  it.each([
    [{ fleet: 'zoom2u' }, 'fleet', 'invalid'],
    [{ number: '  ' }, 'number', 'required'],
    [{ number: 7 }, 'number', 'required'],
    [{ number: 'x'.repeat(61) }, 'number', 'too-long'],
    [{ number: 'a\u202eb' }, 'number', 'format'],
    [{ issuedOn: '2026-12-25' }, 'issuedOn', 'future'],
    [{ issuedOn: '2026-02-30' }, 'issuedOn', 'format'],
    [{ issuedOn: '1999-12-31' }, 'issuedOn', 'format'],
    [{ issuedOn: '24/12/2026' }, 'issuedOn', 'format'],
    [{ totalMinor: 500 }, 'totalMinor', 'format'],
    [{ totalMinor: '-0' }, 'totalMinor', 'format'],
    [{ totalMinor: '5.00' }, 'totalMinor', 'format'],
    [{ totalMinor: '1'.repeat(13) }, 'totalMinor', 'format'],
  ])('refuses a wrong field (%#)', async (fields, path, fieldCode) => {
    expect(await run(fields)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: fieldCode }] },
    });
    expect(stored).toEqual([]);
  });

  it('refuses a mapping and a row that cannot be read, by path and row number only', async () => {
    expect(
      await run({ mapping: { ...MAPPING, columns: { ...MAPPING.columns, amount: 9 } } }),
    ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const refused = await run({ data: base64('Delivery ID,Fee\r\ndel_1,Sara\r\n') });
    expect(refused).toMatchObject({
      ok: false,
      error: { code: 'shipping.courier-invoice-rows-invalid', rowCount: 1 },
    });
    expect(JSON.stringify(refused)).not.toContain('Sara');
  });

  it('stores nothing when the orders cannot be read, and none are read before the binding', async () => {
    orderFacts = { read: () => Promise.reject(new Error('down')) };
    const unavailable = { ok: false, error: { code: 'shipping.unavailable' } };
    expect(await run()).toEqual(unavailable);
    orderFacts = new LateBoundInvoiceOrderFacts();
    expect(await run()).toEqual(unavailable);
    expect(stored).toEqual([]);
  });
});
