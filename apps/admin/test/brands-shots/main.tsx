import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BrandPage } from '../../src/brands/brand-page.tsx';
import { BrandsView } from '../../src/brands/brands-view.tsx';
import type { BrandDetail } from '../../src/brands/types.ts';
import { DuplicatesView } from '../../src/brands/duplicates-view.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const brand = (n: number, name: string, status: string, origin: string | null, extra = {}) => ({
  id: id(n),
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name,
  summary: null,
  originCountry: origin,
  logoImageId: null,
  logoAlt: null,
  headerImageId: null,
  status,
  proposedBySellerId: null,
  approvedBy: null,
  mergedIntoId: null,
  createdAt: '2026-10-01T01:00:00.000Z',
  updatedAt: `2026-10-${10 + n}T01:00:00.000Z`,
  version: 2,
  actions:
    status === 'active'
      ? ['edit', 'merge', 'deactivate']
      : status === 'draft'
        ? ['edit', 'deactivate']
        : [],
  productCount: n % 3 === 0 ? 0 : 14 + n * 3,
  sellerCount: n % 3 === 0 ? 0 : 1 + (n % 4),
  aliasCount: n % 2,
  proposedBySellerName: null,
  mergedIntoName: null,
  ...extra,
});
const q = new URLSearchParams(location.search);
const draft = q.get('tab') === 'draft';
const empty = q.get('tab') === 'empty';
const queued = (n: number, name: string, products: number, status = 'active') => ({
  ...brand(n, name, status, 'AU'),
  productCount: products,
});
const items = empty
  ? []
  : draft
    ? [
        brand(11, 'Saffron Road Foods', 'draft', 'AU', {
          proposedBySellerId: id(77),
          proposedBySellerName: 'Mira Foods',
        }),
        brand(12, 'Medina Spice House', 'draft', null, {
          proposedBySellerId: id(78),
          proposedBySellerName: 'Zahra Pantry',
        }),
      ]
    : [
        brand(1, 'Al Noor Foods', 'active', 'AU'),
        brand(2, 'Baraka Dates', 'active', 'SA'),
        brand(3, 'Cedar Kitchen', 'active', 'LB'),
        brand(4, 'Dar Al Sham Sweets', 'active', null),
        brand(5, 'Eastern Harvest', 'active', 'MY'),
      ];
window.fetch = ((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  const method = init?.method ?? 'GET';
  // The brand page's refusals, for the shots of its error states.
  if (method === 'POST' && path === 'catalog/admin/brands/images')
    return Promise.resolve(
      new Response(JSON.stringify({ statusCode: 422, code: 'file.bad-shape' }), { status: 422 }),
    );
  if (method === 'PUT' && path.endsWith('/aliases'))
    return Promise.resolve(
      new Response(
        JSON.stringify({
          statusCode: 409,
          code: 'brand.alias-taken',
          details: {
            alias: 'Baraka',
            brands: [{ id: id(2), slug: 'baraka-dates', name: 'Baraka Dates', status: 'active' }],
          },
        }),
        { status: 409 },
      ),
    );
  let body: unknown = { code: 'not-found' };
  if (path === 'catalog/admin/brands')
    body = {
      items,
      total: empty ? 0 : draft ? 2 : 61,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: !draft,
    };
  else if (path === 'catalog/admin/brands/merge-queue')
    body = {
      groups: [
        {
          groupKey: 'a',
          brands: [
            queued(1, 'Al Noor Foods', 11),
            queued(2, 'Al-Noor Foods', 2),
            queued(3, 'AL NOOR FOODS.', 1, 'draft'),
          ],
        },
      ],
    };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const duplicatesPage = q.get('view') === 'duplicates';
// The brand page (brands v2 phase 2): a live brand with pictures, a proposal, and a new brand.
const view = q.get('view');
const detail = {
  ...brand(1, 'Al Noor Foods', 'active', 'AU'),
  summary: 'Family-run maker of dates, spreads and sweets from Western Sydney.',
  logoImageId: id(501),
  logoAlt: 'Al Noor Foods logo',
  headerImageId: id(502),
  approvedBy: id(900),
  aliases: ['Al-Noor Foods', 'AL NOOR', 'Alnoor Foods Pty Ltd'],
  publishedProductCount: 148,
  sellerCount: 23,
  logo: { imageId: id(501), width: 256, height: 128 },
  header: { imageId: id(502), width: 1600, height: 400 },
};
const proposal = {
  ...brand(11, 'Saffron Road Foods', 'draft', null, {
    proposedBySellerId: id(77),
    proposedBySellerName: 'Mira Foods',
  }),
  aliases: [],
  publishedProductCount: 0,
  sellerCount: 0,
  logo: null,
  header: null,
};
const brandPage =
  view === 'page' || view === 'page-draft' || view === 'page-new' || view === 'page-readonly' ? (
    <BrandPage
      brand={
        (view === 'page' || view === 'page-readonly'
          ? detail
          : view === 'page-draft'
            ? proposal
            : null) as BrandDetail | null
      }
      canEdit={view !== 'page-readonly'}
      csrfToken="tok"
      zone="Australia/Brisbane"
      storefrontOrigin="https://shop.example"
    />
  ) : null;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {brandPage ??
        (duplicatesPage ? (
          <DuplicatesView title={messages.brands['duplicates-title']} canEdit csrfToken="tok" />
        ) : (
          <BrandsView
            title={messages.brands.title}
            canEdit
            csrfToken="tok"
            paging="pages"
            accountId={id(99)}
            marketId="AU"
            zone="Australia/Brisbane"
            storefrontOrigin="https://shop.example"
          />
        ))}
    </main>
  </NextIntlClientProvider>,
);
