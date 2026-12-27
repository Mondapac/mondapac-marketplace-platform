import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ExtraPoints } from '../../src/extra-points/extra-points.tsx';
import { SHOP_POINTS_PATH, type OwnShopPoints } from '../../src/extra-points/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'on';
const PRODUCTS = ['01990000-0000-7000-8000-00000000d001', '01990000-0000-7000-8000-00000000d002'];
const off: OwnShopPoints = {
  open: true,
  maxPerMajor: 5,
  price: { version: 1, pricePer100Minor: '120', currency: 'AUD' },
  taxRateBps: 1000,
  terms: null,
};
const terms = {
  version: 2,
  perMajor: 2,
  productIds: PRODUCTS,
  pricePer100Minor: '100',
  currency: 'AUD',
};
const VIEWS: Readonly<Record<string, OwnShopPoints>> = {
  off,
  on: { ...off, terms },
  closed: { ...off, open: false, taxRateBps: null, terms: { ...terms, productIds: null } },
};
const NAMES = ['Wildflower honey, 500 g', 'Medjool dates, 1 kg'];
const offers = {
  items: PRODUCTS.map((productId, index) => ({
    productId,
    sellerSku: `NG-${index + 1}`,
    product: { name: NAMES[index], productCode: null },
  })),
  hasNext: false,
};
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  return Promise.resolve(
    new Response(JSON.stringify(path === SHOP_POINTS_PATH ? VIEWS[scenario] : offers), {
      headers: { 'content-type': 'application/json' },
    }),
  );
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-7xl p-4">
      <PageHeader title="Extra points" className="mb-4" />
      <ExtraPoints marketId="AU" seesProducts csrfToken="tok" />
    </main>
  </NextIntlClientProvider>,
);
