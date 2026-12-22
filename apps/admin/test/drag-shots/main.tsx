import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageHeader } from '@mondapac/ui';
import { CategoriesView } from '../../src/categories/categories-view.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const row = (
  n: number,
  parent: number | null,
  depth: number,
  name: string,
  status = 'active',
  extra: Record<string, unknown> = {},
) => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  slug: `c-${n}`,
  status,
  mergedIntoId: null as string | null,
  names: [{ locale: 'en', name }],
  depth,
  position: n,
  version: 3,
  counts: { liveProducts: 0, liveProductsDirect: 0, offers: 0 },
  featureSetId: n === 1 ? 'fs-1' : null,
  featureSetCode: n === 1 ? 'dry-goods' : null,
  featureSetFromCategoryId: null,
  inherited: false,
  ...extra,
});
const rows = [
  row(1, null, 0, 'Pantry', 'active', {
    counts: { liveProducts: 12, liveProductsDirect: 0, offers: 20 },
  }),
  row(2, 1, 1, 'Rice', 'active', { counts: { liveProducts: 5, liveProductsDirect: 5, offers: 9 } }),
  row(3, 1, 1, 'Oils', 'hidden'),
  row(5, 3, 2, 'Olive oil', 'hidden'),
  row(4, null, 0, 'Drinks'),
  row(7, null, 0, 'Old rice', 'merged', { mergedIntoId: id(2) }),
];
const allowed = { allowed: true };
const actions = {
  'platform-category.move': allowed,
  'platform-category.merge': allowed,
  'platform-category.archive': allowed,
  'platform-category.move-products': allowed,
};
const tree = {
  treeVersion: 7,
  defaultLocale: 'en',
  supportedLocales: ['en', 'fa'],
  requiredLocales: ['en'],
  maxDepth: 3,
  complete: true,
  categories: rows,
  actions: {},
};
const detail = (r: (typeof rows)[number]) => ({
  category: r,
  path: [{ id: r.id, slug: r.slug, name: r.names[0]!.name }],
  requiredLocales: ['en'],
  missingLocales: r.id === id(2) ? ['fa'] : [],
  revisions: [],
  complete: true,
  actions,
  details: {
    texts: [
      {
        locale: 'en',
        name: r.names[0]!.name,
        shortDescription: 'Fresh pantry goods for every kitchen.',
        keywords: ['pantry', 'staples'],
      },
    ],
    seo: { title: null, description: null, noindex: false },
    showInMenu: true,
    imageId: r.id === id(1) ? 'img-1' : null,
    hiddenById: null,
  },
  treeVersion: 7,
});
const nuts = [
  'almond',
  'brazil-nut',
  'cashew',
  'hazelnut',
  'macadamia',
  'pecan',
  'pine-nut',
  'pistachio',
  'walnut',
];
const preset = {
  categoryId: id(2),
  offered: [...nuts, 'peanut', 'milk', 'egg', 'fish', 'crustacean', 'mollusc', 'soy'],
  groups: { 'tree-nuts': nuts },
  own: { contains: [], mayContain: [] },
  effective: {
    categoryId: id(1),
    contains: ['fish'],
    mayContain: ['crustacean', 'mollusc'],
    inherited: true,
  },
};
const reply = (url: string): unknown => {
  // Row 2 (Rice) has products: under Drinks (a department) they would sit on level 2.
  if (url.endsWith('/allergen-preset')) return preset;
  if (url.endsWith('/age-rules'))
    return {
      categoryId: id(2),
      regions: ['NSW', 'QLD'],
      own: [],
      effective: [{ regionCode: null, minimumAge: 18, categoryId: id(2), inherited: false }],
    };
  if (url.includes('/impact'))
    return {
      products: 5,
      directProducts: 5,
      offers: 9,
      listedOffers: 8,
      offersWithActiveTag: 0,
      descendants: 1,
      complete: true,
    };
  const hit = rows.find((r) => url.endsWith(r.id));
  return hit ? detail(hit) : tree;
};
window.fetch = ((input: string) =>
  Promise.resolve(
    new Response(JSON.stringify(reply(String(input))), { status: 200 }),
  )) as typeof fetch;

const params = new URLSearchParams(location.search);
const picked = params.get('c');
if (picked !== null) history.replaceState(null, '', `/?c=${id(Number(picked))}`);
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <div className="mx-auto max-w-6xl p-4">
      <PageHeader title="Categories" className="mb-4" />
      <CategoriesView
        canEdit
        canRestructure
        canImport
        csrfToken="tok"
        storefrontOrigin="https://shop.example.test"
      />
    </div>
  </NextIntlClientProvider>,
);
