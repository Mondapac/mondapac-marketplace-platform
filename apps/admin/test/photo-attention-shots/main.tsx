import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ProductsList } from '../../src/catalog/products-list.tsx';
import { filtersFromLink } from '../../src/catalog/products-types.ts';
import { WorkQueueList } from '../../src/work-queue/work-queue-list.tsx';

// Photo studio 3d: the Work queue row «Photo needs attention» (review level) and the Products
// list it opens, filtered by photo (`?photo=needs-attention`). `?shot=queue` or `?shot=products`.
const NOW = new Date().toISOString();
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const ok = (key: string, level: string, count: number, overdue: number, d: number) => ({
  key,
  level,
  status: 'ok',
  count,
  overdue,
  oldestAt: daysAgo(d),
  limitMinutes: level === 'review' ? 7 * 24 * 60 : 48 * 60,
  countedAt: NOW,
});
const answer = {
  panel: 'admin' as const,
  generatedAt: NOW,
  queues: [
    ok('catalog.pending-revisions', 'today', 6, 0, 1),
    ok('catalog.brand-merges', 'review', 3, 0, 2),
    ok('catalog.category-proposals', 'review', 1, 0, 1),
    ok('catalog.photos-need-attention', 'review', 14, 5, 12),
    ok('certification.seller-certificates', 'review', 2, 0, 3),
  ],
};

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
      total: 14,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      counts: { active: 14, all: 14, inactive: 0 },
    };
  } else if (url.includes('saved-filters')) {
    body = { items: [], canShare: false, limits: { perOwner: 50, shared: 20 } };
  } else if (url.includes('catalog/categories')) {
    body = { categories: [] };
  }
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const shot = new URLSearchParams(window.location.search).get('shot') ?? 'queue';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-[1200px] p-4">
      {shot === 'queue' ? (
        <WorkQueueList
          answer={answer}
          initialView="review"
          accountId="acc"
          marketId="AU"
          zone="Australia/Brisbane"
        />
      ) : (
        <ProductsList
          accountId="acc"
          marketId="AU"
          timeZone="Australia/Brisbane"
          permissionKeys={['catalog.product.view', 'catalog.product.pause']}
          csrfToken="csrf"
          paging="pages"
          linkFilters={filtersFromLink({ photo: 'needs-attention' })}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
