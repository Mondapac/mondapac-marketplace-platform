import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ActivityPage } from '../../src/business-activities/activity-page.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const branch = (
  n: number,
  name: string,
  parent: number | null,
  cats: number,
  products: number,
) => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  depth: parent === null ? 0 : 1,
  name,
  categoryCount: cats,
  publishedProducts: products,
});
const branches = [
  branch(101, 'Fresh food', null, 24, 640),
  branch(102, 'Meat', 101, 6, 212),
  branch(103, 'Poultry', 101, 4, 96),
  branch(104, 'Fish and seafood', 101, 5, 48),
  branch(105, 'Pantry', null, 31, 1180),
  branch(106, 'Spices and herbs', 105, 7, 150),
  branch(107, 'Rice and grains', 105, 5, 210),
  branch(108, 'Bakery', null, 8, 120),
];
const params = new URLSearchParams(location.search);
const isNew = params.get('view') === 'new';
const activity = {
  id: id(1),
  code: 'butcher',
  status: 'active',
  names: { en: 'Butcher', ar: 'جزار' },
  description: 'Fresh meat and poultry, cut to order.',
  categoryIds: [id(102), id(103), id(106)],
  reviewChecklist: [
    { id: id(301), text: 'Food business registration seen' },
    { id: id(302), text: 'Cold room or fridge photo seen' },
    { id: id(303), text: 'Business address matches the registration' },
  ],
  createdAt: '2026-10-01T01:00:00.000Z',
  updatedAt: '2026-12-18T01:00:00.000Z',
  version: 3,
};
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  let body: unknown = { code: 'not-found' };
  if (path.endsWith('/category-tree'))
    body = { branches, locales: { default: 'en', supported: ['en', 'ar', 'fa'] } };
  else if (path.endsWith('/reach')) {
    const ids = (url.searchParams.get('categoryIds') ?? '').split(',');
    body = {
      reach: {
        departments: 2,
        categories: ids.length,
        productCategories: 14,
        publishedProducts: 458,
        platformProducts: 301,
      },
      removed:
        isNew || ids.includes(id(106))
          ? null
          : { categories: 1, publishedProducts: 150, sellerCount: 9, mainSellerCount: 6 },
    };
  } else if (path.endsWith('/impact'))
    body = {
      impact: { sellerCount: 14, mainSellerCount: 9, productCount: 212, replacementRequired: true },
    };
  else if (path.endsWith('/revisions'))
    body = {
      next: null,
      items: [
        {
          no: 3,
          action: 'edited',
          at: '2026-12-18T01:00:00.000Z',
          by: { kind: 'member', displayName: 'Sara Admin' },
          reason: null,
          changes: [
            {
              group: 'added',
              field: 'category',
              categoryId: id(106),
              categoryName: 'Spices and herbs',
            },
            { group: 'translations', field: 'name', locale: 'ar', before: null, after: 'جزار' },
            {
              group: 'added',
              field: 'checklist-item',
              itemId: id(303),
              before: null,
              after: 'Business address matches the registration',
            },
          ],
        },
        {
          no: 2,
          action: 'created',
          at: '2026-12-01T01:00:00.000Z',
          by: { kind: 'member', displayName: 'Ali Admin' },
          reason: null,
          changes: [],
        },
        {
          no: 1,
          action: 'baseline',
          at: '2026-11-01T01:00:00.000Z',
          by: { kind: 'system', displayName: null },
          reason: null,
          changes: [],
        },
      ],
    };
  else if (path === 'sellers/admin/sellers/list')
    body = {
      total: 14,
      items: [
        { sellerId: id(201), storeName: 'Al Noor Meats', mainActivityId: id(1) },
        { sellerId: id(202), storeName: 'Brisbane Halal Butchers', mainActivityId: id(1) },
        { sellerId: id(203), storeName: 'Sunnybank Grocer', mainActivityId: id(9) },
      ],
    };
  else if (path === `catalog/admin/business-activities/${id(1)}`) body = { activity };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <ActivityPage activityId={isNew ? null : id(1)} canEdit canSeeSellers csrfToken="tok" />
    </main>
  </NextIntlClientProvider>,
);
