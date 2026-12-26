import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PromotionsSettingsPanel } from '../../src/promotions-settings/promotions-settings-panel.tsx';

// Scenarios: `whole` (whole cart, waiting for the tax answer, 500 areas, one saved code that is no
// area) and `seller` (per seller, live, two stores with an amount of their own).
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
const ANSWERS: Readonly<Record<string, unknown>> = {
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
    <div className="mx-auto max-w-6xl p-4">
      <PromotionsSettingsPanel
        initial={{ status: 'active', updatedAt: '2026-12-01T02:00:00.000Z' }}
        canManageSwitch
        canManagePromotions
        canFindSellers
        csrfToken="tok"
      />
    </div>
  </NextIntlClientProvider>,
);
