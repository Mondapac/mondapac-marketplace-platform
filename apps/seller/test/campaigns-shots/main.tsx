import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CampaignPage } from '../../src/campaigns/campaign-page.tsx';
import { CampaignsList } from '../../src/campaigns/campaigns-list.tsx';
import type { PayoutPreview, SellerCampaign } from '../../src/campaigns/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'list';
const ZONE = 'Australia/Brisbane';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (amount: string) => ({ amount, currency: 'AUD' });

const PRODUCTS = [
  [201, 'Raw honey 500 g', 'HONEY-500'],
  [202, 'Medjool dates 1 kg', 'DATES-1KG'],
  [203, 'Extra virgin olive oil 1 L', 'OIL-1L'],
] as const;
const base: SellerCampaign = {
  id: id(1),
  name: 'Ramadan offers',
  startsAt: '2027-02-07T14:00:00Z',
  endsAt: '2027-03-09T13:59:00Z',
  hours: { weekdays: [2, 5], from: '18:00', until: '21:00', timeZone: 'Australia/Brisbane' },
  started: false,
  testMode: false,
  reward: { kind: 'PERCENT', bps: 1500, amountMinor: null },
  platformShareBps: 3333,
  sellerPaysBps: 1000,
  platformPaysBps: 500,
  capMinor: null,
  maxPerOrderMinor: '3000',
  combinable: true,
  currency: 'AUD',
  updatedAt: '2026-12-20T02:00:00Z',
  optedIn: false,
  optedInAt: null,
  leftAt: null,
  eligible: { scope: 'LISTED', count: 3, productIds: PRODUCTS.map(([n]) => id(n)), groupIds: [] },
};
const joined: SellerCampaign = {
  ...base,
  optedIn: true,
  optedInAt: '2026-12-22T02:00:00Z',
  eligible: { scope: 'ALL', count: null, productIds: [], groupIds: [] },
};
const out: SellerCampaign = {
  ...base,
  name: 'Summer picnic',
  started: true,
  testMode: true,
  startsAt: '2026-12-01T14:00:00Z',
  endsAt: null,
  leftAt: '2026-12-22T02:00:00Z',
  reward: { kind: 'FIXED', bps: null, amountMinor: '500' },
  platformShareBps: 5000,
  sellerPaysBps: null,
  platformPaysBps: null,
  eligible: { scope: 'LISTED', count: 0, productIds: [], groupIds: [] },
};
const PAGES: Readonly<Record<string, SellerCampaign>> = { open: base, joined, out };

const sale: PayoutPreview = {
  currency: 'AUD',
  priceMinor: '2500',
  discountMinor: '375',
  sellerFundedMinor: '251',
  platformFundedMinor: '124',
  shopperPaysMinor: '2125',
  commissionRateBps: 1500,
  commissionMinor: '371',
  commissionTaxRateBps: 1000,
  commissionTaxIncluded: false,
  commissionTaxMinor: '37',
  sellerReceivesMinor: '1841',
  sellerReceivesWithoutMinor: '2047',
  taxRateEstimated: false,
};
const ANSWERS: Readonly<Record<string, unknown>> = {
  'catalog/seller/offers': {
    items: PRODUCTS.map(([n, name, sellerSku]) => ({
      offerId: id(n + 100),
      productId: id(n),
      sellerSku,
      product: { name, productCode: sellerSku, primaryImageId: null },
    })),
    hasNext: false,
  },
  [`catalog/seller/offers/${id(301)}/sell-units`]: {
    units: [
      { variantId: id(401), label: '500 g jar', displaySku: 'HONEY-1', selling: true },
      { variantId: id(402), label: '1 kg jar', displaySku: 'HONEY-2', selling: true },
    ],
  },
  'pricing/seller/offer-prices': {
    currency: 'AUD',
    offers: [
      {
        offerId: id(301),
        variants: [
          { variantId: id(401), inForce: money('2500'), special: null },
          { variantId: id(402), inForce: money('4200'), special: null },
        ],
      },
    ],
  },
  'promotions/seller/payout-preview': sale,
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

const page = PAGES[scenario];
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
    <main className="mx-auto max-w-7xl p-4">
      {page === undefined ? (
        <>
          <PageHeader title="Campaigns" className="mb-4" />
          <CampaignsList
            timeZone={ZONE}
            campaigns={
              scenario === 'empty'
                ? { joined: [], available: [] }
                : {
                    joined: [joined],
                    available: [
                      { ...base, id: id(2), name: 'Back to school lunch boxes' },
                      { ...out, id: id(3) },
                    ],
                  }
            }
          />
        </>
      ) : (
        <CampaignPage
          initial={page}
          marketId="AU"
          canReadProducts
          canReadPrices
          csrfToken="tok"
          timeZone={ZONE}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
