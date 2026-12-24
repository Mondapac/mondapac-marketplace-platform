import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ProductsList } from '../../src/catalog/products-list.tsx';
import { filtersFromLink } from '../../src/catalog/products-types.ts';
import { UnlinkedView } from '../../src/brands/unlinked-view.tsx';

// Brands upgrade 4.3: the Brand field of the Products filter panel (`?shot=filter`), the list opened
// from an unlinked name (`?shot=name`) and the row menu of Unlinked names (`?shot=unlinked`).
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const BRAND = (n: number) => `0190a000-0000-7000-8000-0000000003${n}0`;
const brands = [
  ['Al Noor Foods', 148],
  ['Al Noor Bakery', 6],
  ['Baraka Dates', 31],
  ['Cedar Kitchen', 0],
  ['Dar Al Sham Sweets and Traditional Confectionery', 12],
  ['Eastern Harvest', 9],
].map(([name, productCount], index) => ({
  id: BRAND(index),
  name,
  status: 'active',
  logoImageId: index < 3 ? BRAND(index) : null,
  productCount,
}));
const unlinked = [
  { nameKey: 'barakadate', name: 'baraka date', products: 5 },
  { nameKey: 'zaytoonfarm', name: 'Zaytoon Farm', products: 3 },
].map(({ nameKey, name, products }) => ({
  nameKey,
  name,
  spellings: [{ text: name, productCount: products }],
  spellingCount: 1,
  productCount: products,
  sellerCount: 1,
  ignoredAt: null,
  closestBrand: null,
  actions: ['link', 'ignore'],
}));

const IMG = (n: number) => `0190a000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;
const rows = [
  ['Extra virgin olive oil 1 L', 'Oils', 'Cedar Lane Halal Grocer'],
  ['Durum wheat penne 500 g', 'Pasta', 'Al-Noor Foods'],
  ['Plain flour 2 kg', 'Baking', 'Golden Mill'],
].map(([name, category, store], index) => ({
  productId: `0190a000-0000-7000-8000-0000000001${index}0`,
  productCode: `AU-00018${index}`,
  name,
  primaryImageId: IMG(index + 1),
  scope: 'SELLER',
  ownerSellerId: `0190a000-0000-7000-8000-0000000002${index}0`,
  ownerStoreName: store,
  categoryId: null,
  categoryName: category,
  topics: [],
  typeCode: 'simple',
  status: 'published',
  offerCount: 1 + index,
  updatedAt: daysAgo(index + 1),
  createdAt: daysAgo(30),
  actions: ['open', 'edit', 'pause'],
}));

window.fetch = ((input: string) => {
  const url = String(input);
  let body: unknown = {};
  if (url.includes('/catalog/admin/products?')) {
    body = {
      items: rows,
      total: 3,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      counts: { active: 3, all: 3, inactive: 0 },
    };
  } else if (url.includes('/catalog/admin/brands?')) {
    const q = (new URL(url, 'http://x').searchParams.get('q') ?? '').toLowerCase();
    const items = brands.filter((brand) => String(brand.name).toLowerCase().includes(q));
    body = { items, total: items.length, hasNext: false };
  } else if (url.includes('/unlinked-brand-names?')) {
    body = { items: unlinked, total: 2, page: 1, pageSize: 25, paging: 'pages', openCount: 2 };
  } else if (url.includes('saved-filters')) {
    body = { items: [], canShare: false, limits: { perOwner: 50, shared: 20 } };
  } else if (url.includes('catalog/categories')) {
    body = { categories: [] };
  }
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const shot = new URLSearchParams(window.location.search).get('shot') ?? 'filter';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-[1200px] p-4">
      {shot === 'unlinked' ? (
        <UnlinkedView
          title="Unlinked brand names"
          canEdit
          csrfToken="csrf"
          paging="pages"
          accountId="acc"
          marketId="AU"
        />
      ) : (
        <ProductsList
          accountId="acc"
          marketId="AU"
          timeZone="Australia/Brisbane"
          permissionKeys={['catalog.product.view', 'catalog.product.pause', 'catalog.brand.read']}
          csrfToken="csrf"
          paging="pages"
          linkFilters={shot === 'name' ? filtersFromLink({ brandTextKey: 'barakadate' }) : {}}
          brandName={shot === 'name' ? 'baraka date' : null}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
