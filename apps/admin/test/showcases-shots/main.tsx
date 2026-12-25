import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { withCampaigns } from '../campaign-dates-data.ts';
import { ShowcaseBulkDialog } from '../../src/content/showcases/showcase-bulk-dialog.tsx';
import {
  ShowcaseCreateDialog,
  ShowcasePublishDialog,
} from '../../src/content/showcases/showcase-dialogs.tsx';
import type {
  ShowcaseDetail,
  ShowcaseSummary,
} from '../../src/content/showcases/showcase-types.ts';
import { ShowcaseAddToPageDialog } from '../../src/content/showcases/showcase-add-to-page.tsx';
import { ConvertToShowcaseDialog } from '../../src/content/pages/convert-dialog.tsx';
import { ShowcaseEditor } from '../../src/content/showcases/showcase-editor.tsx';
import { ShowcasesView } from '../../src/content/showcases/showcases-view.tsx';

const row = (
  n: number,
  name: string,
  status: ShowcaseSummary['status'],
  layout: ShowcaseSummary['layout'] = 'carousel',
  pages: [number, number] = [1, 0],
): ShowcaseSummary => ({
  id: `0190a000-0000-7000-8000-00000000000${n}`,
  content: 'product',
  internalName: name,
  status,
  startsAt: status === 'scheduled' ? '2027-02-01T00:00:00Z' : null,
  endsAt: status === 'scheduled' ? '2027-02-18T00:00:00Z' : null,
  hasDraft: status === 'draft',
  updatedAt: '2026-12-20T02:00:00Z',
  layout,
  sourceKind: 'specials',
  publishedPages: pages[0],
  draftPages: pages[1],
});
const items = [
  row(1, 'Weekend deals', 'live', 'deal-band', [2, 0]),
  row(2, 'Best sellers this week', 'live', 'ranked-list'),
  row(3, 'Easter treats', 'paused', 'carousel'),
  row(4, 'Lunar New Year', 'scheduled', 'grid'),
  row(5, 'Winter fruit', 'draft', 'carousel', [0, 0]),
  row(6, 'Trending today', 'ended', 'ranked-list', [0, 0]),
];

const detail: ShowcaseDetail = {
  id: items[4]!.id,
  content: 'product',
  internalName: 'Winter fruit',
  status: 'draft',
  hasDraft: true,
  draft: {
    id: 'v1',
    versionNo: 3,
    updatedAt: '2026-12-22T01:00:00Z',
    publishedAt: null,
    config: null,
    items: { chosen: [], pinned: [], excluded: [] },
  },
  live: null,
  checks: [
    { code: 'title-claims-percent', severity: 'block', path: 'config.title' },
    { code: 'ranked-without-fallback', severity: 'warn', path: 'config.fallback' },
    { code: 'time-left-without-end', severity: 'warn', path: 'config.card.timeLeft' },
  ],
  usedOn: [
    {
      pageId: 'p1',
      path: '/',
      title: 'Home',
      slot: 'main',
      position: 1,
      state: 'draft',
      enabled: true,
    },
  ],
};

const editorConfig = {
  title: 'Weekend deals',
  subtitle: null,
  icon: 'gift' as const,
  showAll: { kind: 'auto' as const },
  source: { kind: 'specials' },
  filters: { specialsOnly: true, inStockOnly: true },
  order: 'source' as const,
  limit: 12,
  minimum: 4,
  perSellerLimit: 2,
  fallback: { source: { kind: 'new-arrivals' }, title: null },
  layout: 'carousel' as const,
  rows: null,
  colour: { preset: 'deal' as const },
  cardSize: 'regular' as const,
  card: {
    discountBadge: true,
    wasPrice: true,
    timeLeft: true,
    rating: true,
    sellerName: false,
    addToCart: true,
    fewLeft: true,
  },
  devices: 'all' as const,
};
const productId = (end: string) => `0190a000-0000-7000-8000-0000000000${end}`;
// The products the picker offers: photos (run.mjs draws them), one without, one nobody sells.
const pickable = (
  [
    ['d1', 'Medjool dates 500 g', 3, true],
    ['d2', 'Red lentils 1 kg', 2, true],
    [
      'd3',
      'Organic wildflower honey from the Adelaide Hills, raw and unfiltered, 1 kg jar',
      1,
      true,
    ],
    ['d4', 'Basmati rice 5 kg', 4, false],
    ['d5', 'Lamb cutlets 800 g', 0, true],
    ['d6', 'Olive oil extra virgin 1 L', 2, true],
    ['d7', 'Turkish apricots 250 g', 1, true],
    ['c1', 'Pistachios roasted 400 g', 2, true],
    ['c2', 'Saffron threads 1 g', 1, true],
  ] as const
).map(([end, name, offerCount, photo], n) => ({
  productId: productId(end),
  productCode: `P-10${n}`,
  name,
  primaryImageId: photo ? `photo-${n}` : null,
  status: 'published',
  offerCount,
}));
const editorDetail: ShowcaseDetail = {
  id: '0190a000-0000-7000-8000-000000000001',
  content: 'product',
  internalName: 'Weekend deals',
  status: 'draft',
  hasDraft: true,
  startsAt: null,
  endsAt: null,
  draft: {
    id: 'v1',
    versionNo: 2,
    updatedAt: '2026-12-22T01:00:00Z',
    publishedAt: null,
    config: editorConfig,
    items: {
      chosen: [],
      pinned: ['0190a000-0000-7000-8000-0000000000c1'],
      excluded: ['0190a000-0000-7000-8000-0000000000c2'],
    },
  },
  live: null,
  checks: [{ code: 'ranked-without-fallback', severity: 'warn', path: 'config.fallback' }],
  usedOn: [
    {
      pageId: 'p1',
      path: '/',
      title: 'Home',
      slot: 'main',
      position: 1,
      state: 'draft',
      enabled: true,
    },
  ],
};
const money = (cents: number) => ({ amount: String(cents), currency: 'AUD' });
const previewItems = [
  'Medjool dates 500 g',
  'Halal beef mince 1 kg',
  'Basmati rice 5 kg',
  'Zamzam water 10 L',
].map((name, index) => ({
  productId: `0190a000-0000-7000-8000-0000000000c${index + 1}`,
  name,
  sellerName: 'Brisbane Halal Meats',
  price: money(899 + index * 500),
  priceFrom: false,
  rank: null,
  special: { regularPrice: money(1199 + index * 500) },
}));
const pageSummary = {
  id: 'p1',
  kind: 'system',
  systemKey: 'home',
  slug: null,
  path: '/',
  templateKey: 'home',
  title: 'Home',
  editLevel: 'full',
  status: 'published',
  hasDraft: false,
  publishedVersionNo: 3,
  publishedAt: null,
  updatedAt: null,
};

const view = window.location.hash.slice(1);
window.fetch = withCampaigns(((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (view === 'editor-conflict' && init?.method === 'PUT' && path.includes('/showcases/')) {
    return Promise.resolve(
      new Response(JSON.stringify({ code: 'storefront.showcase-draft-changed' }), { status: 409 }),
    );
  }
  if (path.startsWith('lists/')) {
    return Promise.resolve(
      new Response(JSON.stringify({ filters: [], items: [] }), { status: 200 }),
    );
  }
  if (path === 'languages/admin/translation-list/languages') {
    const languages = [
      {
        code: 'fa',
        englishName: 'Persian',
        nativeName: 'فارسی',
        direction: 'rtl',
        state: 'published',
        percent: 40,
      },
      {
        code: 'ar',
        englishName: 'Arabic',
        nativeName: 'العربية',
        direction: 'rtl',
        state: 'published',
        percent: 0,
      },
    ];
    return Promise.resolve(new Response(JSON.stringify({ languages }), { status: 200 }));
  }
  if (path === 'languages/admin/translations') {
    const language = new URLSearchParams(input.split('?')[1]).get('language');
    const key = `showcase.${editorDetail.id}.title`;
    const rows =
      language === 'fa'
        ? [
            {
              key,
              english: 'Weekend deals',
              status: 'reviewed',
              text: 'پیشنهادهای آخر هفته',
              version: 2,
              sensitive: false,
            },
          ]
        : [
            {
              key,
              english: 'Weekend deals',
              status: 'missing',
              text: null,
              version: 0,
              sensitive: false,
            },
          ];
    return Promise.resolve(new Response(JSON.stringify({ rows }), { status: 200 }));
  }
  if (path === 'catalog/admin/brands') {
    const query = new URLSearchParams(input.split('?')[1]);
    const ids = query.get('ids')?.split(',');
    const items = [
      { id: 'b-1', name: 'Al Barakah', productCount: 14, logoImageId: 'photo-1' },
      { id: 'b-2', name: 'Sunrise Dates', productCount: 6, logoImageId: 'photo-2' },
      { id: 'b-3', name: 'Golden Harvest', productCount: 9, logoImageId: null },
      { id: 'b-4', name: 'Noor Foods', productCount: 0, logoImageId: 'photo-4' },
    ]
      .filter((row) => ids === undefined || ids.includes(row.id))
      .map((row) => ({ ...row, status: 'active' }));
    return Promise.resolve(
      new Response(JSON.stringify({ items, total: items.length }), { status: 200 }),
    );
  }
  if (path === 'catalog/admin/platform-products/category-picker') {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          locale: 'en-AU',
          choices: [
            { id: 'c-1', level: 3, name: 'Dates', path: ['Pantry', 'Dates'], status: 'active' },
            { id: 'c-2', level: 3, name: 'Rice', path: ['Pantry', 'Rice'], status: 'active' },
            {
              id: 'c-3',
              level: 3,
              name: 'Olive oil',
              path: ['Pantry', 'Olive oil'],
              status: 'hidden',
            },
          ],
        }),
        { status: 200 },
      ),
    );
  }
  if (path === 'search/admin/showcase-preview' && view.includes('brand')) {
    const tiles = [
      { id: 'b-1', name: 'Al Barakah' },
      { id: 'b-2', name: 'Sunrise Dates' },
      { id: 'b-3', name: 'Golden Harvest' },
      { id: 'b-4', name: 'Noor Foods' },
    ];
    return Promise.resolve(
      new Response(
        JSON.stringify({
          from: 'source',
          showcase: {
            title: 'Brands we love',
            subtitle: null,
            layout: 'tile-row',
            rows: null,
            ranked: false,
            items: [],
            tiles,
          },
        }),
        { status: 200 },
      ),
    );
  }
  if (path === 'search/admin/showcase-preview') {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          from: 'source',
          showcase: {
            title: 'Weekend deals',
            subtitle: null,
            layout: 'carousel',
            rows: null,
            ranked: false,
            items: previewItems,
          },
        }),
        { status: 200 },
      ),
    );
  }
  if (path === 'catalog/admin/products') {
    const query = new URLSearchParams(input.split('?')[1]);
    const ids = query.get('ids')?.split(',');
    const text = query.get('q')?.toLowerCase() ?? '';
    const items = pickable.filter((row) =>
      ids === undefined ? row.name.toLowerCase().includes(text) : ids.includes(row.productId),
    );
    return Promise.resolve(
      new Response(
        JSON.stringify({ items, total: ids === undefined && text === '' ? 134 : items.length }),
        { status: 200 },
      ),
    );
  }
  if (path === 'engagement/admin/showcase-stats') {
    if (view === 'list-failed') {
      return Promise.resolve(new Response(JSON.stringify({ code: 'internal' }), { status: 500 }));
    }
    // Views and clicks of the rows asked (showcases phase 5): made-up numbers per id.
    const ids = new URLSearchParams(input.split('?')[1]).get('ids')!.split(',');
    const showcases = ids.map((showcaseId, n) => ({
      showcaseId,
      // The draft editor shows a showcase buyers have not seen: zeros.
      impressions: n === 1 || view === 'editor' ? 0 : 18_420 - n * 2_315,
      clicks: n === 1 || view === 'editor' ? 0 : 612 - n * 71,
      cartAdds: n === 1 || view === 'editor' ? 0 : 96 - n * 11,
      fallbackImpressions: n === 1 || view === 'editor' ? 0 : 3_100 - n * 400,
      days: [],
    }));
    return Promise.resolve(
      new Response(JSON.stringify({ from: 'x', to: 'y', truncated: false, showcases }), {
        status: 200,
      }),
    );
  }
  if (path === 'storefront/admin/pages') {
    return Promise.resolve(new Response(JSON.stringify({ pages: [pageSummary] }), { status: 200 }));
  }
  if (path.startsWith('storefront/admin/pages/')) {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          ...pageSummary,
          slots:
            view === 'add-to-page-home' || view === 'add-to-page-full'
              ? [
                  {
                    key: 'categories',
                    kind: 'free',
                    modules: ['category-circles', 'showcase'],
                    min: 0,
                    max: 1,
                    width: 'full',
                  },
                  {
                    key: 'main',
                    kind: 'free',
                    modules: ['showcase'],
                    min: 0,
                    max: 1,
                    width: 'full',
                  },
                ]
              : [
                  {
                    key: 'main',
                    kind: 'free',
                    modules: ['showcase'],
                    min: 0,
                    max: 20,
                    width: 'full',
                  },
                ],
          draft: {
            versionNo: 1,
            placements:
              view === 'add-to-page-home'
                ? {
                    categories: [
                      { id: 'c1', module: 'category-circles', enabled: true, config: {} },
                    ],
                  }
                : view === 'add-to-page-full'
                  ? {
                      categories: [
                        { id: 'c1', module: 'category-circles', enabled: true, config: {} },
                      ],
                      main: [
                        {
                          id: 'm1',
                          module: 'showcase',
                          enabled: true,
                          config: { showcaseId: 'x' },
                        },
                      ],
                    }
                  : {},
            settings: null,
            updatedAt: null,
          },
        }),
        { status: 200 },
      ),
    );
  }
  const body = path.endsWith('/counts')
    ? view === 'empty'
      ? { counts: { all: 0 } }
      : { counts: { all: 6, draft: 1, scheduled: 1, live: 2, paused: 1, ended: 1, archived: 0 } }
    : path.includes('/showcases/')
      ? view === 'publish-tr'
        ? editorDetail
        : detail
      : {
          items: view === 'empty' ? [] : items,
          total: view === 'empty' ? 0 : items.length,
          page: 1,
          pageSize: 25,
          paging: 'pages',
          hasNext: false,
        };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch);

const keys = [
  'storefront.showcase.read',
  'storefront.showcase.edit',
  'storefront.showcase.pause',
  'storefront.showcase.publish',
];
const noop = () => undefined;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {view === 'publish-tr' ? (
        <ShowcasePublishDialog
          showcase={{ id: editorDetail.id, name: editorDetail.internalName }}
          csrfToken="tok"
          onClose={noop}
          onDone={noop}
          onStale={noop}
          canTranslate
        />
      ) : view === 'publish' ? (
        <ShowcasePublishDialog
          showcase={{ id: detail.id, name: detail.internalName }}
          csrfToken="tok"
          onClose={noop}
          onDone={noop}
          onStale={noop}
        />
      ) : view === 'create' ? (
        <ShowcaseCreateDialog csrfToken="tok" onClose={noop} />
      ) : view.startsWith('editor') ? (
        <ShowcaseEditor
          showcase={
            view === 'editor-live-repeat'
              ? {
                  ...editorDetail,
                  status: 'live',
                  startsAt: '2026-12-20T00:00:00Z',
                  endsAt: '2027-02-28T00:00:00Z',
                  // Saturday and Sunday evenings: between its hours on a weekday.
                  recurrence: { preset: 'custom', days: [6, 7], from: '17:00', to: '22:00' },
                  live: {
                    ...editorDetail.draft!,
                    id: 'v0',
                    versionNo: 1,
                    publishedAt: '2026-12-20T00:00:00Z',
                  },
                }
              : view === 'editor-live'
                ? {
                    ...editorDetail,
                    status: 'live',
                    startsAt: '2026-12-20T00:00:00Z',
                    live: {
                      ...editorDetail.draft!,
                      id: 'v0',
                      versionNo: 1,
                      publishedAt: '2026-12-20T00:00:00Z',
                    },
                  }
                : view === 'editor-brand' || view === 'editor-brand-preview'
                  ? {
                      ...editorDetail,
                      content: 'brand',
                      internalName: 'Brands we love',
                      draft: {
                        ...editorDetail.draft!,
                        config: {
                          ...editorDetail.draft!.config!,
                          title: 'Brands we love',
                          filters: null,
                          card: null,
                          fallback: null,
                          order: 'source',
                          layout: 'tile-row',
                          source: { kind: 'chosen' },
                        },
                        items: { chosen: ['b-1', 'b-2'], pinned: [], excluded: [] },
                      },
                      checks: [],
                    }
                  : view === 'editor-category'
                    ? {
                        ...editorDetail,
                        content: 'category',
                        internalName: 'Pantry categories',
                        draft: {
                          ...editorDetail.draft!,
                          config: {
                            ...editorDetail.draft!.config!,
                            title: 'Shop the pantry',
                            filters: null,
                            card: null,
                            fallback: null,
                            order: 'source',
                            layout: 'tile-row',
                            source: { kind: 'chosen' },
                            limit: 8,
                          },
                          items: { chosen: ['c-1', 'c-2'], pinned: [], excluded: [] },
                        },
                        checks: [],
                      }
                    : view === 'editor-products'
                      ? {
                          ...editorDetail,
                          draft: {
                            ...editorDetail.draft!,
                            config: {
                              ...editorDetail.draft!.config!,
                              source: { kind: 'chosen' },
                              limit: 2,
                              minimum: 1,
                              fallback: null,
                            },
                            items: {
                              chosen: [productId('d1'), productId('d3'), productId('d5')],
                              pinned: [],
                              excluded: [productId('c2')],
                            },
                          },
                          checks: [],
                        }
                      : view === 'editor-one-category'
                        ? {
                            ...editorDetail,
                            draft: {
                              ...editorDetail.draft!,
                              config: {
                                ...editorDetail.draft!.config!,
                                source: {
                                  kind: 'category',
                                  categoryId: 'c-3',
                                  includeSubcategories: true,
                                },
                              },
                            },
                            checks: [],
                          }
                        : view === 'editor-related' || view === 'editor-related-preview'
                          ? {
                              ...editorDetail,
                              internalName: 'More like this',
                              draft: {
                                ...editorDetail.draft!,
                                config: {
                                  ...editorDetail.draft!.config!,
                                  title: 'Similar products',
                                  source: { kind: 'similar' },
                                  hideWhenSoldOut: false,
                                  fallback: { source: { kind: 'same-seller' }, title: null },
                                },
                              },
                            }
                          : editorDetail
          }
          gates={{ edit: true, pause: true, publish: true }}
          canAddToPage
          canTranslate
          canOpenCampaigns
          csrfToken="tok"
          zone="Australia/Brisbane"
        />
      ) : view === 'add-to-page' || view === 'add-to-page-home' || view === 'add-to-page-full' ? (
        <ShowcaseAddToPageDialog
          showcase={{
            id: editorDetail.id,
            name: editorDetail.internalName,
            content: editorDetail.content,
          }}
          csrfToken="tok"
          onClose={noop}
        />
      ) : view === 'convert' || view === 'convert-strip' ? (
        <ConvertToShowcaseDialog
          page={
            {
              id: 'p1',
              title: 'Home',
              slots: [],
              draft: { versionNo: 1, placements: {}, settings: null, updatedAt: null },
            } as never
          }
          pageRef="p1"
          slot="main"
          placement={
            view === 'convert-strip'
              ? {
                  id: 's1',
                  module: 'category-circles',
                  enabled: true,
                  config: { categoryIds: ['c-1', 'c-2'] },
                }
              : { id: 's1', module: 'product-shelf', enabled: true, config: {} }
          }
          shelfName={view === 'convert-strip' ? 'Category circles' : 'Product shelf'}
          csrfToken="tok"
          command={{ run: noop, pending: false, problem: null, reset: noop } as never}
          onPage={noop}
          onClose={noop}
        />
      ) : view === 'bulk' ? (
        <ShowcaseBulkDialog
          kind="archive"
          showcases={items.slice(0, 3)}
          csrfToken="tok"
          onClose={noop}
          onFinished={noop}
        />
      ) : (
        <ShowcasesView
          permissionKeys={keys}
          csrfToken="tok"
          paging="pages"
          accountId="acc"
          marketId="AU"
          zone="Australia/Brisbane"
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
