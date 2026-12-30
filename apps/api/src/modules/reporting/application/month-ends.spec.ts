import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { Logger } from '@nestjs/common';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryMonthEndStore } from '../../../../test/support/memory-month-end-store';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ExceljsWorkbookWriter } from '../../../platform/list-export';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import { DiskObjectStore } from '../../../platform/storage/disk-object-store';
import {
  ObjectStoreUnavailableError,
  type ObjectStore,
} from '../../../platform/storage/object-store';
import { parseMarketDay } from '../domain/facts';
import { monthEndWindow, type MonthEndMonth } from '../domain/month-end';
import type {
  MonthEndBooks,
  MonthEndCheck,
  MonthEndCreditBooks,
  MonthEndSellerBooks,
} from '../domain/month-end-books';
import { sellerBalances } from '../domain/month-end-books';
import { monthEndChanges, monthEndFigures } from '../domain/month-end-figures';
import { sha256, type MonthEndDependencies } from './month-end-build';
import { listMonthEnds, viewMonthEnd } from './month-end-view';
import { BuildMonthEnds } from './use-cases/build-month-ends.use-case';
import { CreateMonthEnd } from './use-cases/create-month-end.use-case';
import { DownloadMonthEnd } from './use-cases/download-month-end.use-case';
import { PurgeMonthEnds } from './use-cases/purge-month-ends.use-case';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const month = (text: string) => text as MonthEndMonth;
const day = parseMarketDay;
const NOV = month('2026-11');
const [ALICE, BOB] = [id<'Seller'>(0xa), id<'Seller'>(0xb)];
/** The fifth of December, in every zone used here. */
const NOW = Temporal.Instant.from('2026-12-05T02:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true }),
});

beforeAll(() => {
  Logger.overrideLogger(false);
});

/** The files of a zip whose entries are stored or deflated, by name. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
    const [method, packed] = [zip.readUInt16LE(at + 8), zip.readUInt32LE(at + 18)];
    const [name, extra] = [zip.readUInt16LE(at + 26), zip.readUInt16LE(at + 28)];
    const start = at + 30 + name + extra;
    const data = zip.subarray(start, start + packed);
    files.set(
      zip.toString('utf8', at + 30, at + 30 + name),
      method === 0 ? data : inflateRawSync(data),
    );
    at = start + packed;
  }
  return files;
}

describe.each([
  { code: 'AU', zone: 'Australia/Brisbane', currency: 'AUD', shown: '110.00', small: '-0.01' },
  { code: 'ZZ', zone: 'Asia/Tokyo', currency: 'JPY', shown: '11000', small: '-1' },
])('the month end package in market $code', ({ code, zone, currency, shown, small }) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const system = testCallContext(market, 'system', 'month-end-0001');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id<'Account'>(0xad),
      sessionId: id<'Session'>(0x5e),
      sellerId: null,
    }),
    'month-end-0002',
  );
  let dir: string;
  let clock: FixedClock;
  let store: MemoryMonthEndStore;
  let files: ObjectStore;
  let facts: Omit<MonthEndBooks, 'month' | 'currency' | 'sellers' | 'credit'>;
  let sellers: MonthEndSellerBooks | null;
  let credit: MonthEndCreditBooks;
  let checks: readonly MonthEndCheck[];
  let history: string;
  let audit: { action: string; after: unknown }[];
  let deps: MonthEndDependencies & { audit: AuditWriter };
  let n: number;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'month-end-'));
    clock = new FixedClock(NOW);
    store = new MemoryMonthEndStore();
    files = new DiskObjectStore(dir);
    history = 'complete';
    audit = [];
    checks = [
      {
        ...{ day: day('2026-11-01'), check: 'payments', state: 'not-run' },
        ...{ compared: null, found: null },
      },
    ];
    facts = {
      sales: [
        {
          ...{ day: day('2026-11-02'), currency, storeOrders: 1, goods: 11_000n, goodsTax: 1_000n },
          ...{ delivery: 0n, deliveryTax: 0n, deliveryTaxNotKnown: 0 },
        },
      ],
      ...{ refunds: [], commission: [], fees: [], invoices: [], ordersWithUnknownFees: 0 },
    };
    sellers = {
      ledger: [
        {
          ...{ sellerId: ALICE, currency, kind: 'sale' },
          ...{ before: 500n, month: 11_000n, entries: 1 },
        },
        {
          ...{ sellerId: BOB, currency, kind: 'refund-sale' },
          ...{ before: -1n, month: 0n, entries: 0 },
        },
      ],
      payouts: [
        {
          ...{ payoutId: id(0x77), sellerId: ALICE, day: day('2026-11-20'), currency },
          ...{ kind: 'payout-instructed', paid: 0n, onItsWay: 400n },
        },
      ],
      paidBefore: [{ sellerId: ALICE, currency, paid: 100n, onItsWay: 0n }],
      closing: [
        { sellerId: ALICE, currency, ledger: 11_500n, paid: 100n, onItsWay: 400n },
        { sellerId: BOB, currency, ledger: -1n, paid: 0n, onItsWay: 0n },
      ],
    };
    credit = {
      opening: new Map([[currency, 300n]]),
      movements: [{ day: day('2026-11-03'), kind: 'capture', currency, entries: 1, amount: -120n }],
      closing: new Map([[currency, 180n]]),
    };
    n = 0x1000;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      store,
      reader: {
        books: () => Promise.resolve(facts),
        firstSaleDay: () => Promise.resolve(day('2026-11-02')),
      },
      sources: {
        sellerBooks: () => Promise.resolve(sellers),
        credit: () => Promise.resolve(credit),
        checks: () => Promise.resolve({ rows: checks, openDifferences: new Set([BOB]) }),
        storeNames: () => Promise.resolve(new Map([[ALICE, '=1+1']])),
      },
      progress: { historyOf: () => Promise.resolve(history) } as never,
      zone: { zoneOf: () => zone, currencyOf: () => currency },
      objectStore: {
        put: (key, bytes) => files.put(key, bytes),
        get: (key) => files.get(key),
        list: (prefix, options) => files.list(prefix, options),
        delete: (key) => files.delete(key),
      },
      workbook: new ExceljsWorkbookWriter(),
      clock,
      ids: { next: () => id((n += 1)) },
      audit: {
        record: (_context, entry) => {
          audit.push({ action: entry.action, after: entry.after });
          return Promise.resolve();
        },
      },
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const value = async <T>(result: Promise<{ ok: boolean; value?: T; error?: unknown }>) => {
    const answer = await result;
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value as T;
  };
  const build = () => value(new BuildMonthEnds(gate, deps).execute(system, {}));
  const ask = (context: CallContext = admin, asked = NOV) =>
    new CreateMonthEnd(gate, deps).execute(context, { month: asked });
  const download = (version: number, context: CallContext = admin) =>
    new DownloadMonthEnd(gate, deps).execute(context, { month: NOV, version });
  const again = async () => {
    clock.advance(Temporal.Duration.from({ minutes: 6 }));
    await ask();
    return build();
  };
  const csv = async (version: number, name: string) => {
    const { bytes } = await value(download(version));
    return unzip(bytes).get(`csv/${name}.csv`)?.toString('utf8') ?? null;
  };

  it('is made once by itself, and says what every part says', async () => {
    expect(await build()).toEqual({ asked: 1, ready: 1, unchanged: 0, failed: 0 });
    expect(await build()).toEqual({ asked: 0, ready: 0, unchanged: 0, failed: 0 });
    const { fileName, bytes } = await value(download(1));
    expect(fileName).toBe(`mondapac-month-end-${code.toLowerCase()}-2026-11-v1.zip`);
    const names = [...unzip(bytes).keys()];
    expect(names).toEqual([
      'README.txt',
      'month-end-2026-11-v1.xlsx',
      ...[
        ...['summary', 'sales', 'refunds', 'commission', 'payment-fees', 'payouts'],
        ...['courier-invoices', 'store-credit', 'seller-balances', 'money-checks'],
      ].map((name) => `csv/${name}.csv`),
    ]);
    const summary = await csv(1, 'summary');
    expect(summary).toContain(`"Goods sold, with tax",${currency},${shown}`);
    expect(summary).toContain('Seller balances at the end of the month');
    const balances = await csv(1, 'seller-balances');
    // A store name a spreadsheet would run stays text, and an amount below zero stays a number.
    expect(balances).toContain("'=1+1");
    expect(balances).not.toContain(',=1+1');
    expect(balances).toContain(`${currency},${small},0`);
    expect(balances?.split('\r\n')[2]).toMatch(/,yes$/);
    expect(await csv(1, 'money-checks')).toContain('2026-11-01,payments,not-run,,');
    expect(audit).toHaveLength(4);
    expect(audit[0]!.after).toEqual({
      ...{ monthStart: monthEndWindow(NOV, zone).from, version: 1 },
    });
  });

  it('is not made again while nothing changed, and says only what changed when something did', async () => {
    await build();
    const first = (await value(download(1))).bytes;
    expect(await again()).toMatchObject({ ready: 0, unchanged: 1 });
    facts = {
      ...facts,
      refunds: [
        {
          ...{ day: day('2026-11-30'), currency, refunds: 1, amount: 1_100n, tax: 100n },
          ...{ delivery: 0n, deliveryTax: 0n },
        },
      ],
    };
    expect(await again()).toMatchObject({ ready: 1, unchanged: 0 });
    const view = await value(viewMonthEnd(deps, admin, NOV));
    expect(view.versions.map(({ version }) => version)).toEqual([2, 1]);
    expect(view.changes!.parts).toEqual(['refunds']);
    expect(view.changes!.lines.map(({ line, difference }) => [line, difference])).toEqual([
      ['refunds.amount', 1_100n],
      ['refunds.tax', 100n],
      ['refunds.refunds', 1n],
    ]);
    expect((await csv(2, 'changes'))?.trimEnd().split('\r\n')).toHaveLength(4);
    expect(await csv(1, 'changes')).toBeNull();
    // The older version is the same file.
    expect((await value(download(1))).bytes.equals(first)).toBe(true);
  });

  it('tells which part changed also where every total is the same', async () => {
    await build();
    facts = { ...facts, sales: [{ ...facts.sales[0]!, day: day('2026-11-03') }] };
    await again();
    const { changes } = await value(viewMonthEnd(deps, admin, NOV));
    expect(changes).toEqual({ lines: [], parts: ['sales'] });
    expect(await csv(2, 'changes')).toContain('The totals are the same, single rows changed');
  });

  it('is made by itself on the fourth day, also after an admin made one before it', async () => {
    const on = (dayOfMonth: number) =>
      clock.set(Temporal.ZonedDateTime.from(`2026-12-0${dayOfMonth}T00:05[${zone}]`).toInstant());
    on(1);
    await ask();
    expect(await build()).toMatchObject({ asked: 0, ready: 1 });
    on(3);
    expect(await build()).toMatchObject({ asked: 0 });
    on(4);
    expect(await build()).toEqual({ asked: 1, ready: 0, unchanged: 1, failed: 0 });
    expect(await build()).toMatchObject({ asked: 0 });
  });

  it('is made again when only the money checks changed, and names them', async () => {
    await build();
    checks = [{ ...checks[0]!, state: 'match', compared: 3, found: 0 }];
    expect(await again()).toMatchObject({ ready: 1 });
    expect(await csv(2, 'money-checks')).toContain('2026-11-01,payments,match,3,0');
    expect(await csv(2, 'changes')).toContain('Money checks');
  });

  it('is made again when its file is gone or damaged, and waits for a storage that is down', async () => {
    await build();
    const good = deps.objectStore;
    const reads = (get: ObjectStore['get']) => (deps = { ...deps, objectStore: { ...good, get } });
    reads(() => Promise.reject(new ObjectStoreUnavailableError()));
    expect(await again()).toMatchObject({ failed: 1 });
    expect(store.rows.at(-1)!.failure).toBe('storage-unavailable');
    reads(() => Promise.resolve(null));
    expect(await again()).toMatchObject({ ready: 1 });
    reads(() => Promise.resolve(Buffer.from('other')));
    expect(await again()).toMatchObject({ ready: 1 });
    deps = { ...deps, objectStore: good };
    expect(await again()).toMatchObject({ unchanged: 1 });
    expect(store.rows.at(-1)!.version).toBeNull();
  });

  it('rests a few minutes after an answer, and not after a failure', async () => {
    await ask();
    await build();
    expect(await ask()).toMatchObject({ error: { code: 'month-end.just-made' } });
    clock.advance(Temporal.Duration.from({ minutes: 6 }));
    sellers = null;
    await ask();
    expect(await build()).toMatchObject({ failed: 1 });
    expect(await value(ask())).toEqual({ created: true });
  });

  it('is empty, with zeros, for a month in which nothing happened', async () => {
    facts = { ...facts, sales: [] };
    sellers = { ledger: [], payouts: [], paidBefore: [], closing: [] };
    credit = { opening: new Map(), movements: [], closing: new Map() };
    expect(await build()).toMatchObject({ ready: 1 });
    const zero = currency === 'JPY' ? '0' : '0.00';
    expect(await csv(1, 'summary')).toContain(`"Goods sold, with tax",${currency},${zero}`);
    expect((await csv(1, 'sales'))?.trimEnd().split('\r\n')).toHaveLength(1);
  });

  it('keeps an unknown figure unknown, and two currencies apart', async () => {
    facts = {
      ...facts,
      fees: [
        {
          ...{ day: day('2026-11-02'), kind: 'payment-processing', currency: 'USD' },
          ...{ fees: 1, amount: 250n, tax: 0n, withoutTax: 1 },
        },
      ],
      invoices: [
        {
          ...{ invoiceId: 'inv', day: day('2026-11-09'), fleet: 'uber', currency },
          ...{ billed: 900n, tax: null },
        },
      ],
    };
    await build();
    const summary = await csv(1, 'summary');
    expect(summary).toContain('"Card fees, with tax",USD,2.50');
    expect(summary).toContain(`"Card fees, with tax",${currency},0`);
    // No fee with a stated tax: not known in both places, never 0.
    expect(summary).toContain('"Tax in the fees, as far as Stripe stated it",USD,not known');
    expect(await csv(1, 'payment-fees')).toContain('USD,1,2.50,,1');
    expect(summary).toContain(`Tax in the courier invoices,${currency},not known`);
    expect((await value(viewMonthEnd(deps, admin, NOV))).latest!.figures!.incomplete).toBe(true);
    const { bytes } = await value(download(1));
    expect(unzip(bytes).get('README.txt')!.toString()).toContain('NOT COMPLETE');
  });

  it.each([
    ['history-not-ready', () => (history = 'running')],
    ['history-not-ready', () => (history = 'failed')],
    ['too-large', () => (sellers = null)],
    [
      'not-tied',
      () => (sellers = { ...sellers!, closing: [{ ...sellers!.closing[0]!, ledger: 1n }] }),
    ],
    ['not-tied', () => (credit = { ...credit, closing: new Map([[currency, 181n]]) })],
    [
      'storage-unavailable',
      () =>
        (deps = {
          ...deps,
          objectStore: {
            ...deps.objectStore,
            put: () => Promise.reject(new ObjectStoreUnavailableError()),
          },
        }),
    ],
  ])('says why there is none: %s', async (failure, broken) => {
    broken();
    expect(await build()).toMatchObject({ ready: 0, failed: 1 });
    expect(store.rows[0]).toMatchObject({ state: 'failed', failure, version: null, file: null });
    // Not at once again, later up to three times in all, or as long as it takes for what ends by itself.
    const passing = ['history-not-ready', 'storage-unavailable'].includes(failure);
    expect((await build()).asked).toBe(0);
    for (const asked of passing ? [1, 1, 1, 1] : [1, 1, 0, 0]) {
      clock.advance(Temporal.Duration.from({ hours: 13 }));
      expect((await build()).asked).toBe(asked);
    }
  });

  it('ends as failed when a read throws, and tells the worker', async () => {
    deps = { ...deps, reader: { ...deps.reader, books: () => Promise.reject(new Error('down')) } };
    await expect(build()).rejects.toThrow('down');
    expect(store.rows[0]).toMatchObject({ state: 'failed', failure: 'unexpected' });
  });

  it('takes over a build whose process died, a few times, and never lets the first one end it', async () => {
    await ask();
    const died = (await store.take(market, NOW, NOW))!;
    expect(await build()).toMatchObject({ ready: 0, failed: 0 });
    clock.advance(Temporal.Duration.from({ minutes: 16 }));
    expect(await build()).toMatchObject({ ready: 1 });
    expect(await store.finish(market, died, { state: 'unchanged' }, clock.now())).toBe(false);
    clock.advance(Temporal.Duration.from({ minutes: 6 }));
    await ask();
    store.rows.at(-1)!.takes = 3;
    expect(await build()).toMatchObject({ ready: 0, failed: 1 });
  });

  it('is asked for once by two admins, and only for a month that ended', async () => {
    expect(await value(ask())).toEqual({ created: true });
    expect(await value(ask())).toEqual({ created: false });
    expect(audit).toHaveLength(1);
    for (const asked of ['2026-12', '2027-01', '2019-11']) {
      expect(await ask(admin, month(asked))).toMatchObject({
        error: { code: 'month-end.not-open' },
      });
    }
    expect(await ask(admin, month('2019-12'))).toMatchObject({ ok: true });
    expect(await ask(system)).toMatchObject({ error: { code: 'access.denied' } });
    expect(await download(1, system)).toMatchObject({ error: { code: 'access.denied' } });
  });

  it('gives no file that is damaged, gone or not written down', async () => {
    await build();
    const { objectKey } = store.rows[0]!.file!;
    const good = await files.get(objectKey);
    files = { ...deps.objectStore, get: () => Promise.resolve(Buffer.from('other')) };
    expect(await download(1)).toMatchObject({ error: { code: 'month-end.file-damaged' } });
    files = { ...deps.objectStore, get: () => Promise.resolve(null) };
    expect(await download(1)).toMatchObject({ error: { code: 'month-end.file-unavailable' } });
    files = {
      ...deps.objectStore,
      get: () => Promise.reject(new ObjectStoreUnavailableError()),
    };
    expect(await download(1)).toMatchObject({ error: { code: 'month-end.file-unavailable' } });
    expect(await download(2)).toMatchObject({ error: { code: 'month-end.not-found' } });
    expect(audit).toEqual([]);
    files = { ...deps.objectStore, get: () => Promise.resolve(good) };
    deps = { ...deps, audit: { record: () => Promise.reject(new Error('audit down')) } };
    await expect(download(1)).rejects.toThrow('audit down');
  });

  it('goes after the years of the rule, never under a hold, and leaves nothing behind', async () => {
    await build();
    const key = store.rows[0]!.file!.objectKey;
    const orphan = key.replace(/[^/]*$/, 'left-behind');
    await files.put(orphan, Buffer.from('half'));
    let kept: { years: number } | null = null;
    const purge = () =>
      value(
        new PurgeMonthEnds(gate, {
          ...deps,
          retention: {
            toDeleteBy: () => Promise.resolve(kept as never),
            mustKeep: () => Promise.resolve(kept === null),
          },
        }).execute(system, {}),
      );
    clock.set(NOW.toZonedDateTimeISO('UTC').add({ years: 7, days: 1 }).toInstant());
    // On hold nothing goes, a file no version names neither: after a restore it may be the only copy.
    expect(await purge()).toEqual({ purged: 0, orphans: 0 });
    kept = { years: 8 };
    expect(await purge()).toEqual({ purged: 0, orphans: 1 });
    kept = { years: 7 };
    expect(await purge()).toEqual({ purged: 1, orphans: 0 });
    expect(await files.get(key)).toBeNull();
    expect(await purge()).toEqual({ purged: 0, orphans: 0 });
    expect(await download(1)).toMatchObject({ error: { code: 'month-end.purged' } });
    // The figures stay.
    expect(store.rows[0]!.figures!.lines.length).toBeGreaterThan(10);
  });

  it('has nothing to purge without a storage', async () => {
    const down = () => Promise.reject(new ObjectStoreUnavailableError());
    deps = { ...deps, objectStore: { ...deps.objectStore, list: down } };
    const purge = new PurgeMonthEnds(gate, {
      ...deps,
      retention: {
        toDeleteBy: () => Promise.resolve({ years: 7 } as never),
        mustKeep: () => Promise.resolve(false),
      },
    });
    expect(await value(purge.execute(system, {}))).toEqual({ purged: 0, orphans: 0 });
  });

  it('lists the ended months since the first sale', async () => {
    await build();
    const list = await value(listMonthEnds(deps, admin, null));
    expect(list).toMatchObject({ currency, timeZone: zone, year: 2026, years: [2026] });
    expect(list.months.map((row) => [row.month, row.latest?.version])).toEqual([[NOV, 1]]);
    deps = { ...deps, reader: { ...deps.reader, firstSaleDay: () => Promise.resolve(null) } };
    expect(await value(listMonthEnds(deps, admin, null))).toMatchObject({ years: [], months: [] });
    expect(await viewMonthEnd(deps, admin, month('2026-12'))).toMatchObject({
      error: { code: 'month-end.not-found' },
    });
  });

  it('gives the same fingerprint in whatever order the rows came', () => {
    const books = { ...facts, month: NOV, currency, sellers: sellers!, credit };
    const turned = {
      ...books,
      sellers: { ...sellers!, ledger: [...sellers!.ledger].reverse() },
    };
    const [one, two] = [books, turned].map((b) =>
      monthEndFigures(
        b,
        sellerBalances(b.sellers)!,
        { rows: [], openDifferences: new Set() },
        sha256,
      ),
    );
    expect(two!.digest).toBe(one!.digest);
    expect(monthEndChanges(one!, two!)).toEqual({ lines: [], parts: [] });
  });
});
