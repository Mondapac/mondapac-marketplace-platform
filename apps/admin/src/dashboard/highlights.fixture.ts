import type { AnalyticsHighlights } from './kpi-types.ts';

const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const up = (value: number) => ({ value, direction: 'up' as const, state: 'ok' as const });

/** A full answer of the highlights, for the specs and the pictures. */
export const HIGHLIGHTS = {
  sales: {
    status: 'ok',
    kpis: {
      status: 'available',
      categoryId: '01990000-0000-7000-8000-000000000061',
      name: 'Meat & poultry',
      salesWithTax: aud('6120000'),
      shareBp: 3040,
      previousShareBp: 2980,
      change: up(60),
    },
  },
  orders: {
    status: 'ok',
    kpis: { shipped: 2200, onTimeRateBp: 9420, previousOnTimeRateBp: 9340, change: up(80) },
  },
  deliveryCosts: {
    status: 'ok',
    kpis: {
      result: aud('-114850'),
      deliveries: 412,
      previousResult: aud('-87400'),
      previousDeliveries: 385,
      history: { finished: true, completeFrom: null },
    },
  },
  sellers: {
    status: 'ok',
    kpis: { sellersWithOrders: 212, previousSellersWithOrders: 200, change: up(600) },
  },
  catalogue: { status: 'ok', kpis: { active: 8412, outOfStock: 260, outOfStockRateBp: 309 } },
  customers: {
    status: 'ok',
    kpis: { status: 'available', paidRateBp: 805, previousPaidRateBp: 770, change: up(35) },
  },
  marketing: {
    status: 'ok',
    kpis: {
      status: 'available',
      orders: 412,
      amount: aud('1840000'),
      previousAmount: aud('1640000'),
      change: up(1220),
    },
  },
  finance: {
    status: 'ok',
    kpis: {
      disputes: 7,
      paidSellerOrders: 2412,
      disputeRateBp: 29,
      previousDisputeRateBp: 31,
      change: { value: -2, direction: 'down', state: 'ok' },
    },
  },
  tax: {
    status: 'ok',
    kpis: {
      status: 'registered',
      history: 'complete',
      toPay: aud('412040'),
      collected: aud('796000'),
      paid: aud('383960'),
      incomplete: false,
      waiting: 0,
      waitingSides: [],
      income: null,
      limit: null,
      limitState: null,
    },
  },
} as const satisfies AnalyticsHighlights;

/** A new Market: too little for a rate, a share or a split. */
export const THIN_HIGHLIGHTS = {
  ...HIGHLIGHTS,
  sales: { status: 'ok', kpis: { status: 'not-enough-data', orders: 2, minimum: 5 } },
  orders: {
    status: 'ok',
    kpis: {
      shipped: 0,
      onTimeRateBp: null,
      previousOnTimeRateBp: null,
      change: { value: 0, direction: 'flat', state: 'na' },
    },
  },
  deliveryCosts: {
    status: 'ok',
    kpis: {
      result: aud('0'),
      deliveries: 0,
      previousResult: aud('0'),
      previousDeliveries: 0,
      history: { finished: true, completeFrom: null },
    },
  },
  catalogue: { status: 'ok', kpis: { active: 0, outOfStock: 0, outOfStockRateBp: null } },
  customers: { status: 'ok', kpis: { status: 'not-enough-data', minimum: 20 } },
  marketing: { status: 'ok', kpis: { status: 'not-enough-data', orders: 2, minimum: 5 } },
  finance: {
    status: 'ok',
    kpis: {
      disputes: 0,
      paidSellerOrders: 0,
      disputeRateBp: null,
      previousDisputeRateBp: null,
      change: { value: 0, direction: 'flat', state: 'na' },
    },
  },
  tax: {
    status: 'ok',
    kpis: {
      status: 'unknown',
      history: null,
      toPay: null,
      collected: null,
      paid: null,
      incomplete: false,
      waiting: 0,
      waitingSides: [],
      income: null,
      limit: null,
      limitState: null,
    },
  },
} as const satisfies AnalyticsHighlights;
