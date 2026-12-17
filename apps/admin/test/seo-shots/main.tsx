import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { SeoPanel } from '../../src/seo/seo-panel.tsx';
import { EMPTY_MANAGE, type SeoPageData } from '../../src/seo/types.ts';

// Scenarios: `defaults` (version 0, nothing chosen), `filled` (share picture, icon, templates).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'defaults';
const none = { title: null, description: null };
const base = {
  indexing: 'off' as const,
  siteName: 'Mondapac',
  titleTemplate: '{title} | {site}',
  defaultDescription:
    'Mondapac is an online marketplace where local sellers list their products for delivery to your door.',
  defaultShareImage: null,
  sellerPages: 'with-products' as const,
  sameAs: [],
  pageTemplates: {
    home: none,
    category: none,
    product: none,
    seller: none,
    sellers: none,
    landing: none,
  },
  manage: EMPTY_MANAGE,
};
const defaults: SeoPageData = {
  seo: {
    version: 0,
    settings: base,
    sampleDataLock: true,
    envCeiling: 'on',
    lastChanged: null,
  },
  iconId: null,
};
const filled: SeoPageData = {
  seo: {
    version: 4,
    settings: {
      ...base,
      defaultShareImage: {
        ref: '11111111-1111-4111-8111-111111111111',
        alt: 'Mondapac marketplace',
      },
      manage: {
        ...EMPTY_MANAGE,
        legalName: 'MONDA PAC PTY LTD',
        tradingName: 'Mondapac',
        postalAddress: {
          street: 'U 10 80 Hornibrook Esp',
          city: 'Clontarf',
          state: 'QLD',
          postcode: '4019',
          country: 'AU',
        },
        contactEmail: 'support@mondapac.com.au',
        contactPhone: '+61712345678',
        googleVerification: 'abcDEF123_googleCode',
        analyticsId: 'G-ABC123XYZ9',
      },
      pageTemplates: {
        ...base.pageTemplates,
        category: {
          title: '{category} online | {parent}',
          description: 'Shop {count} {category} products.',
        },
        product: { title: '{product} from {seller}', description: null },
      },
    },
    sampleDataLock: false,
    envCeiling: 'on',
    lastChanged: {
      at: new Date(Date.now() - 3_600_000).toISOString(),
      byDisplayName: 'Sara K.',
      byKind: 'member',
    },
  },
  iconId: '22222222-2222-4222-8222-222222222222',
};
const history = {
  items: [
    {
      id: 'a',
      version: 4,
      at: new Date(Date.now() - 3_600_000).toISOString(),
      byDisplayName: 'Sara K.',
      byKind: 'member',
      fields: ['pageTemplates', 'defaultShareImage'],
    },
    {
      id: 'b',
      version: 3,
      at: new Date(Date.now() - 172_800_000).toISOString(),
      byDisplayName: 'Omid R.',
      byKind: 'member',
      fields: ['siteName'],
    },
  ],
  next: null,
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  const json = (status: number, body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  if (init?.method === 'PUT') return json(409, { code: 'storefront.conflict' });
  if (path.includes('/history'))
    return json(200, scenario === 'defaults' ? { items: [], next: null } : history);
  if (path === 'storefront/admin/seo') return json(200, { ...filled.seo, version: 5 });
  return json(200, {});
};
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: 16 }}>
      <SeoPanel
        initial={scenario === 'defaults' ? defaults : filled}
        canEdit
        canManage
        csrfToken="csrf"
      />
    </div>
  </NextIntlClientProvider>,
);
