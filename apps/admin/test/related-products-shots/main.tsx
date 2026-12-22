import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { RelatedProductsCard } from '../../src/catalog/product-form/related-products-card.tsx';

// A throwaway page: the Related products card with a mocked relay. `?v=` picks the case: list
// (four picks, one not shown to buyers), empty, refused (an add the API refuses).
const variant = new URLSearchParams(location.search).get('v') ?? 'list';
const PRODUCT = '0190a000-0000-7000-8000-000000000001';
const link = (n: number, name: string, shown = true) => ({
  productId: `0190a000-0000-7000-8000-0000000000${n.toString().padStart(2, '0')}`,
  productCode: `P10${n}`,
  name,
  scope: 'PLATFORM',
  status: shown ? 'published' : 'withdrawn',
  paused: false,
  shown,
});
const list = [
  link(11, 'Lebanese flatbread, 6 pack'),
  link(12, 'Hummus with tahini, 400 g'),
  link(13, 'Pickled turnips, 1 kg jar', false),
  link(14, 'Sumac, ground, 100 g'),
];
const body = { productId: PRODUCT, max: 12, links: variant === 'list' ? list : [] };
window.fetch = ((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  if (url.includes('catalog/admin/products?')) {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          items: (new URL(url, 'http://x').searchParams.has('ids')
            ? list.map((row, n) => ({ ...row, offerCount: n === 1 ? 0 : 2 }))
            : [
                { ...link(21, 'Labneh, 500 g'), offerCount: 1 },
                { ...link(22, 'Za’atar mix, 200 g'), offerCount: 1 },
              ]
          ).map((row) => ({ ...row, primaryImageId: null })),
          total: 2,
        }),
        { status: 200 },
      ),
    );
  }
  if (method === 'PUT' && variant === 'refused') {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'validation.failed',
          details: { fields: [{ path: 'linkedProductIds.0', code: 'not-linkable' }] },
        }),
        { status: 400 },
      ),
    );
  }
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <div className="mx-auto max-w-3xl p-4">
      <RelatedProductsCard productId={PRODUCT} csrfToken="tok" />
    </div>
  </NextIntlClientProvider>,
);
