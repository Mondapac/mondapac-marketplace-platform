import { AsyncLocalStorage } from 'node:async_hooks';
import { Logger } from '@nestjs/common';
import { encodeAuditFields, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { openGate } from '../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import type { UnitOfWork, UnitOfWorkOptions } from '../../../platform/unit-of-work/unit-of-work';
import { REPORTING_AUDIT_ACTIONS } from '../domain/audit';
import { parseMarketDay } from '../domain/facts';
import type { OwnTaxSupplyGroup } from '../domain/own-tax';
import {
  type OwnCostClaimsFrom,
  OWN_TAX_TOPICS,
  type OwnRegistration,
  type RegistrationLimit,
} from '../domain/own-tax-report';
import type { SellerTaxGroup } from '../domain/seller-tax';
import type { BackfillHistory } from './ports/backfill-progress-store';
import { OWN_TAX_BACKFILL_KINDS } from './ports/own-tax-reader';
import { SELLER_TAX_BACKFILL_KINDS } from './ports/seller-tax-reader';
import type { TaxExportDependencies } from './tax-report-export-flow';
import { ExportOwnTax } from './use-cases/export-own-tax.use-case';
import { ExportSellerTax } from './use-cases/export-seller-tax.use-case';
import { ListSellerTax, type ListSellerTaxInput } from './use-cases/list-seller-tax.use-case';
import { ViewMarketplaceOwnTax } from './use-cases/view-marketplace-own-tax.use-case';
import { ViewTaxReport } from './use-cases/view-tax-report.use-case';
import type { SellerTaxListDependencies } from './seller-tax-list-flow';
import { OWN_TAX_TIMEOUT_MS } from './tax-report-flow';

const day = parseMarketDay;
const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Europe/Tallinn' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };

describe.each(TEST_MARKETS)('Analytics > Tax in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const as = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>,
        sessionId: '01990000-0000-7000-8000-0000000000b1' as Id<'Session'>,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-0000000000c1' as Id<'Seller'>) : null,
      }),
      'tax-report-abcd',
    );
  const admin = as('admin');
  const currency = CURRENCIES[code] as string;

  let registrations: readonly OwnRegistration[];
  let histories: { own: BackfillHistory; sellers: BackfillHistory };
  let limit: RegistrationLimit | null;
  let groups: readonly SellerTaxGroup[];
  let supplied: unknown[];
  let costed: unknown[];
  let named: string[][];
  let supplies: readonly OwnTaxSupplyGroup[];
  let timeouts: unknown[];
  let everyName: ReadonlyMap<Id<'Seller'>, string> | null;
  let entries: AuditEntry[];
  let auditDown: boolean;
  let claims: readonly OwnCostClaimsFrom[];
  let feesAsked: string[];
  let startMonth: () => Promise<number | null>;
  const unit = new AsyncLocalStorage<true>();

  // The other modules open units of their own, and units do not nest.
  const outside = <T>(answer: T): Promise<T> =>
    unit.getStore() === true
      ? Promise.reject(new Error('asked inside a unit'))
      : Promise.resolve(answer);
  const commission: OwnTaxSupplyGroup = {
    ...{ supply: 'commission', status: 'registered', taxRecorded: true },
    ...{ items: 1, net: 1_000n, tax: 100n },
  };
  const group = (sellerId: string, over: Partial<SellerTaxGroup> = {}): SellerTaxGroup => ({
    ...{ sellerId: sellerId as Id<'Seller'>, status: 'registered', kind: 'sale', documents: 1 },
    ...{ withoutTax: 0, taxable: 110n, taxFree: 0n, unregistered: 0n, unrecorded: 0n, tax: 10n },
    ...over,
  });

  const deps = (): TaxExportDependencies & SellerTaxListDependencies => ({
    unitOfWork: {
      // Two reports may be read side by side, never one inside the other.
      run: (_: unknown, work: () => Promise<unknown>, options?: UnitOfWorkOptions) => {
        timeouts.push(options?.readOnly === true ? 'read-only' : options?.timeoutMs);
        return unit.run(true, work);
      },
    } as unknown as UnitOfWork,
    ownTax: {
      supplies: (_, asked, { from, to }) => {
        expect(asked).toBe(currency);
        supplied.push(`${from} ${to}`);
        return Promise.resolve(from === '2025-12-28' ? [commission] : supplies);
      },
      costs: (_, days) => {
        costed.push(days.map(({ from, to }) => `${from} ${to}`));
        return Promise.resolve([]);
      },
      ordersWithUnknownFees: (_, until) => {
        feesAsked.push(until);
        return Promise.resolve(0);
      },
    },
    sellerTax: {
      groups: () => Promise.resolve(groups),
      sellerDays: () => Promise.reject(new Error('one seller`s page')),
    },
    progress: {
      historyOf: (_: unknown, kinds: readonly string[]) => {
        if (kinds === OWN_TAX_BACKFILL_KINDS) return Promise.resolve(histories.own);
        expect(kinds).toBe(SELLER_TAX_BACKFILL_KINDS);
        return Promise.resolve(histories.sellers);
      },
    } as unknown as TaxExportDependencies['progress'],
    sources: {
      registrations: () => outside(registrations),
      openTopics: () => outside(new Set(OWN_TAX_TOPICS)),
      registrationLimit: () => outside(limit),
      costClaims: () => outside(claims),
      taxYearMonth: () => startMonth(),
      reportPeriod: () => outside('quarter' as const),
    },
    zone: { zoneOf: () => ZONES[code] as string, currencyOf: () => currency },
    // The next day already in both zones.
    clock: new FixedClock(Temporal.Instant.from('2026-12-26T23:30:00Z')),
    labels: {
      storeNames: (_, ids) => {
        named.push([...ids]);
        return outside(new Map(ids.map((id) => [id, `=Store ${id}`])));
      },
      everyStoreName: () => outside(everyName),
    },
    audit: {
      record: (_: CallContext, entry: AuditEntry) => {
        if (auditDown) return Promise.reject(new Error('no audit'));
        const definition = REPORTING_AUDIT_ACTIONS.find(({ action }) => action === entry.action)!;
        const checked = encodeAuditFields(definition.after, entry.after, {
          isKnownPermissionKey: () => false,
        });
        expect(checked).toMatchObject({ ok: true });
        entries.push(entry);
        return Promise.resolve();
      },
    },
    sheetWriter: new ExceljsSheetWriter(),
  });
  const view = async (period: Parameters<ViewTaxReport['execute']>[1]['period'] = null) => {
    const answer = await new ViewTaxReport(openGate(), deps()).execute(admin, { period });
    if (!answer.ok) throw new Error(answer.error.code);
    return answer.value;
  };
  const LIST: ListSellerTaxInput = {
    period: null,
    filter: { view: 'all', q: null, taxRecord: null },
    ...{ sort: 'sales', direction: 'desc' },
    query: { sort: 'sales', direction: 'desc', page: 1, pageSize: 1, paging: 'pages' },
  };
  const textOf = async (chunks: AsyncIterable<string | Uint8Array>) => {
    let text = '';
    for await (const chunk of chunks) text += chunk as string;
    return text;
  };

  beforeEach(() => {
    registrations = [{ registered: true, from: day('2025-07-01') }];
    histories = { own: 'complete', sellers: 'complete' };
    limit = { thresholdMinor: 1_200, warnFromPercent: 80, refunds: 'not-subtracted' };
    claims = [{ from: null, courierInvoices: 'claimed', cardFees: 'claimed' }];
    feesAsked = [];
    groups = [group('a'), group('b', { taxable: 330n, tax: 30n })];
    [supplied, costed, named, entries] = [[], [], [], []];
    timeouts = [];
    supplies = [commission];
    everyName = new Map(groups.map(({ sellerId }) => [sellerId, `=Store ${sellerId}`]));
    auditDown = false;
    startMonth = () => outside(7);
  });
  afterEach(() => jest.restoreAllMocks());

  it('opens on the quarter of the Tax settings, up to the Market`s today', async () => {
    const today = '2026-12-27';
    const answer = await view();
    expect(answer).toMatchObject({
      ...{ today, currency, period: { id: 'quarter', range: { from: '2026-10-01', to: today } } },
      own: { status: 'registered', since: '2025-07-01', counted: null },
      sellers: { totals: { sales: 440n, netTax: 40n } },
    });
    expect(supplied).toEqual([`2026-10-01 ${today}`]);
    expect(costed).toEqual([[`2026-10-01 ${today}`]]);
  });

  it('counts only the registered days of a period in which it registered', async () => {
    registrations = [
      { registered: false, from: day('2025-07-01') },
      { registered: true, from: day('2026-11-15') },
    ];
    const { own } = await view();
    expect(own).toMatchObject({
      since: '2026-11-15',
      counted: [{ from: '2026-11-15', to: '2026-12-27' }],
    });
    expect(costed).toEqual([['2026-11-15 2026-12-27']]);
  });

  it('reads the costs by the rule of their own days, and unknown fees only where they are claimed', async () => {
    const from = (start: string | null, cardFees: 'claimed' | 'not-claimed') => ({
      ...{
        from: start === null ? null : day(start),
        courierInvoices: 'claimed' as const,
        cardFees,
      },
    });
    claims = [from(null, 'claimed'), from('2026-11-01', 'not-claimed')];
    await view();
    expect(costed).toEqual([['2026-10-01 2026-10-31'], ['2026-11-01 2026-12-27']]);
    // Only up to the last day on which fees are claimed.
    expect(feesAsked).toEqual(['2026-10-31']);
    claims = [from(null, 'claimed'), from('2026-10-01', 'not-claimed')];
    await view();
    expect(costed.slice(2)).toEqual([['2026-10-01 2026-12-27']]);
    expect(feesAsked).toHaveLength(1);
  });

  it('shows the income of 12 months while not registered, whatever the period', async () => {
    registrations = [{ registered: false, from: day('2025-07-01') }];
    expect((await view('last-month')).own).toEqual({
      ...{ status: 'not-registered', history: 'complete' },
      income: {
        ...{ income: 1_000n, refunded: 0n, refundsTakenOff: false },
        ...{ limit: 1_200n, state: 'near' },
      },
      days: { from: '2025-12-28', to: '2026-12-27' },
      figures: expect.objectContaining({ incomplete: false }) as unknown,
    });
    expect(costed).toEqual([]);
    supplies = [{ ...commission, status: 'not-registered', taxRecorded: false, tax: 0n }];
    expect((await view('last-month')).own).toMatchObject({ figures: null });
  });

  it('takes the refund of a registered order off in a quarter after the registration', async () => {
    registrations = [
      { registered: true, from: day('2025-07-01') },
      { registered: false, from: day('2026-10-01') },
    ];
    supplies = [{ ...commission, supply: 'commission-refund', net: 200n, tax: 20n }];
    expect((await view()).own).toMatchObject({
      ...{ status: 'not-registered', income: { income: 1_000n } },
      figures: { totals: { collected: -20n, toPay: -20n }, ordersWithUnknownFees: 0 },
    });
    expect(costed).toEqual([]);
  });

  it('reads the registered days apart only for a sale without a status', async () => {
    registrations = [
      { registered: false, from: day('2025-07-01') },
      { registered: true, from: day('2026-11-15') },
    ];
    const unknown = { ...commission, status: 'unknown' as const };
    supplies = [commission, { ...unknown, supply: 'commission-refund' }];
    await view();
    expect(supplied).toEqual(['2026-10-01 2026-12-27']);
    supplies = [commission, unknown];
    await view();
    expect(supplied.slice(1)).toEqual(['2026-10-01 2026-12-27', '2026-11-15 2026-12-27']);
  });

  it('gives the page and the file more time than the highlight, which stops when aborted', async () => {
    await view();
    expect(new Set(timeouts)).toEqual(new Set([OWN_TAX_TIMEOUT_MS, 'read-only']));
    timeouts = [];
    const highlight = (signal: AbortSignal) =>
      new ViewMarketplaceOwnTax(openGate(), deps()).execute(admin, { period: '7d', signal });
    expect(await highlight(new AbortController().signal)).toMatchObject({ ok: true });
    expect(timeouts).toEqual([undefined]);
    supplied = [];
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    expect(await highlight(AbortSignal.abort())).toEqual({
      ...{ ok: false, error: { code: 'access.unavailable' } },
    });
    expect(supplied).toEqual([]);
    expect(log).toHaveBeenCalled();
  });

  it('says nothing of a period whose status nobody recorded, and reads nothing for it', async () => {
    registrations = [];
    expect((await view()).own).toEqual({ status: 'unknown' });
    registrations = [{ registered: true, from: day('2026-12-01') }];
    expect((await view('last-quarter')).own).toEqual({ status: 'unknown' });
    expect(supplied).toEqual([]);
  });

  it('holds each part back while its own older orders are not in', async () => {
    histories = { own: 'running', sellers: 'complete' };
    let answer = await view();
    expect(answer.own).toEqual({ status: 'registered', history: 'running' });
    expect(answer.sellers).toMatchObject({ history: 'complete' });
    histories = { own: 'complete', sellers: 'failed' };
    answer = await view();
    expect(answer.own).toMatchObject({ history: 'complete' });
    expect(answer.sellers).toEqual({ history: 'failed' });
    expect(supplied).toHaveLength(1);
  });

  it('refuses a seller, and answers no figure when a rule cannot be read', async () => {
    for (const read of [
      new ViewTaxReport(openGate(), deps()).execute(as('seller'), { period: null }),
      new ViewMarketplaceOwnTax(openGate(), deps()).execute(as('seller'), { period: '7d' }),
      new ListSellerTax(openGate(), deps()).execute(as('seller'), LIST),
      new ExportOwnTax(openGate(), deps()).execute(as('seller'), { period: null, format: 'csv' }),
    ]) {
      expect(await read).toEqual({ ok: false, error: { code: 'access.denied' } });
    }
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    startMonth = () => Promise.reject(new RangeError('1200'));
    expect(await new ViewTaxReport(openGate(), deps()).execute(admin, { period: null })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
    expect(JSON.stringify(log.mock.calls)).toContain('RangeError');
    expect(JSON.stringify(log.mock.calls)).not.toContain('1200');
  });

  it('gives the dashboard the figures of its own days', async () => {
    const answer = await new ViewMarketplaceOwnTax(openGate(), deps()).execute(admin, {
      period: '7d',
    });
    expect(answer).toMatchObject({
      value: { currency, highlight: { figures: { totals: { toPay: 100n } } } },
    });
    expect(supplied).toEqual(['2026-12-21 2026-12-27']);
  });

  it('pages the sellers, naming only those it shows unless a search needs every name', async () => {
    const list = new ListSellerTax(openGate(), deps());
    const page = await list.execute(admin, LIST);
    expect(page).toMatchObject({
      value: {
        history: 'complete',
        page: { items: [{ id: 'b:registered', name: '=Store b' }], total: 2, hasNext: true },
      },
    });
    expect(named).toEqual([['b']]);
    const found = await list.execute(admin, { ...LIST, filter: { ...LIST.filter, q: 'store A' } });
    expect(found).toMatchObject({ value: { page: { items: [{ id: 'a:registered' }], total: 1 } } });
    // Without every name the search would say that no store matches.
    everyName = null;
    for (const refused of [
      { ...LIST, filter: { ...LIST.filter, q: 'store A' } },
      { ...LIST, sort: 'name' as const },
    ]) {
      expect(await list.execute(admin, refused)).toEqual({
        ...{ ok: false, error: { code: 'access.unavailable' } },
      });
    }
    expect(await list.execute(admin, LIST)).toMatchObject({ ok: true });
    histories.sellers = 'running';
    expect(await list.execute(admin, LIST)).toMatchObject({
      value: { history: 'running', page: { items: [], total: 0 } },
    });
  });

  it('exports the ticked sellers with guarded names, and audits no figure', async () => {
    const file = await new ExportSellerTax(openGate(), deps()).execute(admin, {
      ...{ period: LIST.period, filter: LIST.filter, sort: LIST.sort, direction: LIST.direction },
      ...{ format: 'csv', ids: ['a:registered'] },
    });
    if (!file.ok) throw new Error(file.error.code);
    expect(file.value.filename).toBe('seller-tax-2026-10-01-2026-12-27.csv');
    const text = await textOf(file.value.chunks);
    expect(text).toContain("'=Store a");
    expect(text).not.toContain('Store b');
    expect(entries).toHaveLength(1);
    const midnight = Temporal.PlainDate.from('2026-10-01').toZonedDateTime(ZONES[code] as string);
    expect(entries[0]).toMatchObject({
      ...{ action: 'reporting.seller-tax-report.exported', targetId: 'seller-tax' },
      after: {
        ...{ period: 'quarter-to-date', days: 88, format: 'csv', rowCount: 1 },
        ...{ selection: 'chosen-rows', rangeStart: midnight.toInstant() },
      },
    });
  });

  it('exports Mondapac`s own part only with a figure on the page, and never unaudited', async () => {
    const run = () =>
      new ExportOwnTax(openGate(), deps()).execute(admin, { period: 'last-month', format: 'csv' });
    const file = await run();
    if (!file.ok) throw new Error(file.error.code);
    expect(file.value.filename).toBe('mondapac-tax-2026-11-01-2026-11-30.csv');
    expect(await textOf(file.value.chunks)).toContain('"Commission, after refunds"');
    expect(entries).toMatchObject([
      { action: 'reporting.own-tax-report.exported', after: { period: 'last-month', days: 30 } },
    ]);
    const notReady = { ok: false, error: { code: 'tax-report.not-ready' } };
    histories.own = 'failed';
    expect(await run()).toEqual(notReady);
    registrations = [];
    expect(await run()).toEqual(notReady);
    registrations = [{ registered: true, from: day('2025-07-01') }];
    histories.own = 'complete';
    auditDown = true;
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    expect(await run()).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    expect(entries).toHaveLength(1);
  });
});
