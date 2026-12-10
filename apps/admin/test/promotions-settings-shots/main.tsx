import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PromotionsSettingsPanel } from '../../src/promotions-settings/promotions-settings-panel.tsx';

// Scenarios: `whole` (whole cart, the Market default) and `seller` (per seller, two stores with a
// number of their own).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'whole';
const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190b000-0000-7000-8000-00000000000b';
const ANSWERS: Readonly<Record<string, unknown>> = {
  'promotions/admin/first-order': {
    source: 'stored',
    currency: 'AUD',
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
  'promotions/admin/free-shipping': {
    currency: 'AUD',
    defaultThresholdMinor: '6000',
    zones: [{ zoneCode: 'logan', thresholdMinor: '7000' }],
  },
  'promotions/admin/free-shipping-mode': {
    currency: 'AUD',
    mode: scenario === 'seller' ? 'PER_SELLER' : 'WHOLE_CART',
    sellerDefaultMinor: '4000',
    source: scenario === 'seller' ? 'stored' : 'config',
    sellers:
      scenario === 'seller'
        ? [
            { sellerId: A, thresholdMinor: '3000' },
            { sellerId: B, thresholdMinor: '5000' },
          ]
        : [],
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
