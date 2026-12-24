import type { DeliveryReport } from './report-types.ts';

// A made-up report whose parts add up, for the tests and the screenshots.

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const PAID = [
  12800, 12250, 12000, 7800, 7500, 8200, 10900, 13600, 12800, 12500, 9150, 7750, 10250, 13450,
  13250, 14650, 13700, 12600, 10300, 10150, 15300, 13600, 16450, 14500, 10500, 9850, 10350, 15150,
  16250, 16800,
];
const COST = [
  16400, 16500, 15650, 11000, 10600, 11350, 13900, 18100, 17300, 16300, 12000, 10500, 12700, 17150,
  18100, 19000, 17850, 15600, 12950, 13800, 18600, 19200, 21900, 18300, 14700, 12950, 14650, 19400,
  20600, 22150,
];
const sum = (values: readonly number[]) => values.reduce((all, value) => all + value, 0);
const PAID_TOTAL = sum(PAID);
const COST_TOTAL = sum(COST);
const day = (index: number) => new Date(Date.UTC(2026, 10, 24 + index)).toISOString().slice(0, 10);

/** One row holding the share `[from, to)` of the totals, so the rows of a breakdown add up. */
const row = (deliveries: number, from: number, to: number) => {
  const part = (total: number) => Math.round(total * to) - Math.round(total * from);
  const paid = part(PAID_TOTAL);
  const cost = part(COST_TOTAL);
  return {
    deliveries,
    buyersPaid: String(paid),
    freeDelivery: String(part(144150)),
    courierCost: String(cost),
    averageCost: String(Math.round(cost / deliveries)),
    result: String(paid - cost),
  };
};
const loss = (
  n: number,
  storeName: string | null,
  reasons: readonly string[],
  buyerPaid: number,
  courierCost: number,
) => ({
  orderId: id(200 + n),
  sellerOrderId: id(100 + n),
  reference: `MP-7K3D-9Q${n}A-1`,
  sellerId: id(300 + n),
  storeName,
  paidDay: day(n),
  reasons,
  buyerPaid: String(buyerPaid),
  courierCost: String(courierCost),
  result: String(buyerPaid - courierCost),
});

const RESULT = PAID_TOTAL - COST_TOTAL;
const change = (value: number) => ({ value, direction: 'up' as const, state: 'ok' as const });

export const REPORT: DeliveryReport = {
  generatedAt: '2026-12-23T02:00:00.000Z',
  period: {
    id: '30d',
    current: { from: '2026-11-24', to: '2026-12-23' },
    previous: { from: '2026-10-25', to: '2026-11-23' },
    days: 30,
  },
  currency: 'AUD',
  totals: {
    ...row(412, 0, 1),
    price: String(PAID_TOTAL + 144150 + 9700),
    refunded: '9700',
    courierPrice: String(COST_TOTAL - 5800),
    fees: '5800',
    creditedByMistake: '0',
    freeDeliveries: 137,
    resultWithoutFreeDelivery: String(RESULT + 144150),
    otherInvoiceCharges: '0',
    confirmedDeliveries: 0,
    estimatedDeliveries: 412,
  },
  previous: {
    deliveries: 380,
    buyersPaid: '338300',
    freeDelivery: '117900',
    courierCost: '425700',
    averageCost: '1120',
    result: '-87400',
  },
  changes: {
    deliveries: change(842),
    buyersPaid: change(770),
    courierCost: change(1260),
    freeDelivery: change(2230),
  },
  notInResult: { waiting: 14, unknown: 3, notRecorded: 0, notCounted: 5 },
  billedNotCounted: { charges: 0, amount: '0' },
  history: { finished: true, completeFrom: '2025-11-23' },
  daily: PAID.map((paid, i) => ({
    day: day(i),
    deliveries: 12 + (i % 5),
    buyersPaid: String(paid),
    courierCost: String(COST[i]),
    result: String(paid - (COST[i] ?? 0)),
  })),
  bridge: [
    { row: 'margin', amount: String(RESULT + 144150 + 9700 + 17000 + 5800) },
    { row: 'free-delivery', amount: '-144150' },
    { row: 'refunded', amount: '-9700' },
    { row: 'courier-changed', amount: '-17000' },
    { row: 'courier-fees', amount: '-5800' },
  ],
  breakdowns: {
    courier: [
      { key: 'mondapac_drive', ...row(210, 0, 0.45) },
      { key: 'uber_direct', ...row(148, 0.45, 0.84) },
      { key: 'zoom2u', ...row(42, 0.84, 0.96) },
      { key: null, ...row(12, 0.96, 1) },
    ],
    state: [
      { key: 'QLD', ...row(300, 0, 0.7) },
      { key: 'NSW', ...row(112, 0.7, 1) },
    ],
    method: [
      { key: 'instant', ...row(250, 0, 0.6) },
      { key: 'same_day', ...row(162, 0.6, 1) },
    ],
    stores: [
      { sellerId: id(301), storeName: 'Saffron House', ...row(200, 0, 0.5) },
      { sellerId: id(302), storeName: null, ...row(112, 0.5, 0.75) },
    ],
    otherStores: { stores: 7, ...row(100, 0.75, 1) },
  },
  freeDelivery: [
    { reason: 'threshold', deliveries: 107, amount: '112650' },
    { reason: 'offer', deliveries: 30, amount: '31500' },
  ],
  biggestLosses: [
    loss(1, 'Saffron House', ['free-delivery', 'courier-changed'], 0, 2680),
    loss(2, 'Al-Noor Butchery', ['free-delivery'], 0, 1940),
    loss(3, 'Medina Fresh', ['refunded'], 0, 1785),
    loss(4, 'Tehran Grocer', ['courier-fees'], 1450, 3120),
    loss(5, null, ['price-below-quote'], 900, 1610),
  ],
};
const NONE = {
  deliveries: 0,
  buyersPaid: '0',
  freeDelivery: '0',
  courierCost: '0',
  averageCost: null,
  result: '0',
};

/** The same period with nothing in it. */
export const EMPTY_REPORT: DeliveryReport = {
  ...REPORT,
  totals: { ...REPORT.totals, ...NONE, freeDeliveries: 0, resultWithoutFreeDelivery: '0' },
  notInResult: { waiting: 0, unknown: 0, notRecorded: 0, notCounted: 0 },
  bridge: [],
  breakdowns: { courier: [], state: [], method: [], stores: [], otherStores: null },
  freeDelivery: [],
  biggestLosses: [],
};
/** No delivery in the period before. */
export const FIRST_REPORT: DeliveryReport = { ...REPORT, previous: NONE };
/** Two courier invoices confirmed: most costs are billed, some charges are in dispute. */
export const INVOICED_REPORT: DeliveryReport = {
  ...REPORT,
  totals: { ...REPORT.totals, confirmedDeliveries: 268, estimatedDeliveries: 144 },
  billedNotCounted: { charges: 3, amount: '3840' },
  bridge: REPORT.bridge.flatMap((item) =>
    item.row === 'courier-changed'
      ? [
          { row: item.row, amount: '-15760' },
          { row: 'invoice-difference', amount: '-1240' },
        ]
      : [item],
  ),
  biggestLosses: REPORT.biggestLosses.map((row, i) =>
    i === 0 ? { ...row, reasons: ['free-delivery', 'invoice-difference'] } : row,
  ),
};
