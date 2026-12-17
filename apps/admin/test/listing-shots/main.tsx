import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ListingPanel } from '../../src/storefront-listing/listing-panel.tsx';
import { CODES, type ListingAnswer } from '../../src/storefront-listing/types.ts';

// Scenarios: `default`, `read-only`, `load-more` (button style picked), `conflict` (a save is refused).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'default';
const VALUES: Record<string, string> = {
  'storefront-listing-style': scenario === 'load-more' ? 'load-more' : 'auto',
  'storefront-listing-page-size': '24',
  'storefront-listing-auto-loads': '3',
  'storefront-listing-max-products': '240',
};
const initial: ListingAnswer = {
  settings: CODES.map((code) => ({
    code,
    value: VALUES[code]!,
    version: scenario === 'default' ? 0 : 2,
    updatedAt: null,
    review: { reviewed: false, risk: 'low' },
  })),
};
globalThis.fetch = (_input: RequestInfo | URL, init?: RequestInit) =>
  Promise.resolve(
    new Response(JSON.stringify(init?.method === 'PUT' ? { code: 'settings.conflict' } : initial), {
      status: init?.method === 'PUT' ? 409 : 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: 16 }}>
      <ListingPanel initial={initial} canManage={scenario !== 'read-only'} csrfToken="csrf" />
    </div>
  </NextIntlClientProvider>,
);
