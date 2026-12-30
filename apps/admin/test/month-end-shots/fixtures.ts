import messages from '../../messages/en.json';
import type { MonthEndDetail, MonthEndList, MonthEndVersion } from '../../src/month-end/types.ts';

const version = (n: number, over: Partial<MonthEndVersion> = {}): MonthEndVersion => ({
  version: n,
  madeAt: `2026-12-0${3 + n}T02:00:00.000Z`,
  byAdmin: n > 1,
  incomplete: false,
  bytes: 48_000,
  purgedAt: null,
  ...over,
});
const money = (line: string, value: string | null) => ({
  line,
  unit: 'money',
  currency: 'AUD',
  value,
});
const request = (state: string, failure: string | null = null) => ({
  state,
  requestedAt: '2026-12-08T02:00:00.000Z',
  finishedAt: state === 'waiting' ? null : '2026-12-08T02:01:00.000Z',
  failure,
});
const figures = (goods: string, balance: string) => [
  money('sales.goods', goods),
  money('seller-balances.closing', balance),
];

export const LIST: MonthEndList = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  year: 2026,
  years: [2026, 2025],
  months: [
    {
      month: '2026-11',
      latest: version(2, { incomplete: true }),
      lastRequest: null,
      highlights: figures('4821350', '912040'),
    },
    {
      month: '2026-10',
      latest: version(1),
      lastRequest: null,
      highlights: figures('3910225', '-12050'),
    },
    { month: '2026-09', latest: null, lastRequest: request('waiting'), highlights: [] },
    { month: '2026-08', latest: null, lastRequest: request('failed', 'not-tied'), highlights: [] },
    { month: '2026-07', latest: null, lastRequest: null, highlights: [] },
  ],
};

/** Every line the panel has words for, with an amount or a count. */
const lines = Object.entries(messages['month-end'].line).flatMap(([part, names]) =>
  Object.keys(names).map((name, at) =>
    /without-tax|not-known|store-orders|invoices$|^refunds$/.test(name)
      ? { line: `${part}.${name}`, unit: 'count', currency: '', value: String(at * 3) }
      : money(`${part}.${name}`, name === 'tax' ? null : String((at + 1) * 123_456)),
  ),
);

export const DETAIL: MonthEndDetail = {
  month: '2026-11',
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  lastRequest: null,
  versions: [version(2, { incomplete: true }), version(1)],
  lines,
  changes: {
    lines: [
      {
        ...money('refunds.amount', null),
        wasThere: true,
        isThere: true,
        before: '20000',
        after: '24550',
        difference: '4550',
      },
      {
        ...money('payment-fees.payment-processing', null),
        wasThere: true,
        isThere: true,
        before: null,
        after: '51020',
        difference: null,
      },
    ],
    parts: ['refunds', 'payment-fees', 'payouts'],
  },
};
