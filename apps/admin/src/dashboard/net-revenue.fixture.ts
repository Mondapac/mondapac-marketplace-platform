import type {
  CommissionKpis,
  KpiDelta,
  KpiSection,
  NetRevenueCoverage,
  NetRevenueKpis,
  NetRevenueRange,
} from './kpi-types.ts';

// Net revenue answers for tests and screenshots: the example of the approved design, to the cent.

const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
export const NA: KpiDelta = { value: 0, direction: 'flat', state: 'na' };
const UP: KpiDelta = { value: 640, direction: 'up', state: 'ok' };

export const COVERAGE: NetRevenueCoverage = {
  orders: 1512,
  counted: 1496,
  leftOut: { waiting: 11, disputed: 2, unknown: 3, notRecorded: 0 },
};

export type CompleteRange = Extract<NetRevenueRange, { readonly status: 'complete' }>;
export const COMPLETE: CompleteRange = {
  status: 'complete',
  total: aud('1124000'),
  parts: {
    commission: aud('1780000'),
    deliveryResult: aud('-64000'),
    platformDiscounts: aud('215000'),
    cashbackAndCredits: aud('31000'),
    platformRefunds: aud('42000'),
    fees: aud('286000'),
    lostDisputes: aud('18000'),
  },
  creditsWithoutOrder: aud('6000'),
  takeRateBp: 950,
  coverage: COVERAGE,
};

export const NET: NetRevenueKpis = {
  current: COMPLETE,
  previous: { ...COMPLETE, total: aud('1056400') },
  deltas: { total: UP, takeRateBp: { value: 20, direction: 'up', state: 'ok' } },
  estimatedDeliveries: 212,
  accountFees: { amount: aud('4200'), readUntil: null },
};

type Withheld = Extract<NetRevenueRange, { readonly status: 'withheld' }>;
export const withheldNet = (
  reason: Withheld['reason'],
  over: Partial<Omit<Withheld, 'status' | 'reason'>> = {},
): NetRevenueKpis => ({
  current: { status: 'withheld', reason, missing: [], coverage: COVERAGE, ...over },
  previous: { status: 'withheld', reason, missing: [], coverage: COVERAGE },
  deltas: { total: NA, takeRateBp: NA },
  estimatedDeliveries: null,
  accountFees: null,
});

export const COMMISSION: CommissionKpis = {
  current: { status: 'complete', amount: aud('1780000'), orders: 1512, known: 1509 },
  previous: { status: 'complete', amount: aud('1672900'), orders: 1430, known: 1430 },
  change: UP,
};

export const okSection = <K>(kpis: K): KpiSection<K> => ({ status: 'ok', kpis });
