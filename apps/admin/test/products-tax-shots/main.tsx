import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ProductsList } from '../../src/catalog/products-list.tsx';
import { filtersFromLink } from '../../src/catalog/products-types.ts';

// Tax section PR 1.5: the Products list opened from the readiness list of Tax settings
// (`?link`), or with every kind of tax check (without it). PR 1.6: "Correct tax", with an API that
// asks for no two-step code.
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const linked = new URLSearchParams(window.location.search).has('link');
const all = [
  ['Rose water facial mist 200 ml', 'Drinks', 'Cedar Lane Halal Grocer', 'taxable', 'differs'],
  ['Date and almond bars, 12 pack', 'Fresh fruit', 'Al-Noor Foods', 'taxable', 'differs'],
  ['Plain flour 2 kg', 'Baking', 'Golden Mill', 'gst_free', 'same'],
  ['Chocolate coated dates 250 g', 'Fresh fruit', 'Al-Noor Foods', 'taxable', 'accepted'],
  ['Serving tray', 'Kitchen', 'Golden Mill', 'taxable', 'not-set'],
] as const;
const rows = all
  .filter(([, , , , check]) => !linked || check === 'differs')
  .map(([name, category, store, tax, check], index) => ({
    productId: `0190a000-0000-7000-8000-0000000001${index}0`,
    productCode: `AU-00018${index}`,
    name,
    primaryImageId: null,
    scope: 'SELLER',
    ownerSellerId: `0190a000-0000-7000-8000-0000000002${index}0`,
    ownerStoreName: store,
    categoryId: null,
    categoryName: category,
    topics: [],
    typeCode: 'simple',
    status: index === 1 ? 'paused' : 'published',
    offerCount: 1 + index,
    tax: {
      taxCategoryCode: tax,
      categoryTaxCode: check === 'not-set' ? null : 'gst_free',
      check,
    },
    updatedAt: daysAgo(index + 1),
    createdAt: daysAgo(30),
    actions: ['open', 'edit', 'pause'],
  }));

window.localStorage.setItem(
  'mp:admin:AU:acc:products-columns',
  JSON.stringify(['tax', 'tax-check']),
);
window.fetch = ((input: string) => {
  const url = String(input);
  let body: unknown = {};
  let status = 200;
  if (url.includes('/catalog/admin/products?')) {
    body = {
      items: rows,
      total: linked ? rows.length : 40,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      counts: { active: rows.length - 1, all: rows.length, inactive: 1 },
    };
  } else if (url.endsWith('product-tax-corrections/options')) {
    body = {
      taxCategories: [
        { code: 'taxable', labelKey: 'catalog.tax.taxable' },
        { code: 'gst_free', labelKey: 'catalog.tax.gst-free' },
      ],
    };
  } else if (url.endsWith('product-tax-corrections')) {
    body = {
      draft: { id: 'b', subject: 'b:1:d', expiresAt: daysAgo(0) },
      products: 3,
      groups: [{ fromTaxCode: 'taxable', toTaxCode: 'gst_free', products: 3 }],
      skipped: [
        { code: 'tax.unchanged', products: 1 },
        { code: 'tax.no-category-value', products: 1 },
      ],
      sellers: 2,
      differ: 1,
      pending: 1,
    };
  } else if (url.includes('product-tax-corrections/')) {
    body = { id: 'b', state: 'running', waiting: 2, corrected: 1, failed: 0, skipped: [] };
  } else if (url.includes('product-tax-differences')) {
    status = 409;
    body = { code: 'conflict.retry' };
  } else if (url.includes('saved-filters')) {
    body = { items: [], canShare: false, limits: { perOwner: 50, shared: 20 } };
  } else if (url.includes('catalog/categories')) {
    body = { categories: [] };
  }
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-[1200px] p-4">
      <ProductsList
        accountId="acc"
        marketId="AU"
        timeZone="Australia/Brisbane"
        permissionKeys={[
          'catalog.product.view',
          'catalog.product.pause',
          'catalog.product.approve',
          'catalog.tax-category.override',
        ]}
        csrfToken="csrf"
        paging="pages"
        linkFilters={linked ? filtersFromLink({ tax: 'differs' }) : {}}
        brandName={null}
      />
    </main>
  </NextIntlClientProvider>,
);
