import { parseMarketDay } from './facts';
import type { OwnTaxCostGroup, OwnTaxSupplyGroup } from './own-tax';
import { ownTaxExportRows, OWN_TAX_HEADER } from './own-tax-export';
import {
  hasFiguresWhileNotRegistered,
  OWN_TAX_TOPICS,
  ownCostDays,
  ownIncomeOf,
  ownTaxFigures,
  statusSpans,
  type OwnCostClaims,
  type OwnCostClaimsFrom,
  type OwnTaxInput,
} from './own-tax-report';

const day = parseMarketDay;
const CURRENCY = 'XTS';
const supply = (over: Partial<OwnTaxSupplyGroup>): OwnTaxSupplyGroup => ({
  ...{ supply: 'commission', status: 'registered', taxRecorded: true },
  ...{ items: 1, net: 1_000n, tax: 100n },
  ...over,
});
const cost = (over: Partial<OwnTaxCostGroup>): OwnTaxCostGroup => ({
  ...{ cost: 'courier-invoice', currency: CURRENCY, documents: 1, amount: 550n, tax: 50n },
  withoutTax: { documents: 0, amount: 0n },
  ...over,
});
const CLAIMED = { courierInvoices: 'claimed', cardFees: 'claimed' } as const;
type FiguresInput = Omit<Partial<OwnTaxInput>, 'costs'> & {
  readonly costs?: readonly OwnTaxCostGroup[];
  readonly claims?: OwnCostClaims;
};
const figures = ({ costs = [], claims = CLAIMED, ...over }: FiguresInput) =>
  ownTaxFigures({
    ...{ currency: CURRENCY, supplies: [], suppliesWhileRegistered: [] },
    ...{ ordersWithUnknownFees: 0, openTopics: new Set(OWN_TAX_TOPICS) },
    ...over,
    costs: [{ ...claims, groups: costs }],
  });
const row = (over: FiguresInput, id: string) => figures(over).rows.find((one) => one.id === id);

describe('the statuses of a period', () => {
  const range = { from: day('2026-10-01'), to: day('2026-12-31') };
  const recorded = (...changes: [string, boolean][]) =>
    statusSpans(
      changes.map(([from, registered]) => ({ from: day(from), registered })),
      range,
    ).map((span) => `${span.registered} ${span.from} ${span.to}`);

  it('cuts the days by the status that held', () => {
    expect(recorded(['2026-01-01', true])).toEqual(['true 2026-10-01 2026-12-31']);
    expect(recorded(['2026-01-01', false], ['2026-11-01', true])).toEqual([
      'false 2026-10-01 2026-10-31',
      'true 2026-11-01 2026-12-31',
    ]);
    expect(recorded(['2026-01-01', true], ['2026-10-01', false])).toEqual([
      'false 2026-10-01 2026-12-31',
    ]);
  });

  it('takes nothing for granted before the first record, or from a later one', () => {
    expect(recorded(['2026-12-31', true])).toEqual(['true 2026-12-31 2026-12-31']);
    expect(recorded(['2027-01-01', true])).toEqual([]);
    expect(recorded()).toEqual([]);
  });
});

describe('the figures of Mondapac`s own tax', () => {
  it('takes refunds and costs off, and can end below zero', () => {
    const { rows, totals, incomplete } = figures({
      supplies: [
        supply({}),
        supply({ supply: 'commission-refund', net: 200n, tax: 20n }),
        supply({ supply: 'delivery', net: 300n, tax: 30n }),
      ],
      costs: [cost({ amount: 2_200n, tax: 200n }), cost({ cost: 'dispute', amount: 11n, tax: 1n })],
    });
    expect(rows.map(({ id, net, tax }) => [id, net, tax])).toEqual([
      ['commission', 800n, 80n],
      ['delivery', 300n, 30n],
      ['courier-invoices', -2_000n, -200n],
      ['fees', -10n, -1n],
    ]);
    expect(totals).toEqual({ collected: 110n, paid: 201n, toPay: -91n });
    expect(incomplete).toBe(false);
  });

  it('leaves what has no tax on record out of both amounts, and says so', () => {
    const unrecorded = { taxRecorded: false, tax: 0n };
    expect(
      row(
        { supplies: [supply({}), supply({ ...unrecorded, items: 2, net: 9_000n })] },
        'commission',
      ),
    ).toMatchObject({ net: 1_000n, tax: 100n, missing: 2 });
    // A delivery whose tax nobody knows is not a delivery whose tax is 0.
    const delivery = { supply: 'delivery', net: 700n } as const;
    expect(row({ supplies: [supply({ ...delivery, ...unrecorded })] }, 'delivery')).toMatchObject({
      ...{ net: null, tax: null, missing: 1 },
    });
    expect(row({ supplies: [supply({ ...delivery, tax: 0n })] }, 'delivery')).toMatchObject({
      ...{ net: 700n, tax: 0n, missing: 0 },
    });
    const part = { documents: 3, amount: 5_500n, tax: 0n };
    expect(
      row(
        { costs: [cost({ ...part, withoutTax: { documents: 3, amount: 5_500n } })] },
        'courier-invoices',
      ),
    ).toMatchObject({ net: null, tax: null, missing: 3 });
  });

  it('counts by the status frozen on the order, and without one by the day', () => {
    const unknown = supply({ status: 'unknown', net: 10n, tax: 1n });
    const refund = supply({ supply: 'commission-refund', net: 40n, tax: 4n });
    const input = {
      supplies: [
        supply({}),
        // Of an order from before the registration: it takes no tax off.
        { ...refund, status: 'not-registered' as const },
        { ...refund, status: 'unknown' as const },
        unknown,
      ],
      suppliesWhileRegistered: [supply({}), unknown],
    };
    // Its refund cannot be told, so it is missing.
    expect(row(input, 'commission')).toMatchObject({ net: 1_010n, tax: 101n, missing: 1 });
    expect(row({ ...input, suppliesWhileRegistered: [] }, 'commission')).toMatchObject({
      ...{ net: 1_000n, tax: 100n },
    });
  });

  it.each([
    ['own-registration', ['commission', 'delivery', 'courier-invoices', 'fees']],
    ['accounting-method', ['commission', 'delivery', 'courier-invoices', 'fees']],
    ['commission', ['commission']],
    ['delivery', ['delivery']],
    ['costs', ['courier-invoices', 'fees']],
  ] as const)('holds back what waits for the answer "%s"', (topic, waiting) => {
    const answer = figures({
      supplies: [supply({}), supply({ supply: 'delivery' })],
      costs: [cost({}), cost({ cost: 'card' as never })],
      openTopics: new Set(OWN_TAX_TOPICS.filter((one) => one !== topic)),
    });
    expect(answer.rows.filter((one) => one.waitsForAdviser).map(({ id }) => id)).toEqual(waiting);
    expect(answer.rows.filter(({ tax }) => tax === null).map(({ id }) => id)).toEqual(waiting);
    expect(answer.rows.filter(({ net }) => net === null).map(({ id }) => id)).toEqual(waiting);
    expect(answer.waiting).toBe(waiting.length);
    const sides = [
      ...(waiting.some((id) => id === 'commission' || id === 'delivery') ? ['collected'] : []),
      ...(waiting.some((id) => id === 'courier-invoices' || id === 'fees') ? ['paid'] : []),
    ];
    expect(answer.waitingSides).toEqual(sides);
    expect(answer.incomplete).toBe(true);
    expect(answer.totals === null).toBe(waiting.length === 4);
  });

  it.each([
    ['costs', { collected: 200n, paid: null, toPay: null }],
    ['commission', { collected: 100n, paid: 50n, toPay: 50n }],
    ['delivery', { collected: 100n, paid: 50n, toPay: 50n }],
  ] as const)('never takes what waits for "%s" for 0 in a total', (topic, totals) => {
    const openTopics = new Set(OWN_TAX_TOPICS.filter((one) => one !== topic));
    const supplies = [supply({}), supply({ supply: 'delivery' })];
    expect(figures({ supplies, costs: [cost({})], openTopics }).totals).toEqual(totals);
    // A refund that a row still unknown could turn into tax to pay.
    expect(
      figures({ supplies, costs: [cost({ amount: 4_400n, tax: 400n })], openTopics }).totals,
    ).toMatchObject({ toPay: null });
  });

  it('knows no side without a tax on record of it', () => {
    const supplies = [supply({ taxRecorded: false, tax: 0n })];
    const delivery = [supply({ supply: 'delivery', taxRecorded: false, tax: 0n })];
    expect(figures({ supplies: [...supplies, ...delivery] }).totals).toEqual({
      ...{ collected: null, paid: 0n, toPay: null },
    });
  });

  it('takes a row without documents for no 0 beside a row whose tax is unknown', () => {
    const withoutTax = { documents: 3, amount: 90n };
    const fees = [cost({ cost: 'dispute', documents: 3, amount: 90n, tax: 0n, withoutTax })];
    const supplies = [supply({ taxRecorded: false, tax: 0n })];
    expect(figures({ supplies: [supply({})], costs: fees }).totals).toEqual({
      ...{ collected: 100n, paid: null, toPay: null },
    });
    expect(figures({ supplies, costs: [cost({})] }).totals).toEqual({
      ...{ collected: null, paid: 50n, toPay: null },
    });
    expect(figures({ supplies, costs: fees }).totals).toBeNull();
    // Of a Market without the rule, with no invoice in the period.
    const claims = { courierInvoices: null, cardFees: null };
    expect(figures({ supplies: [supply({})], costs: fees, claims }).totals?.paid).toBeNull();
    // A fee whose tax is not claimed says nothing of invoices whose tax nobody recorded.
    const invoices = cost({ documents: 3, amount: 90n, tax: 0n, withoutTax });
    const notClaimed = { courierInvoices: 'claimed', cardFees: 'not-claimed' } as const;
    const fee = cost({ cost: 'dispute' });
    expect(
      figures({ supplies: [supply({})], costs: [invoices, fee], claims: notClaimed }).totals,
    ).toEqual({ collected: 100n, paid: null, toPay: null });
    expect(figures({ costs: [fee], claims: notClaimed }).totals?.paid).toBe(0n);
    // Nothing at all is a known 0.
    expect(figures({}).totals).toEqual({ collected: 0n, paid: 0n, toPay: 0n });
  });

  it('shows a delivery tax charged while not registered beside the totals, never in them', () => {
    const before = { supply: 'delivery', status: 'not-registered', tax: 30n } as const;
    const supplies = [
      supply({}),
      supply(before),
      supply({ ...before, supply: 'delivery-refund', tax: 10n }),
    ];
    expect(figures({ supplies })).toMatchObject({
      ...{ deliveryTaxWhileNotRegistered: 20n, incomplete: true, totals: { toPay: 100n } },
    });
    expect(figures({ supplies: [supply({})] }).deliveryTaxWhileNotRegistered).toBe(0n);
  });

  it('says so too of a sale without a status, but only outside the registered days', () => {
    const unknown = supply({
      supply: 'delivery',
      status: 'unknown',
      items: 2,
      net: 500n,
      tax: 50n,
    });
    const inside = { ...unknown, items: 1, net: 300n, tax: 30n };
    // Partly registered: 30 counts, and the other 20 is in no row.
    expect(figures({ supplies: [unknown], suppliesWhileRegistered: [inside] })).toMatchObject({
      ...{ deliveryTaxWhileNotRegistered: 20n, incomplete: true, totals: { collected: 30n } },
    });
    // Not registered on any day.
    expect(figures({ supplies: [unknown] }).deliveryTaxWhileNotRegistered).toBe(50n);
    expect(hasFiguresWhileNotRegistered([unknown])).toBe(true);
    const refund = supply({ supply: 'commission-refund', status: 'unknown' });
    expect(hasFiguresWhileNotRegistered([refund])).toBe(true);
    expect(figures({ supplies: [refund] }).rows[0]).toMatchObject({ tax: null, missing: 1 });
    expect(hasFiguresWhileNotRegistered([supply({ status: 'not-registered', tax: 0n })])).toBe(
      false,
    );
  });

  it('claims no refund while a sale has no tax on record', () => {
    const costs = [cost({ amount: 4_400n, tax: 400n })];
    const supplies = [supply({}), supply({ taxRecorded: false, tax: 0n })];
    expect(figures({ supplies, costs }).totals).toEqual({
      ...{ collected: 100n, paid: 400n, toPay: null },
    });
    expect(figures({ supplies: [supply({})], costs }).totals?.toPay).toBe(-300n);
  });

  it('warns of unknown fees and of fees in another currency, which are in no amount', () => {
    const answer = figures({ ordersWithUnknownFees: 2, costs: [cost({ currency: 'XXX' })] });
    expect(answer).toMatchObject({
      ...{ incomplete: true, ordersWithUnknownFees: 2, feesInOtherCurrencies: 1 },
      // None of the tax in the costs is known: that is not 0.
      totals: { collected: 0n, paid: null, toPay: null },
    });
    const known = figures({ ordersWithUnknownFees: 2, costs: [cost({})] });
    expect(known).toMatchObject({ incomplete: true, totals: { paid: 50n } });
  });
});

describe('the tax in costs that is claimed back', () => {
  const costs = [cost({}), cost({ cost: 'dispute', amount: 110n, tax: 10n })];

  it('counts one that is not claimed in full, and its tax as 0', () => {
    const claims = { courierInvoices: 'claimed', cardFees: 'not-claimed' } as const;
    const unrecorded = cost({
      ...{ cost: 'dispute', documents: 2, amount: 40n, tax: 0n },
      withoutTax: { documents: 2, amount: 40n },
    });
    const answer = figures({ supplies: [supply({})], costs: [...costs, unrecorded], claims });
    expect(answer).toMatchObject({
      ...{ incomplete: false, totals: { collected: 100n, paid: 50n, toPay: 50n } },
    });
    expect(answer.rows.slice(2)).toMatchObject([
      { net: -500n, tax: -50n, missing: 0, notClaimed: 0 },
      // A tax that nobody recorded is not missing where nobody claims it.
      { net: -150n, tax: 0n, missing: 0, notClaimed: 3 },
    ]);
    const other = figures({ costs: [cost({ cost: 'dispute', currency: 'XXX' })], claims });
    // The tax lacks nothing, but its cost is in no amount: that is said.
    expect(other).toMatchObject({
      ...{ feesInOtherCurrencies: 0, notClaimedInOtherCurrencies: 1, incomplete: false },
    });
    const range = { from: day('2026-10-01'), to: day('2026-12-27') };
    const file = ownTaxExportRows(
      {
        ...{ status: 'registered', history: 'complete', since: range.from, counted: null },
        figures: other,
      },
      range,
      CURRENCY,
    );
    expect(file.at(-1)?.[0]).toBe('Costs in another currency, tax not claimed back');
    expect(file.at(-1)?.at(-1)).toBe(1);
  });

  it('is unknown in a Market without the rule, never claimed', () => {
    const answer = figures({
      ...{ supplies: [supply({})], costs },
      claims: { courierInvoices: null, cardFees: null },
    });
    expect(answer.rows[2]).toMatchObject({ net: null, tax: null, missing: 1 });
    expect(answer.totals).toEqual({ collected: 100n, paid: null, toPay: null });
  });

  it('is unknown in a row whose only known costs are not claimed', () => {
    const invoice = (documents: number, withoutTax: number) =>
      cost({
        ...{ documents, tax: 0n },
        withoutTax: { documents: withoutTax, amount: withoutTax === 0 ? 0n : 550n },
      });
    // The rule changed inside the period.
    const { rows, totals } = ownTaxFigures({
      ...{ currency: CURRENCY, supplies: [supply({})], suppliesWhileRegistered: [] },
      ...{ ordersWithUnknownFees: 0, openTopics: new Set(OWN_TAX_TOPICS) },
      costs: [
        { ...CLAIMED, courierInvoices: 'not-claimed', groups: [invoice(1, 0)] },
        { ...CLAIMED, groups: [invoice(2, 2)] },
      ],
    });
    expect(rows[2]).toMatchObject({ net: null, tax: null, missing: 2, notClaimed: 1 });
    expect(totals).toEqual({ collected: 100n, paid: null, toPay: null });
  });

  it('still waits for the adviser, whatever the rule says', () => {
    const openTopics = new Set(OWN_TAX_TOPICS.filter((topic) => topic !== 'costs'));
    const claims = { courierInvoices: 'not-claimed', cardFees: 'not-claimed' } as const;
    expect(figures({ costs, openTopics, claims }).rows[2]).toMatchObject({
      ...{ net: null, tax: null, waitsForAdviser: true },
    });
  });

  it('asks each day for the choice that held on it', () => {
    const from = (
      start: string | null,
      cardFees: OwnCostClaims['cardFees'],
    ): OwnCostClaimsFrom => ({
      ...{ from: start === null ? null : day(start), courierInvoices: 'claimed', cardFees },
    });
    const spans = [
      { from: day('2026-10-01'), to: day('2026-10-31') },
      { from: day('2026-12-01'), to: day('2026-12-31') },
    ];
    const cut = (...timeline: OwnCostClaimsFrom[]) =>
      ownCostDays(timeline, spans).map(({ cardFees, days }) => [
        cardFees,
        ...days.map((span) => `${span.from} ${span.to}`),
      ]);
    const whole = spans.map((span) => `${span.from} ${span.to}`);
    expect(cut(from(null, 'claimed'))).toEqual([['claimed', ...whole]]);
    expect(
      cut(from(null, 'claimed'), from('2026-10-11', 'not-claimed'), from('2026-12-11', 'claimed')),
    ).toEqual([
      ['claimed', '2026-10-01 2026-10-10', '2026-12-11 2026-12-31'],
      ['not-claimed', '2026-10-11 2026-10-31', '2026-12-01 2026-12-10'],
    ]);
    // Of two changes on one day the last counts, from the whole day.
    expect(
      cut(from(null, 'claimed'), from('2026-10-01', 'claimed'), from('2026-10-01', 'not-claimed')),
    ).toEqual([['not-claimed', ...whole]]);
    expect(cut(from(null, 'claimed'), from('2027-01-01', 'not-claimed'))).toEqual([
      ['claimed', ...whole],
    ]);
  });
});

describe('the income towards the limit to register', () => {
  const limit = {
    ...{ thresholdMinor: 1_000, warnFromPercent: 80 },
    refunds: 'not-subtracted',
  } as const;
  const of = (net: bigint) =>
    ownIncomeOf([supply({ net, status: 'not-registered', tax: 0n })], limit).state;

  it('counts commission and delivery of every status, with refunds beside them', () => {
    expect(
      ownIncomeOf(
        [
          supply({ net: 300n }),
          supply({ supply: 'delivery', net: 100n, status: 'unknown', taxRecorded: false, tax: 0n }),
          supply({ supply: 'delivery-refund', net: 60n }),
        ],
        limit,
      ),
    ).toEqual({
      ...{ income: 400n, refunded: 60n, refundsTakenOff: false },
      ...{ limit: 1_000n, state: 'below' },
    });
  });

  it('takes refunds off where the rule says so', () => {
    const supplies = [
      supply({ net: 1_050n }),
      supply({ supply: 'commission-refund', net: 300n, tax: 30n }),
    ];
    expect(ownIncomeOf(supplies, limit)).toMatchObject({ income: 1_050n, state: 'over' });
    expect(ownIncomeOf(supplies, { ...limit, refunds: 'subtracted' })).toEqual({
      ...{ income: 750n, refunded: 300n, refundsTakenOff: true },
      ...{ limit: 1_000n, state: 'below' },
    });
  });

  it('counts a tax charged while not registered as income: nobody owes it on', () => {
    const delivery = { supply: 'delivery', net: 900n, tax: 90n } as const;
    const income = (status: OwnTaxSupplyGroup['status']) =>
      ownIncomeOf([supply({ ...delivery, status })], limit).income;
    expect(income('not-registered')).toBe(990n);
    expect(income('unknown')).toBe(990n);
    expect(income('registered')).toBe(900n);
  });

  it('warns from its share of the limit, and says when it is reached', () => {
    expect([799n, 800n, 999n, 1_000n].map(of)).toEqual(['below', 'near', 'near', 'over']);
    expect(ownIncomeOf([], null)).toMatchObject({ limit: null, state: null });
  });
});

describe('the file of Mondapac`s own tax', () => {
  const range = { from: day('2026-10-01'), to: day('2026-12-27') };

  it('says of every figure what it lacks', () => {
    const rows = ownTaxExportRows(
      {
        ...{ status: 'registered', history: 'complete', since: range.from, counted: null },
        figures: figures({
          supplies: [supply({}), supply({ taxRecorded: false, tax: 0n })],
          ordersWithUnknownFees: 4,
          openTopics: new Set(['own-registration', 'accounting-method', 'commission']),
        }),
      },
      range,
      CURRENCY,
    );
    expect(rows.every((line) => line.length === OWN_TAX_HEADER.length)).toBe(true);
    const of = (index: number) => [rows[index]?.[0], ...(rows[index]?.slice(4) ?? [])];
    expect(of(0)).toEqual(['Commission, after refunds', 1_000, 100, 'incomplete', 1, 0]);
    expect(of(1)).toEqual(['Delivery charged, after refunds', '', '', 'waiting for adviser', 0, 0]);
    expect(of(4)).toEqual(['Tax collected', '', 100, 'incomplete', '', '']);
    expect(of(5)).toEqual(['Tax claimed back on costs', '', '', 'unknown', '', '']);
    expect(of(6)).toEqual(['Tax to pay (negative: refund due)', '', '', 'unknown', '', '']);
    expect(of(7)).toEqual(['Paid orders with unknown fees', '', '', 'missing', 4, '']);
  });

  it('names the 12 months of an income, not the days of the report', () => {
    const days = { from: day('2025-12-28'), to: day('2026-12-27') };
    const income = {
      ...{ income: 700n, refunded: 5n, refundsTakenOff: false },
      ...{ limit: null, state: null },
    };
    const rows = ownTaxExportRows(
      { status: 'not-registered', history: 'complete', income, days, figures: null },
      range,
      CURRENCY,
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]?.slice(1, 6)).toEqual([days.from, days.to, CURRENCY, 700, '']);
    expect(rows[2]?.[4]).toBe('');
  });
  it('adds what a period without registration still holds', () => {
    const days = { from: day('2025-12-28'), to: day('2026-12-27') };
    const income = {
      ...{ income: 700n, refunded: 5n, refundsTakenOff: false },
      ...{ limit: null, state: null },
    };
    const supplies = [
      supply({ supply: 'commission-refund', net: 200n, tax: 20n }),
      supply({ supply: 'delivery', status: 'not-registered', tax: 30n }),
    ];
    const rows = ownTaxExportRows(
      {
        ...{ status: 'not-registered', history: 'complete', income, days },
        figures: figures({ supplies }),
      },
      range,
      CURRENCY,
    );
    const taxes = new Map(rows.map((line) => [line[0], line[5]]));
    expect(Object.fromEntries(taxes)).toMatchObject({
      'Commission, after refunds': -20,
      'Tax charged on deliveries while not registered or not known (in no total)': 30,
    });
    expect(rows.at(-1)?.slice(1, 3)).toEqual([range.from, range.to]);
  });
});
