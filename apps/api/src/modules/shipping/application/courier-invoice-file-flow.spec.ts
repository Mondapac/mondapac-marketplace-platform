import type { ImportFileParser, ImportLimits } from '@mondapac/platform-import';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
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
import type { AuthorisationCheck } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SHIPPING_COURIER_INVOICE_MANAGE, SHIPPING_COURIER_INVOICE_VIEW } from '../contracts';
import type { CourierInvoiceMapping } from '../domain/courier-invoice';
import { layoutFingerprint, MAX_INVOICE_BASE64_LENGTH } from './courier-invoice-file-flow';
import type { CourierInvoiceDependencies } from './shipping-dependencies';
import { ReadCourierInvoiceFile } from './use-cases/read-courier-invoice-file.use-case';

// The mapping step of a fleet's invoice file, on both Market fixtures: the keys, the refusals of a
// file, the masked columns, the remembered layout and the fleet's words for each kind.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-24T02:00:00Z');
const KEYS: readonly string[] = [
  SHIPPING_COURIER_INVOICE_VIEW.key,
  SHIPPING_COURIER_INVOICE_MANAGE.key,
];
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const HEADER = ['Delivery ID', 'Fee', 'Type', 'Customer'];
const base64 = (text: string) => Buffer.from(text).toString('base64');
const CSV = base64(
  `${HEADER.join(',')}\r\ndel_1,13.40,Trip,Maryam Karimi\r\ndel_1,2.60,Waiting,Maryam Karimi\r\n`,
);
const mapping: CourierInvoiceMapping = {
  columns: {
    amount: 1,
    courierReference: 0,
    orderReference: null,
    kind: 2,
    date: null,
    gst: null,
  },
  dateFormat: null,
  amountsIncludeGst: true,
  noGst: false,
  kindWords: [{ word: 'trip', kind: 'delivery' }],
};

describe.each(['AU', 'ZZ'] as const)('reading a courier invoice file in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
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
  let layouts: MemoryInvoiceLayouts;
  let xlsx: ImportFileParser;
  let read: ReadCourierInvoiceFile;

  beforeEach(() => {
    granted = KEYS;
    layouts = new MemoryInvoiceLayouts();
    xlsx = { format: 'xlsx', sniff: () => false, parse: () => ok(undefined as never) };
    const check: AuthorisationCheck = {
      check: (_context, { rule }) =>
        Promise.resolve(
          rule.kind === 'permissions' && rule.allOf.every((key) => granted.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    };
    read = new ReadCourierInvoiceFile(createUseCaseGate(markets, check), {
      unitOfWork: new FakeUnitOfWork(),
      fleets: new ListRegistry([new ScriptedFleet('uber_direct', null)]),
      invoiceLayouts: layouts,
      invoiceFileParser: {
        format: 'xlsx',
        sniff: (bytes: Uint8Array) => xlsx.sniff(bytes),
        parse: (bytes: Uint8Array, limits: ImportLimits) => xlsx.parse(bytes, limits),
      },
    } as unknown as CourierInvoiceDependencies);
  });

  const remember = (m = market, fields: Partial<CourierInvoiceMapping> = {}, header = HEADER) =>
    layouts.save(m, {
      fleet: 'uber_direct',
      fingerprint: layoutFingerprint(header),
      mapping: { ...mapping, ...fields },
      updatedAt: T0,
      updatedBy: id<'Account'>(1),
    });
  const run = (input: object = {}) =>
    read.execute(admin, { fleet: 'uber_direct', data: CSV, ...input });

  it('needs both keys', async () => {
    for (const key of KEYS) {
      granted = [key];
      expect(await run()).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    }
  });

  it('answers the columns of a new file, masked, with no layout', async () => {
    const result = await run();
    expect(result).toEqual({
      ok: true,
      value: {
        format: 'csv',
        rowCount: 2,
        columns: [
          { index: 0, name: 'Delivery ID', sample: 'text', hint: null },
          { index: 1, name: 'Fee', sample: 'amount', hint: '13.40' },
          { index: 2, name: 'Type', sample: 'text', hint: null },
          { index: 3, name: 'Customer', sample: 'text', hint: null },
        ],
        layout: null,
        kinds: null,
      },
    });
    expect(JSON.stringify(result)).not.toContain('Maryam');
  });

  it('answers the remembered layout of the fleet and Market, with the words it knows', async () => {
    await remember(other);
    expect(await run()).toMatchObject({ ok: true, value: { layout: null } });
    await remember();
    expect(await run()).toMatchObject({
      ok: true,
      value: {
        layout: mapping,
        kinds: {
          column: 2,
          words: [
            { word: 'trip', kind: 'delivery' },
            { word: 'waiting', kind: null },
          ],
        },
      },
    });
  });

  it('suggests a kind from another layout of the fleet for the column asked', async () => {
    await remember(market, { kindWords: [{ word: 'waiting', kind: 'waiting' }] }, ['Other', 'x']);
    expect(await run({ kindColumn: 2 })).toMatchObject({
      ok: true,
      value: {
        layout: null,
        kinds: {
          column: 2,
          words: [
            { word: 'trip', kind: null },
            { word: 'waiting', kind: 'waiting' },
          ],
        },
      },
    });
  });

  it('refuses a kind column that does not hold kinds, without its content', async () => {
    const data = base64('Id,Fee,Mail\r\na,1,sara@example.com\r\n');
    expect(await run({ data, kindColumn: 2 })).toEqual({
      ok: false,
      error: { code: 'shipping.courier-invoice-kind-column-unsuitable' },
    });
  });

  it.each([
    [{ fleet: 'nobody' }, 'fleet', 'invalid'],
    [{ fleet: 'zoom2u' }, 'fleet', 'invalid'],
    [{ data: undefined }, 'data', 'required'],
    [{ data: 'abc' }, 'data', 'format'],
    [{ data: 'ab*=' }, 'data', 'format'],
    [{ kindColumn: 1.5 }, 'kindColumn', 'invalid'],
    [{ kindColumn: 4 }, 'kindColumn', 'out-of-range'],
  ])('refuses a wrong field (%#)', async (input, path, fieldCode) => {
    expect(await run(input)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: fieldCode }] },
    });
  });

  it('refuses a file that is not a small CSV or XLSX with column names', async () => {
    const refused = async (data: string) => {
      const result = await run({ data });
      return result.ok ? null : result.error.code;
    };
    expect(await refused(base64('%PDF-1.7 x'))).toBe('file.unsupported-type');
    expect(await refused('A'.repeat(MAX_INVOICE_BASE64_LENGTH + 4))).toBe('file.too-large');
    expect(await refused(base64('Id,Fee\r\n'))).toBe('file.no-rows');
    expect(await refused(base64(`Id,Fee\r\n${'a,1\r\n'.repeat(5001)}`))).toBe('file.too-many-rows');
    expect(await refused(base64(`Id,Fee\r\n${'x'.repeat(2001)},1`))).toBe('file.cell-too-long');
    expect(await refused(base64('del_1,13.40\r\ndel_2,2.60\r\n'))).toBe(
      'shipping.courier-invoice-header-missing',
    );
  });

  it('hands a workbook to the XLSX reader with the invoice limits, and passes its refusal on', async () => {
    const parse = jest.fn(() =>
      Promise.resolve({
        ok: false as const,
        error: { code: 'file.formula-cell' as const, rowNumber: 3 },
      }),
    );
    xlsx = { format: 'xlsx', sniff: () => true, parse };
    const data = Buffer.from([0x50, 0x4b, 3, 4]).toString('base64');
    expect(await run({ data })).toMatchObject({ error: { code: 'file.formula-cell' } });
    expect(parse).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fileBytes: 5 * 1024 * 1024, rows: 5000, cellChars: 2000 }),
    );
  });
});
