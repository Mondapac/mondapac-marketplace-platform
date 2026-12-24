import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import { Toaster } from '@mondapac/ui';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BrandPage } from '../../src/brands/brand-page.tsx';
import { BrandsView } from '../../src/brands/brands-view.tsx';
import type { BrandDetail } from '../../src/brands/types.ts';
import { BRAND_LANGUAGES, BRAND_TEXT_PARTS } from '../brand-fixtures.ts';
import { DuplicatesView } from '../../src/brands/duplicates-view.tsx';
import { UnlinkedView } from '../../src/brands/unlinked-view.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const brand = (n: number, name: string, status: string, origin: string | null, extra = {}) => ({
  ...BRAND_TEXT_PARTS,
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
  translations: { done: n % 4, total: 3 },
  proposedBySellerName: null,
  mergedIntoName: null,
  similar: null,
  ...extra,
});
const q = new URLSearchParams(location.search);
const draft = q.get('tab') === 'draft';
const empty = q.get('tab') === 'empty';
const archivedList = q.get('tab') === 'archived';
const queued = (n: number, name: string, products: number, status = 'active', logo = false) => ({
  ...brand(n, name, status, 'AU', logo ? { logoImageId: id(500 + n) } : {}),
  productCount: products,
  sellerCount: Math.min(products, 1 + (n % 4)),
});
// The Unlinked names list (brands v2 phase 3).
const unlinkedRow = (
  key: string,
  spellings: [string, number][],
  sellers: number,
  closest: [number, string] | null,
  ignoredAt: string | null = null,
) => ({
  nameKey: key,
  name: spellings[0]![0],
  spellings: spellings.map(([text, productCount]) => ({ text, productCount })),
  spellingCount: spellings.length,
  productCount: spellings.reduce((sum, [, count]) => sum + count, 0),
  sellerCount: sellers,
  ignoredAt,
  closestBrand:
    closest === null
      ? null
      : { id: id(closest[0]), name: closest[1], slug: 'x', logoImageId: null },
  actions: ['link', ignoredAt === null ? 'ignore' : 'unignore'],
});
const unlinkedItems = (ignored: boolean) =>
  ignored
    ? [unlinkedRow('test', [['test', 1]], 1, null, '2026-12-18T01:00:00.000Z')]
    : [
        unlinkedRow(
          'alnoorfoodsptyltd',
          [
            ['Al Noor Foods Pty Ltd', 9],
            ['AL NOOR FOODS PTY LTD', 3],
          ],
          3,
          [1, 'Al Noor Foods'],
        ),
        unlinkedRow('zaytoonfarm', [['Zaytoon Farm', 3]], 1, null),
        unlinkedRow(
          'barakadate',
          [
            ['baraka date', 2],
            ['Baraka-Date', 1],
            ['BARAKA DATE', 1],
            ['Baraka  Date.', 1],
            ['barakadate', 1],
          ],
          2,
          [2, 'Baraka Dates'],
        ),
        unlinkedRow(
          'medinaspicehouse',
          [['Medina Spice House Australia and New Zealand Distribution', 2]],
          2,
          null,
        ),
      ];
const items = empty
  ? []
  : q.get('view') === 'page-archived'
    ? [brand(7, 'Cedar House Kitchen', 'active', 'LB')]
    : q.get('view') === 'page-draft'
      ? [brand(2, 'Saffron Road Food', 'active', 'AU', { logoImageId: id(503) })]
      : draft
        ? [
            brand(11, 'Saffron Road Foods', 'draft', 'AU', {
              proposedBySellerId: id(77),
              proposedBySellerName: 'Mira Foods',
              similar: { id: id(1), name: 'Saffron Road Food', others: 1 },
            }),
            brand(12, 'Medina Spice House', 'draft', null, {
              proposedBySellerId: id(78),
              proposedBySellerName: 'Zahra Pantry',
            }),
          ]
        : archivedList
          ? [
              brand(3, 'Cedar Kitchen', 'archived', 'LB', { actions: ['restore'] }),
              brand(6, 'Al-Noor Foods', 'archived', 'AU', {
                mergedIntoId: id(1),
                mergedIntoName: 'Al Noor Foods',
              }),
            ]
          : [
              brand(1, 'Al Noor Foods', 'active', 'AU', { logoImageId: id(501) }),
              brand(2, 'Baraka Dates', 'active', 'SA', { logoImageId: id(503) }),
              brand(3, 'Cedar Kitchen', 'active', 'LB'),
              brand(4, 'Dar Al Sham Sweets', 'active', null),
              brand(5, 'Eastern Harvest', 'active', 'MY'),
            ];
function historyRow(
  n: number,
  action: string,
  name: string | null,
  over: Record<string, unknown> = {},
) {
  return {
    id: id(9000 + n),
    action,
    at: `2026-12-${String(10 + n).padStart(2, '0')}T01:30:00Z`,
    by: { kind: 'member', displayName: name },
    status: null,
    changed: [],
    counts: {},
    reasonGiven: null,
    proposedBySeller: null,
    ...over,
  };
}
const ref = (n: number, name: string, status: string) => ({
  id: id(n),
  name,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  status,
});
const mergeRow = (role: 'source' | 'target', over: Record<string, unknown> = {}) => ({
  mergeId: id(801),
  role,
  source: ref(6, 'Al-Noor Foods', 'archived'),
  target: ref(1, 'Al Noor Foods', 'active'),
  sourcePriorStatus: 'active',
  mergedAt: '2026-12-14T01:30:00Z',
  mergedBy: { kind: 'member', displayName: 'Sara Ahmadi' },
  undoneAt: null,
  here: {
    mergedAt: '2026-12-14T01:30:00Z',
    undoUntil: '2027-01-13T01:30:00Z',
    productsMoved: 11,
    productsLinked: 0,
    undoneAt: null,
    productsBack: null,
    productsKept: null,
    returnable: { back: 9, total: 11 },
  },
  canUndo: true,
  undoBlockedBy: null,
  ...over,
});
function upgradeAnswer(
  method: string,
  path: string,
  input: string,
): { readonly status: number; readonly body: unknown } | null {
  const state = q.get('state');
  if (method === 'GET' && path.endsWith('/merges')) {
    const items =
      q.get('view') === 'page-merged'
        ? [
            mergeRow(
              'source',
              state === 'chain'
                ? { canUndo: false, undoBlockedBy: { mergeId: id(802), brandId: id(2) } }
                : {},
            ),
          ]
        : q.get('view') === 'page'
          ? [mergeRow('target')]
          : [];
    return { status: 200, body: { items } };
  }
  if (path.endsWith('/merge-impact')) {
    const count = input.split('sourceBrandIds=')[1]?.split(',').length ?? 1;
    // The Duplicates group keeps Al Noor Foods; its own page merges it into Baraka Dates.
    const own = !path.includes(id(1));
    // «Use this brand…» of the proposal: it has no page on the site and no products yet.
    if (q.get('view') === 'page-draft')
      return {
        status: 200,
        body: {
          target: ref(2, 'Saffron Road Food', 'active'),
          sources: [
            {
              ...ref(11, 'Saffron Road Foods', 'draft'),
              products: 0,
              sellers: 0,
              productsLinked: 4,
              spellings: ['Saffron Road Foods'],
              redirect: null,
              refusal: null,
              repeat: false,
              content: { sliders: [], showcases: [] },
            },
          ],
          totals: {
            products: 0,
            sellers: 0,
            productsLinked: 4,
            spellings: 1,
            duplicatesClosed: 0,
            redirects: 0,
            content: { sliders: 0, showcases: 0, menuPages: 0 },
          },
          undoDays: 30,
        },
      };
    // From a refused Restore: archived already, with products that only typed its name.
    if (q.get('view') === 'page-archived')
      return {
        status: 200,
        body: {
          target: ref(7, 'Cedar House Kitchen', 'active'),
          sources: [
            {
              ...ref(3, 'Cedar Kitchen', 'archived'),
              products: 0,
              sellers: 0,
              productsLinked: 14,
              spellings: ['Cedar Kitchens'],
              redirect: { from: 'cedar-kitchen', to: 'cedar-house-kitchen' },
              refusal: null,
              repeat: false,
              content: { sliders: [], showcases: [] },
            },
          ],
          totals: {
            products: 0,
            sellers: 0,
            productsLinked: 14,
            spellings: 1,
            duplicatesClosed: 0,
            redirects: 1,
            content: { sliders: 0, showcases: 0, menuPages: 0 },
          },
          undoDays: 30,
        },
      };
    const target = own ? ref(2, 'Baraka Dates', 'active') : ref(1, 'Al Noor Foods', 'active');
    const names = own ? ['Al Noor Foods'] : ['Al-Noor Foods', 'AL NOOR FOODS.', 'Alnoor'];
    return {
      status: 200,
      body: {
        target,
        sources: names.slice(0, count).map((name, index) => ({
          ...ref(6 + index, name, 'active'),
          products: 11,
          sellers: 2,
          productsLinked: 0,
          spellings: index === 0 ? [name, 'AL-NOOR', 'Alnoor Foods Pty Ltd'] : [name],
          redirect: { from: own ? 'al-noor-foods' : `al-noor-foods-${index + 2}`, to: target.slug },
          refusal: null,
          repeat: false,
          content: {
            sliders: [{ id: id(61), name: 'Home slider' }],
            showcases: [{ id: id(62), name: 'Popular brands' }],
          },
        })),
        totals: {
          products: 11 * count,
          sellers: 2 + count,
          productsLinked: 0,
          spellings: 2 + count,
          duplicatesClosed: 1,
          redirects: count,
          content: { sliders: 1, showcases: 1, menuPages: 0 },
        },
        undoDays: 30,
      },
    };
  }
  // Brands upgrade 4.2: the live brands the proposal looks like.
  if (path.endsWith('/similar')) {
    const like = (n: number, name: string, over: object) => ({
      ...ref(n, name, 'active'),
      logoImageId: null,
      logoAlt: null,
      productCount: 36,
      similarity: 'close-spelling',
      lettersApart: 1,
      matchedAlias: null,
      ...over,
    });
    const items =
      state === 'none'
        ? []
        : [
            like(2, 'Saffron Road Food', { logoImageId: id(503) }),
            like(8, 'Saffron Mart', {
              productCount: 3,
              similarity: 'same-start',
              lettersApart: null,
            }),
          ];
    return { status: 200, body: { items, total: items.length } };
  }
  if (path.endsWith('/archive-impact'))
    return { status: 200, body: { brands: [], totals: { products: 14, sellers: 3 } } };
  if (method === 'POST' && path.endsWith('/bulk'))
    return {
      status: 200,
      body: {
        action: 'merge',
        counts: { done: state === 'many' ? 3 : 1, skipped: 0, failed: 0 },
        results: [],
        mergeIds: [id(801)],
        productsMoved: 11,
      },
    };
  if (method === 'POST' && path.endsWith('/restore'))
    return state === 'taken'
      ? {
          status: 409,
          body: {
            statusCode: 409,
            code: 'brand.alias-taken',
            details: { alias: 'Cedar Kitchen', brands: [ref(7, 'Cedar House Kitchen', 'active')] },
          },
        }
      : {
          status: 200,
          body: {
            brand: brand(3, 'Cedar Kitchen', 'active', 'LB'),
            spellingsBack: 2,
            unlinked: { products: 20, names: 14 },
          },
        };
  return null;
}
window.fetch = ((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  const method = init?.method ?? 'GET';
  // The brand page's refusals, for the shots of its error states.
  if (method === 'POST' && path === 'catalog/admin/brands/images')
    return Promise.resolve(
      new Response(JSON.stringify({ statusCode: 422, code: 'file.bad-shape' }), { status: 422 }),
    );
  if (method === 'PUT' && path.endsWith('/page'))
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
  // Brands upgrade 2.5: the previews, the merges, a merge and its Undo, Archive and Restore.
  const upgrade = upgradeAnswer(method, path, input);
  if (upgrade !== null)
    return Promise.resolve(new Response(JSON.stringify(upgrade.body), { status: upgrade.status }));
  let body: unknown = { code: 'not-found' };
  if (path === 'catalog/admin/unlinked-brand-names') {
    const ignored = input.includes('view=ignored');
    body = {
      items: unlinkedItems(ignored),
      total: unlinkedItems(ignored).length,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      openCount: 4,
      capped: false,
    };
  } else if (path.endsWith('/history'))
    // The brand page's History card (brands v2 phase 5).
    body = {
      items: [
        historyRow(6, 'edited', 'Sara Ahmadi', { changed: ['name', 'pictures'] }),
        historyRow(5, 'aliases-changed', 'Sara Ahmadi', {
          counts: { added: 2, removed: 1, productsLinked: 7 },
        }),
        historyRow(4, 'merged', null, {
          counts: { sourceCount: 2, productsMoved: 14, aliasesAdded: 2 },
        }),
        historyRow(3, 'approved', 'Omid Karimi', {
          status: { before: 'draft', after: 'active' },
          proposedBySeller: true,
        }),
        historyRow(2, 'proposed', null, { by: { kind: 'seller', displayName: null } }),
      ],
      next: id(9001),
    };
  else if (path === 'lists/admin/saved-filters') body = { items: [], canShare: false };
  else if (path === 'catalog/admin/brands' && input.includes('limit='))
    body = { items, nextAfterId: null };
  else if (path === 'catalog/admin/brands')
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
            queued(1, 'Al Noor Foods', 11, 'active', true),
            queued(2, 'Al-Noor Foods', 2),
            queued(3, 'AL NOOR FOODS.', 1, 'draft'),
          ],
        },
      ],
    };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

// `?lang=none`: the languages could not be read.
const languages = q.get('lang') === 'none' ? null : BRAND_LANGUAGES;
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
  texts: [
    {
      locale: 'fa',
      summary: 'تولیدکنندهٔ خانوادگی خرما، ارده و شیرینی از غرب سیدنی.',
      status: 'translated',
      sourceFingerprint: BRAND_TEXT_PARTS.sourceFingerprint,
      updatedAt: '2026-10-12T01:00:00.000Z',
    },
    {
      locale: 'ar',
      summary: 'شركة عائلية لصناعة التمور والحلويات في غرب سيدني.',
      status: 'needs-update',
      sourceFingerprint: 'b'.repeat(64),
      updatedAt: '2026-10-02T01:00:00.000Z',
    },
    {
      locale: 'fr',
      summary: 'Fabricant familial de dattes et de douceurs.',
      status: 'translated',
      sourceFingerprint: BRAND_TEXT_PARTS.sourceFingerprint,
      updatedAt: '2026-09-20T01:00:00.000Z',
    },
  ],
  headerFocus: { x: 70, y: 40 },
  archivedAliases: [],
  aliasProducts: [
    { alias: 'Al-Noor Foods', productCount: 31 },
    { alias: 'AL NOOR', productCount: 6 },
    { alias: 'Alnoor Foods Pty Ltd', productCount: 0 },
  ],
  unlinkedNames: ['Al.Noor', 'Al Noor-Foods', 'AlNoorFoods', 'Al/Noor'].map((name, index) => ({
    name,
    productCount: 9 - index,
  })),
  unbrandedProductCount: null,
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
  texts: [],
  archivedAliases: [],
  aliasProducts: [],
  unlinkedNames: [],
  unbrandedProductCount: 4,
  publishedProductCount: 0,
  sellerCount: 0,
  logo: null,
  header: null,
};
const archivedBrand = (n: number, name: string, extra: object) => ({
  ...proposal,
  ...brand(n, name, 'archived', 'AU', { approvedBy: id(900) }),
  proposedBySellerId: null,
  proposedBySellerName: null,
  unbrandedProductCount: null,
  ...extra,
});
const others: Readonly<Record<string, unknown>> = {
  'page-merged': archivedBrand(6, 'Al-Noor Foods', {
    mergedIntoId: id(1),
    mergedIntoName: 'Al Noor Foods',
  }),
  'page-archived': archivedBrand(3, 'Cedar Kitchen', {
    archivedAliases: ['Cedar Kitchens', 'CEDAR KTCHN'],
  }),
  'page-draft': proposal,
};
const brandPage =
  view === 'page-merged' ||
  view === 'page-archived' ||
  view === 'page' ||
  view === 'page-draft' ||
  view === 'page-new' ||
  view === 'page-readonly' ? (
    <BrandPage
      brand={
        (view === 'page' || view === 'page-readonly'
          ? detail
          : (others[view] ?? null)) as BrandDetail | null
      }
      canEdit={view !== 'page-readonly'}
      fromName={
        view === 'page-new' && q.has('from')
          ? { name: 'Zaytoon Farm', nameKey: 'zaytoonfarm' }
          : null
      }
      csrfToken="tok"
      zone="Australia/Brisbane"
      storefrontOrigin="https://shop.example"
      languages={languages}
      initialTab={q.get('pt')}
    />
  ) : null;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {brandPage ??
        (view === 'unlinked' ? (
          <UnlinkedView
            title={messages.brands.unlinked.title}
            canEdit
            csrfToken="tok"
            paging="pages"
            accountId={id(99)}
            marketId="AU"
          />
        ) : duplicatesPage ? (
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
            languages={languages}
          />
        ))}
    </main>
    <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
  </NextIntlClientProvider>,
);
