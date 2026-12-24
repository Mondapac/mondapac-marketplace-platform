import { LinkButton, PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { NewPageFormView } from '../../src/content/pages/new-page-form.tsx';
import { PagesList } from '../../src/content/pages/pages-list.tsx';

const page = (patch: Record<string, unknown>) => ({
  id: null,
  kind: 'system',
  systemKey: 'home',
  slug: null,
  path: '/',
  templateKey: 'system.home',
  title: 'Home',
  editLevel: 'full',
  status: 'default',
  hasDraft: false,
  publishedVersionNo: null,
  publishedAt: null,
  updatedAt: null,
  ...patch,
});
const pages = [
  page({}),
  page({
    systemKey: 'offers',
    path: '/offers',
    title: 'Offers',
    templateKey: 'system.offers',
    status: 'published',
    hasDraft: true,
    publishedVersionNo: 3,
    publishedAt: '2026-11-08T01:00:00Z',
  }),
  page({
    systemKey: 'cart',
    path: '/cart',
    title: 'Cart',
    templateKey: 'system.cart',
    editLevel: 'limited',
  }),
  page({
    systemKey: 'checkout',
    path: '/checkout',
    title: 'Checkout',
    templateKey: 'system.locked',
    editLevel: 'locked',
  }),
  page({
    id: 'p1',
    kind: 'dynamic',
    systemKey: null,
    slug: 'ramadan-specials',
    path: '/l/ramadan-specials',
    templateKey: 'campaign-landing',
    title: 'Ramadan specials',
    status: 'published',
    publishedVersionNo: 2,
    publishedAt: '2026-11-01T01:00:00Z',
  }),
  page({
    id: 'p2',
    kind: 'dynamic',
    systemKey: null,
    slug: 'eid-hours',
    path: '/l/eid-hours',
    templateKey: 'info-page',
    title: 'Eid opening hours',
    status: 'draft',
    hasDraft: true,
  }),
  page({
    id: 'p3',
    kind: 'dynamic',
    systemKey: null,
    slug: 'summer-sale',
    path: '/l/summer-sale',
    templateKey: 'campaign-landing',
    title: 'Summer sale',
    status: 'scheduled',
    hasDraft: true,
    publishedVersionNo: 1,
    publishedAt: '2026-11-02T01:00:00Z',
  }),
  page({
    id: 'p4',
    kind: 'dynamic',
    systemKey: null,
    slug: 'halal-bakery',
    path: '/l/halal-bakery',
    templateKey: 'brand-page',
    title: 'Halal bakery',
    status: 'archived',
    publishedVersionNo: 1,
    publishedAt: '2026-10-01T01:00:00Z',
  }),
  page({ systemKey: 'navigation', path: '/', title: 'Navigation', editLevel: 'navigation' }),
];
const layouts = [
  {
    id: '0190a000-0000-7000-8000-0000000000a1',
    name: 'Brand look',
    templateKey: 'brand-page',
    moduleCount: 3,
    sectionCount: 2,
    createdAt: '2026-12-23T01:00:00Z',
  },
];
const catalogue = {
  arrangements: [
    { key: 'sale-campaign', templateKey: 'campaign-landing' },
    { key: 'season-event', templateKey: 'campaign-landing' },
    { key: 'brand-page', templateKey: 'brand-page' },
    { key: 'information', templateKey: 'info-page' },
  ],
  templates: [
    { key: 'campaign-landing', scope: 'dynamic', linkable: ['category', 'seller', 'product'] },
    { key: 'brand-page', scope: 'dynamic', linkable: ['seller', 'category'] },
    { key: 'product-spotlight', scope: 'dynamic', linkable: ['product'] },
    { key: 'info-page', scope: 'dynamic', linkable: [] },
  ],
};
const tree = {
  defaultLocale: 'en-AU',
  categories: [
    { id: 'c1', status: 'active', depth: 0, names: [{ locale: 'en-AU', name: 'Meat' }] },
    { id: 'c2', status: 'active', depth: 1, names: [{ locale: 'en-AU', name: 'Lamb' }] },
  ],
};
const view = window.location.hash.slice(1);
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (view === 'loading') return new Promise<Response>(() => undefined);
  if (view === 'failed') return Promise.resolve(new Response('{}', { status: 500 }));
  const listed = (view === 'empty' ? [] : pages).filter(
    (row) => row.editLevel !== 'navigation' && row.systemKey !== 'navigation',
  );
  const q = (url.searchParams.get('q') ?? '').toLowerCase();
  const kind = url.searchParams.get('kind');
  const tab = url.searchParams.get('view') ?? 'all';
  const matching = (withTab: boolean) =>
    listed.filter(
      (row) =>
        `${row.title} ${row.path}`.toLowerCase().includes(q) &&
        (kind === null || row.kind === kind) &&
        (!withTab || tab === 'all' || row.status === tab),
    );
  const body =
    path === 'storefront/admin/pages/list'
      ? {
          items: matching(true),
          total: matching(true).length,
          page: 1,
          pageSize: 25,
          paging: 'pages',
          hasNext: false,
        }
      : path === 'storefront/admin/pages/counts'
        ? {
            counts: Object.fromEntries(
              ['all', 'draft', 'scheduled', 'published', 'ended', 'archived', 'default'].map(
                (key) => [
                  key,
                  matching(false).filter((r) => key === 'all' || r.status === key).length,
                ],
              ),
            ),
          }
        : path === 'storefront/admin/page-layouts'
          ? { layouts }
          : path === 'storefront/admin/pages'
            ? { pages: view === 'empty' ? [] : pages }
            : path === 'storefront/admin/catalogue'
              ? catalogue
              : path === 'storefront/admin/page-layouts'
                ? {
                    layouts: [
                      {
                        id: 'l1',
                        name: 'Brand look',
                        templateKey: 'brand-page',
                        moduleCount: 5,
                        sectionCount: 3,
                        createdAt: '2026-12-01T00:00:00Z',
                      },
                    ],
                  }
                : path === 'catalog/admin/categories'
                  ? tree
                  : path === 'lists/admin/saved-filters'
                    ? { items: [], canShare: true }
                    : { code: 'not-found' };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const isNew = view.startsWith('new');
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {isNew ? (
        <NewPageFormView
          csrfToken="tok"
          zone="Australia/Brisbane"
          canManageLayouts
          copyFrom={view === 'new-copy' ? 'p1' : null}
        />
      ) : (
        <>
          <PageHeader title={messages.content.pages.title} className="mb-4" />
          <PagesList
            paging="pages"
            accountId="acc-1"
            marketId="AU"
            csrfToken="tok"
            zone="Australia/Brisbane"
            canEdit={view !== 'readonly'}
            canArchive={view !== 'readonly'}
            canCreate
            storefrontOrigin="https://www.example.test"
            heading={<LinkButton href="/content/pages/new">New page</LinkButton>}
          />
        </>
      )}
    </main>
  </NextIntlClientProvider>,
);
