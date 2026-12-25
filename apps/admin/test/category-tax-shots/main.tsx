import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CategoryPage } from '../../src/categories/category-page.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

// A throwaway page. `?n=` picks the category (1 is a department) and `?read` the read-only role.
// `?fail` breaks the read of the tax row; a write answers "code needed" until `?proved`.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number, parent: number | null, depth: number, name: string, products = 0) => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  slug: `c-${n}`,
  status: 'active',
  mergedIntoId: null,
  names: [{ locale: 'en', name }],
  depth,
  position: n,
  version: 3,
  counts: { liveProducts: products, liveProductsDirect: products, offers: products },
  featureSetId: null,
  featureSetCode: null,
  featureSetFromCategoryId: null,
  inherited: false,
});
const rows = [
  row(1, null, 0, 'Bakery'),
  row(2, 1, 1, 'Bread', 17),
  row(3, 2, 2, 'Flatbread', 5),
  row(4, 2, 2, 'Sourdough', 4),
  row(5, null, 0, 'Sweets and snacks'),
  row(6, 5, 1, 'Filled breads'),
];
const allowed = { allowed: true };
const detail = (r: (typeof rows)[number]) => ({
  category: r,
  path: [{ id: r.id, slug: r.slug, name: r.names[0]!.name }],
  requiredLocales: ['en'],
  missingLocales: [],
  revisions: [],
  complete: true,
  actions: {
    'platform-category.move': allowed,
    'platform-category.merge': allowed,
    'platform-category.archive': allowed,
  },
  details: {
    texts: [{ locale: 'en', name: r.names[0]!.name, shortDescription: null, keywords: [] }],
    seo: { title: null, description: null, noindex: false },
    showInMenu: true,
    imageId: null,
    hiddenById: null,
  },
  treeVersion: 7,
});
const target = Number(new URLSearchParams(location.search).get('n') ?? '2');
const taxRule = {
  categoryId: id(target),
  treeVersion: 7,
  offered: [
    { code: 'taxable', labelKey: 'catalog.tax.taxable' },
    { code: 'gst-free', labelKey: 'catalog.tax.gst-free' },
  ],
  own: { choice: 'parent', taxCategoryCode: null, version: target === 1 ? 0 : 2 },
  parent: target === 1 ? null : { taxCategoryCode: 'gst-free', sourceCategoryId: id(1) },
  effective:
    target === 1
      ? { taxCategoryCode: null, sourceCategoryId: null }
      : { taxCategoryCode: 'gst-free', sourceCategoryId: id(1) },
  followers: 2,
  products: [
    { taxCategoryCode: 'taxable', products: 3 },
    { taxCategoryCode: 'gst-free', products: 14 },
  ],
};
const history = {
  items: [
    {
      version: 2,
      choice: 'parent',
      taxCategoryCode: null,
      reason: 'Bakery holds the choice now, so bread follows it.',
      at: '2026-12-25T03:20:00Z',
      by: { kind: 'platform', displayName: 'Sample admin' },
    },
    {
      version: 1,
      choice: 'tax-category',
      taxCategoryCode: 'gst-free',
      reason: 'Plain bread is on the food guide.',
      at: '2026-12-20T03:20:00Z',
      by: { kind: 'platform', displayName: 'Sample admin' },
    },
  ],
  next: null,
};
const impact = {
  products: 5,
  directProducts: 5,
  offers: 5,
  listedOffers: 5,
  offersWithActiveTag: 0,
  descendants: 0,
  complete: true,
  tax: {
    categoriesChanged: 1,
    changes: [{ categoryId: id(3), from: 'gst-free', to: 'taxable' }],
    productsDiffer: 5,
  },
};
const reply = (url: string): unknown => {
  if (url.includes('/tax-rule/history')) return history;
  if (url.endsWith('/tax-rule')) return taxRule;
  if (url.endsWith('/allergen-preset'))
    return {
      categoryId: id(2),
      offered: ['milk', 'egg'],
      own: { contains: [], mayContain: [] },
      effective: null,
    };
  if (url.endsWith('/age-rules')) return { categoryId: id(2), regions: [], own: [], effective: [] };
  if (url.includes('/impact')) return impact;
  const hit = rows.find((r) => url.endsWith(r.id));
  if (hit) return detail(hit);
  return {
    treeVersion: 7,
    defaultLocale: 'en',
    supportedLocales: ['en'],
    requiredLocales: ['en'],
    maxDepth: 4,
    complete: true,
    categories: rows,
    actions: {},
  };
};
const flags = new URLSearchParams(location.search);
const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
window.fetch = ((input: string, init?: RequestInit) => {
  const url = String(input);
  if (flags.has('fail') && url.endsWith('/tax-rule'))
    return answer({ code: 'access.unavailable' }, 503);
  if ((init?.method ?? 'GET') === 'GET') return answer(reply(url));
  if (url.endsWith('/drafts')) return answer({ draftId: id(90), subject: `${id(90)}:7` });
  if (!flags.has('proved'))
    return answer(
      {
        code: 'second-factor.required',
        details: { actionKey: 'catalog.category-tax.change' },
      },
      403,
    );
  return answer({
    ...taxRule,
    treeVersion: 8,
    own: { choice: 'tax-category', taxCategoryCode: 'taxable', version: 3 },
    effective: { taxCategoryCode: 'taxable', sourceCategoryId: id(target) },
  });
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <StepUpProvider>
      <div className="mx-auto max-w-4xl p-4">
        <CategoryPage
          id={id(target)}
          canEdit
          canRestructure
          canManageTax={!flags.has('read')}
          csrfToken="tok"
          initialTab="product-rules"
        />
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
