import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BusinessActivitiesView } from '../../src/business-activities/business-activities-view.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const TREE = [
  [101, 'Meat', 0],
  [102, 'Poultry', 0],
  [103, 'Fish and seafood', 0],
  [104, 'Pantry', 0],
  [105, 'Dairy and eggs', 0],
  [106, 'Fresh produce', 0],
  [107, 'Spices', 0],
] as const;
const nameOf = (n: number) => TREE.find((row) => row[0] === n)?.[1] ?? null;
const activity = (
  n: number,
  name: string,
  status: 'active' | 'inactive',
  cats: number[],
  counts: [number | null, number | null, number | null],
) => ({
  id: id(n),
  code: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  status,
  names: { en: name },
  description: null,
  categoryIds: cats.map(id),
  categories: cats.map((c) => ({ id: id(c), name: nameOf(c) })),
  sellerCount: counts[0],
  mainSellerCount: counts[1],
  productCount: counts[2],
  createdAt: '2026-10-01T01:00:00.000Z',
  updatedAt: `2026-12-${10 + n}T01:00:00.000Z`,
  version: 2,
  actions: status === 'active' ? ['edit', 'deactivate'] : ['edit', 'activate', 'delete'],
});
const items = [
  activity(1, 'Butcher', 'active', [101, 102], [14, 9, 212]),
  activity(2, 'Fishmonger', 'active', [103], [3, 2, 48]),
  activity(3, 'Grocery', 'active', [104, 105, 106, 107, 101], [41, 33, 1180]),
  activity(4, 'General store', 'active', [], [57, 57, 0]),
  activity(5, 'Bakery', 'inactive', [104], [0, 0, 36]),
];
window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  let body: unknown = { code: 'not-found' };
  if (path === 'catalog/admin/business-activities')
    body = {
      items,
      total: items.length,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      locales: { default: 'en', supported: ['en'] },
    };
  else if (path.endsWith('/impact'))
    body = {
      impact: { sellerCount: 14, mainSellerCount: 9, productCount: 212, replacementRequired: true },
    };
  else if (path === 'catalog/categories')
    body = { categories: TREE.map(([cid, name, depth]) => ({ id: id(cid), name, depth })) };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">{messages['business-activities'].title}</h1>
      <BusinessActivitiesView
        canEdit
        csrfToken="tok"
        paging="pages"
        accountId={id(99)}
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);
