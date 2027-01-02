import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { DeliveryExportDependencies } from '../../src/modules/reporting/application/delivery-list-export';
import type { DeliveryListPage } from '../../src/modules/reporting/application/delivery-list-flow';
import type { DeliveryListInput } from '../../src/modules/reporting/application/delivery-list-query';
import type { DeliveryListLabels } from '../../src/modules/reporting/application/ports/delivery-report-labels';
import { ExportDeliveries } from '../../src/modules/reporting/application/use-cases/export-deliveries.use-case';
import { ListDeliveries } from '../../src/modules/reporting/application/use-cases/list-deliveries.use-case';
import { ViewDeliveryReport } from '../../src/modules/reporting/application/use-cases/view-delivery-report.use-case';
import {
  deliveryCostOf,
  type DeliveryCostSource,
} from '../../src/modules/reporting/domain/delivery-cost';
import type { DeliverySortKey } from '../../src/modules/reporting/domain/delivery-list';
import { marketDayOf } from '../../src/modules/reporting/domain/facts';
import { PrismaDeliveryCostStore } from '../../src/modules/reporting/infrastructure/prisma-delivery-cost-store';
import { PrismaDeliveryListReader } from '../../src/modules/reporting/infrastructure/prisma-delivery-list-reader';
import { PrismaDeliveryReportReader } from '../../src/modules/reporting/infrastructure/prisma-delivery-report-reader';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { ExceljsSheetWriter } from '../../src/platform/list-export';
import { openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The Deliveries list on PostgreSQL (delivery cost report, PR 2.3), for both Market fixtures, as the
// application role: rows written by the store the event worker uses, read back through the list's own
// use cases. The rows of a range add up to the report of that range, each filter and sort picks what
// it says, both paging modes walk the whole list once, and no row of another Market is in it.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
// Years of its own, one for each Market: the database is shared with the other specs.
const YEARS: Record<string, number> = { AU: 2044, ZZ: 2046 };

type Name = 'plain' | 'changed' | 'free' | 'refunded' | 'waiting' | 'old' | 'cancelled' | 'next';

describe.each(TEST_MARKETS)('the deliveries list in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  const year = YEARS[code] as number;
  const NOW = Temporal.Instant.from(`${year}-05-10T02:00:00Z`);
  const RANGE = { from: `${year}-05-01`, to: `${year}-05-03` };
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator(clock);
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
  );
  const [saffron, medina] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
  const accountId = ids.next<'Account'>();
  const at = (day: string, time = '12:00') =>
    Temporal.PlainDateTime.from(`${day}T${time}`).toZonedDateTime(zone.zoneOf(market)).toInstant();
  const minor = (amount: bigint) => money(amount, currency);
  const rows = {} as Record<Name, DeliveryCostSource>;
  const idOf = (name: Name) => rows[name].sellerOrderId;
  let db: Persistence;
  let deps: DeliveryExportDependencies;
  let costs: PrismaDeliveryCostStore;

  const put = async (over: Partial<DeliveryCostSource>, target: MarketContext = market) => {
    const source: DeliveryCostSource = {
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderId: ids.next<'Order'>(),
      sellerId: saffron,
      currency: zone.currencyOf(target),
      paidAt: at(`${year}-05-01`),
      deliveryMethod: 'instant',
      deliveryState: 'QLD',
      stage: 'delivered',
      closed: false,
      courierBooked: true,
      attention: null,
      quote: { fleet: 'uber_direct', amount: 1000n, margin: 200n },
      price: 1200n,
      discount: 0n,
      freeDeliveryReason: null,
      refunded: 0n,
      booking: { fleet: 'uber_direct', progress: 'delivered' },
      fallback: null,
      fees: null,
      invoiced: null,
      charged: null,
      creditedByMistake: null,
      ...over,
    };
    const done = await db.unitOfWork.run(target, async () => {
      await costs.put(target, [
        {
          source,
          cost: deliveryCostOf(source),
          paidDay: marketDayOf(source.paidAt, zone.zoneOf(target)),
          readAt: NOW,
        },
      ]);
      return ok(null);
    });
    if (!done.ok) throw new Error('unit failed');
    return source;
  };

  /** The owners' answers; a test changes one for a while. */
  const audited: AuditEntry[] = [];
  const answers = {
    auditDown: false,
    costs: true,
    capped: false,
    rowsComplete: true,
    overCap: () => [idOf('changed')] as readonly Id<'SellerOrder'>[] | null,
  };
  const labels: DeliveryListLabels = {
    storeNames: () => Promise.resolve(new Map([[saffron, 'Saffron House']])),
    everyStoreName: () => Promise.reject(new Error('not this list')),
    orderReferences: () => Promise.resolve(new Map()),
    deliveryRows: (_context, sellerOrderIds) =>
      Promise.resolve({
        rows: new Map(
          sellerOrderIds.map((id) => [
            id,
            {
              reference: `MP-${id.slice(-4)}`,
              accountId,
              customer: { displayName: '=Dana', email: 'dana@example.com' },
              costOverCap: id === idOf('changed') ? ('open' as const) : null,
            },
          ]),
        ),
        complete: answers.rowsComplete,
      }),
    deliveriesOf: (_context, by) =>
      Promise.resolve(
        'reference' in by && by.reference === 'nonsense'
          ? 'invalid'
          : { sellerOrderIds: [idOf('refunded')], capped: answers.capped, searched: true },
      ),
    storesMatching: () => Promise.resolve({ sellerIds: [medina], capped: false }),
    overCostCap: () => Promise.resolve(answers.overCap()),
  };
  const ask = (input: DeliveryListInput) =>
    new ListDeliveries(openGate(), deps).execute(admin, input);
  const list = async (input: DeliveryListInput): Promise<DeliveryListPage> => {
    const read = await ask(input);
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    return read.value;
  };
  const names = (page: DeliveryListPage) =>
    page.rows.map(
      (row) =>
        Object.entries(rows).find(
          ([, { sellerOrderId }]) => sellerOrderId === row.sellerOrderId,
        )?.[0],
    );
  const found = async (input: DeliveryListInput) => names(await list({ ...RANGE, ...input }));

  beforeAll(async () => {
    db = createPersistence();
    costs = new PrismaDeliveryCostStore(db.service, () => NOW);
    deps = {
      unitOfWork: db.unitOfWork,
      reader: new PrismaDeliveryListReader(db.service),
      report: new PrismaDeliveryReportReader(db.service),
      labels,
      zone,
      regions: { regionsOf: () => ['QLD', 'NSW'] },
      clock,
      sheetWriter: new ExceljsSheetWriter(),
      audit: {
        record: (_context, entry) => {
          if (answers.auditDown) return Promise.reject(new Error('down'));
          audited.push(entry);
          return Promise.resolve();
        },
      },
      costsProbe: {
        execute: () =>
          Promise.resolve(answers.costs ? ok({ held: true }) : err({ code: 'access.denied' })),
      },
    };
    // From the first to the last minute of the range, the newest last.
    rows.plain = await put({ paidAt: at(`${year}-05-01`, '00:00') });
    rows.changed = await put({
      paidAt: at(`${year}-05-01`, '09:00'),
      discount: 1200n,
      freeDeliveryReason: 'threshold',
      fallback: { fleet: 'zoom2u', price: minor(2680n) },
      booking: { fleet: 'zoom2u', progress: 'picked-up' },
      stage: 'shipped',
      deliveryState: 'VIC',
    });
    rows.free = await put({
      paidAt: at(`${year}-05-01`, '10:00'),
      discount: 1200n,
      deliveryMethod: 'scheduled',
      creditedByMistake: minor(60n),
    });
    rows.refunded = await put({
      paidAt: at(`${year}-05-02`, '08:00'),
      refunded: 1200n,
      fees: minor(50n),
      sellerId: medina,
    });
    rows.waiting = await put({
      paidAt: at(`${year}-05-02`, '09:00'),
      booking: null,
      courierBooked: false,
      stage: 'ready',
      deliveryState: null,
    });
    // Older than quotes: no fleet, no cost, never a zero.
    rows.old = await put({
      paidAt: at(`${year}-05-02`, '10:00'),
      quote: null,
      booking: null,
      courierBooked: false,
    });
    rows.cancelled = await put({
      paidAt: at(`${year}-05-03`, '23:59'),
      booking: null,
      courierBooked: false,
      stage: 'cancelled',
      closed: true,
      refunded: 1200n,
    });
    rows.next = await put({ paidAt: at(`${year}-05-04`, '00:00') });
    // Never read: another currency, and the other Market.
    await put({ currency: 'EUR' });
    await put({}, other);
  });
  afterAll(() => db.close());
  afterEach(() => Object.assign(answers, { costs: true, capped: false, rowsComplete: true }));

  it('lists the newest payment first, with every figure of the row', async () => {
    const page = await list(RANGE);
    expect(names(page)).toEqual([
      'cancelled',
      'old',
      'waiting',
      'refunded',
      'free',
      'changed',
      'plain',
    ]);
    expect(page).toMatchObject({ total: 7, page: 1, pageSize: 25, nextCursor: null });
    expect(page.rows[5]).toMatchObject({
      reference: `MP-${idOf('changed').slice(-4)}`,
      storeName: 'Saffron House',
      customer: { displayName: '=Dana' },
      costOverCap: true,
      state: 'VIC',
      stage: 'shipped',
      fleet: 'uber_direct',
      deliveryPrice: minor(1200n),
      freeDelivery: minor(1200n),
      freeDeliveryReason: 'threshold',
      refunded: minor(0n),
      buyerPaid: minor(0n),
      costs: {
        status: 'estimate',
        courier: 'zoom2u',
        fleetPrice: minor(1000n),
        margin: minor(200n),
        fallback: { fleet: 'zoom2u', price: minor(2680n), absorbed: minor(1680n) },
        courierCost: minor(2680n),
        result: minor(-2680n),
      },
    });
    expect(page.rows[4]?.costs).toMatchObject({
      creditedByMistake: minor(60n),
      result: minor(-1060n),
      fallback: null,
    });
    // A cost nobody can tell is null, never zero.
    expect(page.rows[1]).toMatchObject({
      fleet: null,
      costs: { status: 'not-recorded', courier: null, fleetPrice: null, courierCost: null },
    });
    expect(page.rows[2]?.costs).toMatchObject({
      status: 'waiting',
      courierCost: null,
      result: null,
    });
  });

  it('holds the rows the report of the same days adds up', async () => {
    const report = await new ViewDeliveryReport(openGate(), {
      unitOfWork: db.unitOfWork,
      reader: new PrismaDeliveryReportReader(db.service),
      zone,
      clock,
      labels,
    }).execute(admin, { period: RANGE as never });
    if (!report.ok) throw new Error(report.error.code);
    const { figures, notInResult } = report.value.summary.tally;
    const counted = await list({ ...RANGE, costStatus: 'known', pageSize: 100 });
    const sum = (of: (row: DeliveryListPage['rows'][number]) => bigint) =>
      counted.rows.reduce((total, row) => total + of(row), 0n);
    expect(counted.total).toBe(figures.deliveries);
    expect(sum((row) => row.buyerPaid.amount)).toBe(figures.buyersPaid);
    expect(sum((row) => row.freeDelivery.amount)).toBe(figures.freeDelivery);
    expect(sum((row) => row.costs!.courierCost!.amount)).toBe(figures.courierCost);
    expect(sum((row) => row.costs!.result!.amount)).toBe(figures.result);
    for (const [costStatus, count] of [
      ['waiting', notInResult.waiting],
      ['not-recorded', notInResult.notRecorded],
      ['not-counted', notInResult.notCounted],
    ] as const) {
      expect((await list({ ...RANGE, costStatus })).total).toBe(count);
      expect(count).toBe(1);
    }
  });

  it('lists a confirmed cost with the parts that make it, found by its own filter', async () => {
    const day = `${year}-06-01`;
    const billed = await put({
      paidAt: at(day),
      fees: minor(100n),
      invoiced: {
        price: minor(1300n),
        cancelBilled: false,
        other: minor(-50n),
        disputed: { charges: 1, amount: minor(70n) },
      },
    });
    const estimated = await put({ paidAt: at(day) });
    const range = { from: day, to: day };
    const confirmed = await list({ ...range, costStatus: 'confirmed' });
    expect(confirmed.total).toBe(1);
    expect(confirmed.rows[0]).toMatchObject({
      sellerOrderId: billed.sellerOrderId,
      costs: {
        status: 'confirmed',
        courierPrice: minor(1300n),
        fees: minor(100n),
        otherInvoiceCharges: minor(-50n),
        courierCost: minor(1350n),
        result: minor(-150n),
      },
    });
    const estimates = await list({ ...range, costStatus: 'estimate' });
    expect(estimates.rows.map((row) => row.sellerOrderId)).toEqual([estimated.sellerOrderId]);
    expect((await list({ ...range, costStatus: 'known' })).total).toBe(2);
    expect((await list({ ...range, tab: 'loss' })).total).toBe(1);

    const made = await file({
      ...range,
      costStatus: 'confirmed',
      columns: 'courierPrice,otherInvoiceCharges,courierCost,costStatus',
    });
    if (!('lines' in made)) throw new Error(made.code);
    const amounts = code === 'AU' ? ['13.00', '-0.5', '13.50'] : ['1300', '-50', '1350'];
    expect(made.lines[0]).toContain('Courier price,Courier price currency,Other courier charges');
    expect(made.lines[1]).toBe(
      `${billed.orderId},delivered,${amounts.map((amount) => `${amount},${currency}`).join()},confirmed`,
    );
  });

  it.each<[DeliveryListInput, Name[]]>([
    [{ tab: 'loss' }, ['refunded', 'free', 'changed']],
    [{ tab: 'cost-over-cap' }, ['changed']],
    [{ tab: 'in-progress' }, ['waiting', 'changed']],
    [{ tab: 'delivered' }, ['old', 'refunded', 'free', 'plain']],
    [{ tab: 'cancelled' }, ['cancelled']],
    [{ deliveryMethod: 'scheduled' }, ['free']],
    // The quoted fleet, and the one that carries it: the report counts by the second.
    [{ fleet: 'uber_direct', tab: 'in-progress' }, ['waiting', 'changed']],
    [{ courier: 'uber_direct', tab: 'in-progress' }, ['waiting']],
    [{ courier: 'zoom2u' }, ['changed']],
    [{ courier: 'not-recorded' }, ['old']],
    [{ state: 'VIC' }, ['changed']],
    [{ state: 'not-recorded' }, ['waiting']],
    [{ freeDelivery: 'threshold' }, ['changed']],
    [{ freeDelivery: 'not-recorded' }, ['free']],
    [{ from: `${YEARS[code]}-05-03`, to: `${YEARS[code]}-05-04` }, ['next', 'cancelled']],
    [{ to: `${YEARS[code]}-05-01`, tab: 'delivered' }, ['free', 'plain']],
    // The customer's delivery, or a delivery of the store.
    [{ search: 'medina' }, ['refunded']],
    [{ q: 'MP-7K3D-9QXA' }, ['refunded']],
  ])('filters by %j', async (input, expected) => {
    expect(await found(input)).toEqual(expected);
  });

  it('finds one delivery by its own id or its order id, and those of one store', async () => {
    expect(await found({ q: idOf('free') })).toEqual(['free']);
    expect(await found({ q: rows.changed.orderId })).toEqual(['changed']);
    expect(await found({ sellerId: medina })).toEqual(['refunded']);
  });

  it.each<[DeliverySortKey, Name[][]]>([
    ['result', [['changed'], ['free'], ['refunded'], ['plain']]],
    // Two deliveries that cost the same follow their ids.
    ['courier-cost', [['plain', 'free'], ['refunded'], ['changed']]],
  ])('sorts by %s, and a row without the figure comes last both ways', async (sort, ascending) => {
    const up = await found({ sort, direction: 'asc' });
    const down = await found({ sort, direction: 'desc' });
    const byId = (a: Name, b: Name) => (idOf(a) < idOf(b) ? -1 : 1);
    expect(up.slice(0, 4)).toEqual(ascending.flatMap((equal) => [...equal].sort(byId)));
    const figure = async (direction: 'asc' | 'desc') =>
      (await list({ ...RANGE, sort, direction })).rows.map((row) => row.costs!.result);
    expect((await figure('desc')).slice(4)).toEqual([null, null, null]);
    expect(new Set(down.slice(4))).toEqual(new Set(['waiting', 'old', 'cancelled']));
    expect(new Set(up)).toEqual(new Set(down));
  });

  it('sorts by payment, buyer paid, fleet price and margin', async () => {
    expect(await found({ sort: 'paid', direction: 'asc' })).toEqual([
      'plain',
      'changed',
      'free',
      'refunded',
      'waiting',
      'old',
      'cancelled',
    ]);
    const paid = (await list({ ...RANGE, sort: 'buyer-paid' })).rows.map((r) => r.buyerPaid.amount);
    expect(paid).toEqual([1200n, 1200n, 1200n, 0n, 0n, 0n, 0n]);
    for (const sort of ['fleet-price', 'margin']) {
      expect((await found({ sort, direction: 'desc' })).at(-1)).toBe('old');
      expect((await found({ sort, direction: 'asc' })).at(-1)).toBe('old');
    }
  });

  it('walks the whole list once in both paging modes', async () => {
    const whole = await found({});
    const pages = [];
    for (let page = 1; page <= 4; page += 1) {
      const read = await list({ ...RANGE, page, pageSize: 2 });
      expect(read.total).toBe(7);
      pages.push(...names(read));
    }
    expect(pages).toEqual(whole);
    const walked = [];
    let cursor: string | null = null;
    do {
      const read: DeliveryListPage = await list({
        ...RANGE,
        limit: 2,
        ...(cursor === null ? {} : { cursor }),
      });
      expect(read).toMatchObject({ total: null, page: null, pageSize: 2 });
      walked.push(...names(read));
      cursor = read.nextCursor;
    } while (cursor !== null);
    expect(walked).toEqual(whole);
  });

  it('walks past deliveries paid in the same instant without losing one', async () => {
    const day = `${year}-04-01`;
    const twins = [];
    for (let n = 0; n < 3; n += 1) {
      twins.push((await put({ paidAt: at(day, '12:00') })).sellerOrderId);
    }
    const seen = [];
    let cursor: string | null = null;
    do {
      const read: DeliveryListPage = await list({
        from: day,
        to: day,
        limit: 1,
        ...(cursor === null ? {} : { cursor }),
      });
      seen.push(...read.rows.map((row) => row.sellerOrderId));
      cursor = read.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual([...twins].sort().reverse());
  });

  it('counts every tab of the Market whatever the filter, and a tab alone is its count', async () => {
    const { counts } = await list({ ...RANGE, state: 'VIC' });
    expect(counts.costOverCap).toBe(1);
    expect(counts.all).toBe(counts.inProgress + counts.delivered + counts.cancelled);
    for (const [tab, count] of [
      ['all', counts.all],
      ['loss', counts.loss],
      ['in-progress', counts.inProgress],
      ['cost-over-cap', counts.costOverCap],
    ] as const) {
      expect((await list({ tab, pageSize: 1 })).total).toBe(count);
    }
  });

  it('shows no cost without the key, and refuses a filter that would tell one', async () => {
    answers.costs = false;
    const page = await list({ ...RANGE, sort: 'result', direction: 'asc' });
    // A rank by cost would tell it: the newest payment first instead.
    expect(names(page)[0]).toBe('cancelled');
    expect(page.costsAvailable).toBe(false);
    expect(page.counts.loss).toBeNull();
    expect(page.rows.every((row) => row.costs === null)).toBe(true);
    for (const input of [{ tab: 'loss' }, { courier: 'zoom2u' }, { costStatus: 'waiting' }]) {
      expect(await ask(input)).toEqual(err({ code: 'access.denied' }));
    }
  });

  it('answers without the over-cap flag while ordering is away, but not that tab', async () => {
    const { overCap } = answers;
    answers.overCap = () => null;
    try {
      expect((await list(RANGE)).counts.costOverCap).toBeNull();
      expect(await ask({ tab: 'cost-over-cap' })).toEqual(err({ code: 'access.unavailable' }));
    } finally {
      answers.overCap = overCap;
    }
  });

  const file = async (input: Record<string, unknown>) => {
    const made = await new ExportDeliveries(openGate(), deps).execute(admin, input);
    if (!made.ok) return made.error;
    let text = '';
    for await (const chunk of made.value.chunks) text += chunk as string;
    return { filename: made.value.filename, lines: text.replace('\uFEFF', '').split('\r\n') };
  };

  it('exports the filter with the chosen columns, a loss as a number', async () => {
    const decimal = (whole: string, exact: string) => (code === 'AU' ? whole : exact);
    expect(
      await file({ ...RANGE, tab: 'loss', columns: 'reference,customer,paid,result,costStatus' }),
    ).toEqual({
      filename: `delivery-costs-${year}-05-10.csv`,
      lines: [
        'Order ID,Stage,Order reference,Customer name,Customer email,Paid,Result (buyer paid less courier cost),Result (buyer paid less courier cost) currency,Cost status',
        ...(
          [
            ['refunded', 'delivered', '02T08:00', decimal('-10.5', '-1050')],
            ['free', 'delivered', '01T10:00', decimal('-10.6', '-1060')],
            ['changed', 'shipped', '01T09:00', decimal('-26.8', '-2680')],
          ] as const
        ).map(
          ([name, stage, paid, result]) =>
            `${rows[name].orderId},${stage},MP-${idOf(name).slice(-4)},'=Dana,dana@example.com,` +
            `${year}-05-${paid}:00${code === 'AU' ? '+10:00' : '+09:00'},${result},${currency},estimate`,
        ),
        '',
      ],
    });
  });

  it('audits a file by its size and kind, never a value, and sends none without the row', async () => {
    const last = async (input: Record<string, unknown>) => {
      expect(await file(input)).toHaveProperty('lines');
      return audited.at(-1);
    };
    expect(await last({ ...RANGE, search: 'medina' })).toMatchObject({
      action: 'reporting.deliveries.exported',
      targetId: 'deliveries',
      after: { format: 'csv', rowCount: 1, selection: 'filter', customers: true, costs: true },
    });
    expect(JSON.stringify(audited)).not.toMatch(/medina|Dana/);
    answers.costs = false;
    expect(await last({ ids: idOf('free'), columns: 'paid' })).toMatchObject({
      after: { selection: 'chosen-rows', customers: false, costs: false },
    });
    answers.costs = true;
    const rowsBefore = audited.length;
    answers.auditDown = true;
    expect(await file(RANGE)).toEqual({ code: 'access.unavailable' });
    answers.auditDown = false;
    // A refused file is no download.
    expect(await file({ ...RANGE, columns: 'nope' })).toHaveProperty('code');
    expect(audited).toHaveLength(rowsBefore);
  });

  it('exports the chosen rows only, and leaves an unknown cost empty', async () => {
    const answer = await file({
      ids: [idOf('waiting'), idOf('next')].join(),
      ...RANGE,
      columns: 'courierCost,result,fees',
    });
    const fees = code === 'AU' ? '0.00' : '0';
    expect(answer).toMatchObject({
      lines: [expect.any(String), `${rows.waiting.orderId},ready,,,,,${fees},${currency}`, ''],
    });
  });

  it('refuses a file that would miss rows or names', async () => {
    answers.capped = true;
    expect(await file({ search: 'dana' })).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'search', code: 'too-broad' }],
    });
    answers.capped = false;
    answers.rowsComplete = false;
    expect(await file(RANGE)).toEqual({ code: 'access.unavailable' });
    expect((await list(RANGE)).rows).toHaveLength(7);
  });

  it('never lists a delivery of another Market, whoever asks for its id', async () => {
    const theirs = await put({}, other);
    expect((await list({ q: theirs.sellerOrderId })).rows).toEqual([]);
    expect(await file({ ids: theirs.sellerOrderId })).toMatchObject({
      lines: [expect.any(String), ''],
    });
  });
});
