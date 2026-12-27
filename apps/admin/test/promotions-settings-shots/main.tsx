import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import type { Limit } from '../../src/limits/types.ts';
import { PromotionRules } from '../../src/promotions-settings/promotion-rules.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

// Scenarios: `whole` (whole cart, waiting for the tax answer, 500 areas, one saved code that is no
// area), `seller` (per seller, live, two stores with an amount of their own) and `read` (an admin who
// may only look). All show the limits, one with a change that starts later, one that needs approval.
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'whole';
const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190b000-0000-7000-8000-00000000000b';
const live = scenario === 'seller';
const NAMED = ['Greater Brisbane', 'Logan', 'Ipswich', 'Gold Coast', 'Toowoomba'];
const AREAS = Array.from({ length: 500 }, (_, n) => ({
  code: `area-${n}`,
  names: { en: NAMED[n] ?? `Area ${n + 1}` },
  region: 'QLD',
  deliveryEnabled: n % 3 !== 0,
}));
const ZONES = [
  { zoneCode: 'area-1', thresholdMinor: '7900' },
  { zoneCode: 'area-3', thresholdMinor: '14900' },
  { zoneCode: 'lgoan', thresholdMinor: '6000' },
];
const limit = (
  setting: string,
  unit: Limit['unit'],
  [amount, min, max]: readonly [string, string, string],
  over: Partial<Limit> = {},
): Limit => ({
  setting,
  unit,
  amount,
  min,
  max,
  waits: 'raise',
  secondAdmin: false,
  since: null,
  followsId: null,
  pending: null,
  ...over,
});
const asked = {
  reason: 'Agreed with the finance team for the new year.',
  requestedAt: '2026-12-26T02:00:00Z',
  requestedBy: 'Sara Karimi',
  approvedBy: null,
  cancellable: true,
  blockedBy: null,
};
const LIMITS: readonly Limit[] = [
  limit('line-discount-cap', 'bps', ['8000', '1000', '9000'], {
    pending: { ...asked, id: 'c1', amount: '8500', startsAt: '2026-12-29T02:00:00Z' },
  }),
  limit('seller-max-discount', 'bps', ['7000', '500', '9000']),
  limit('approval-above-discount', 'bps', ['5000', '500', '9000'], {
    since: '2026-12-20T00:00:00Z',
  }),
  limit('new-seller-days', 'days', ['30', '7', '365'], { waits: 'lower' }),
  limit('referral-max-reward', 'money', ['2000', '100', '10000']),
  limit('referral-max-friends', 'count', ['10', '1', '100']),
  limit('referral-days', 'days', ['30', '1', '90']),
  limit('payment-fee-rate', 'bps', ['165', '0', '1000'], { waits: 'lower' }),
  limit('payment-fee-fixed', 'money', ['30', '0', '500'], { waits: 'lower' }),
  limit('cashback-max-rate', 'bps', ['1000', '100', '3000']),
  limit('cashback-max-amount', 'money', ['5000', '100', '20000']),
  limit('cashback-seller-min-rate', 'bps', ['100', '0', '1000'], { waits: 'none' }),
  limit('apology-per-order', 'money', ['2000', '0', '10000'], { secondAdmin: true }),
  limit('staff-month', 'money', ['20000', '0', '100000'], {
    secondAdmin: true,
    pending: { ...asked, id: 'c2', amount: '30000', startsAt: null },
  }),
  limit('gift-per-customer-month', 'money', ['2000', '0', '10000'], { secondAdmin: true }),
];
const ANSWERS: Readonly<Record<string, unknown>> = {
  'promotions/admin/limits': { currency: 'AUD', limits: LIMITS },
  'promotions/admin/first-order': {
    source: 'stored',
    currency: 'AUD',
    waitingFor: live ? null : 'tax-ruling',
    settings: {
      enabled: true,
      kind: 'FIXED',
      percentBps: null,
      amountMinor: '800',
      capMinor: null,
      minSpendMinor: '3000',
      monthlyBudgetMinor: '100000',
    },
  },
  'promotions/admin/free-delivery': {
    currency: 'AUD',
    version: 3,
    enabled: live,
    waitingFor: live ? null : 'tax-ruling',
    mode: scenario === 'seller' ? 'PER_SELLER' : 'WHOLE_CART',
    defaultMinor: '9900',
    sellerDefaultMinor: '4000',
    zones: ZONES,
    sellers: [
      { sellerId: A, thresholdMinor: '3000' },
      { sellerId: B, thresholdMinor: '5000' },
    ],
    areas: AREAS,
  },
  'sellers/admin/list': {
    items: [
      { sellerId: A, storeName: 'Paddington Bakehouse' },
      { sellerId: B, storeName: 'Mt Gravatt Fresh Produce' },
    ],
    next: null,
  },
};
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  return Promise.resolve(
    new Response(JSON.stringify(ANSWERS[path] ?? {}), {
      headers: { 'content-type': 'application/json' },
    }),
  );
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <StepUpProvider>
      <div className="mx-auto max-w-6xl p-4">
        <PromotionRules
          initial={{ status: 'active', updatedAt: '2026-12-01T02:00:00.000Z' }}
          canManageSwitch={scenario !== 'read'}
          canManagePromotions
          csrfToken="tok"
        />
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
