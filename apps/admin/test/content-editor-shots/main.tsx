import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageContent } from '../../src/content/pages/page-content.tsx';
import { NavigationEditor } from '../../src/content/navigation/navigation-editor.tsx';
import { PageSettings } from '../../src/content/pages/page-settings.tsx';
import { PageVersions } from '../../src/content/pages/page-versions.tsx';
import type { Section } from '../../src/content/pages/layout-types.ts';
import type { PageDetail, Placement } from '../../src/content/pages/page-types.ts';

const at = (
  id: string,
  module: string,
  config: Record<string, unknown>,
  enabled = true,
): Placement => ({
  id,
  module,
  enabled,
  config,
});

const noChanges = {
  sectionsAdded: 0,
  sectionsRemoved: 0,
  sectionsChanged: 0,
  modulesAdded: 0,
  modulesRemoved: 0,
  modulesChanged: 0,
  modulesSwitched: 0,
  modulesMoved: 0,
  settingsChanged: 0,
};
const landing: PageDetail = {
  id: 'p1',
  kind: 'dynamic',
  systemKey: null,
  slug: 'ramadan-specials',
  path: '/l/ramadan-specials',
  templateKey: 'campaign-landing',
  title: 'Ramadan specials',
  editLevel: 'full',
  status: 'published',
  hasDraft: true,
  publishedVersionNo: 2,
  publishedAt: '2026-11-01T01:00:00Z',
  updatedAt: '2026-11-02T01:00:00Z',
  seo: { title: 'Ramadan specials | MondaPac', description: 'Dates, meat and sweets for Ramadan.' },
  linked: { type: 'category', id: 'c1' },
  startsAt: '2026-11-20T00:00:00Z',
  endsAt: null,
  archivedRedirect: null,
  slots: [
    { key: 'hero', kind: 'modules', modules: ['banner'], min: 1, max: 1, width: 'full' },
    { key: 'benefits', kind: 'modules', modules: ['info-strip'], min: 0, max: 1, width: 'full' },
    {
      key: 'main',
      kind: 'modules',
      modules: ['product-shelf', 'banner', 'image-text', 'text-block'],
      min: 1,
      max: 8,
      width: 'full',
    },
    {
      key: 'bottom',
      kind: 'modules',
      modules: ['faq', 'text-block'],
      min: 0,
      max: 2,
      width: 'column',
    },
  ],
  draft: {
    versionNo: 3,
    updatedAt: '2026-11-02T01:00:00Z',
    settings: null,
    placements: {
      hero: [
        at('b1', 'banner', {
          title: 'Ramadan specials',
          subtitle: 'Everything for iftar',
          image: { ref: 'fruits', alt: 'A basket of fruit' },
          href: '/offers',
          ctaLabel: 'Shop now',
        }),
      ],
      benefits: [at('i1', 'info-strip', { items: [{ icon: 'delivery' }, { icon: 'tax' }] })],
      main: [
        at('s1', 'product-shelf', { title: 'Dates', source: { kind: 'specials' }, limit: 12 }),
        at('s2', 'product-shelf', { source: { kind: 'bestsellers' }, limit: 8 }, false),
        at('t1', 'text-block', {
          blocks: [{ type: 'heading', level: 2, text: 'Opening hours' }],
        }),
      ],
      bottom: [],
    },
  },
  published: null,
  blockedFields: [],
  versions: [
    {
      id: 'v1',
      versionNo: 1,
      state: 'retired',
      createdAt: '2026-10-01T01:00:00Z',
      publishedAt: '2026-10-02T01:00:00Z',
      name: null,
      by: { displayName: 'Omid' },
      hasSettings: false,
      baseline: true,
      changes: {
        counts: { ...noChanges, modulesAdded: 2 },
        total: 2,
        lines: [
          { kind: 'module-added', slot: 'hero', module: 'banner', name: null, fields: [] },
          { kind: 'module-added', slot: 'main', module: 'product-shelf', name: null, fields: [] },
        ],
      },
    },
    {
      id: 'v2',
      versionNo: 2,
      state: 'published',
      createdAt: '2026-11-01T00:00:00Z',
      publishedAt: '2026-11-01T01:00:00Z',
      name: 'Spring sale',
      by: { displayName: 'Omid' },
      hasSettings: true,
      baseline: false,
      changes: {
        counts: { ...noChanges, sectionsAdded: 1, modulesChanged: 1, settingsChanged: 2 },
        total: 3,
        lines: [
          { kind: 'section-added', slot: 'main', module: null, name: 'Picks', fields: [] },
          {
            kind: 'module-changed',
            slot: 'hero',
            module: 'banner',
            name: null,
            fields: ['title', 'image'],
          },
          {
            kind: 'settings-changed',
            slot: null,
            module: null,
            name: null,
            fields: ['slug', 'title'],
          },
        ],
      },
    },
    {
      id: 'v3',
      versionNo: 3,
      state: 'draft',
      createdAt: '2026-11-02T01:00:00Z',
      publishedAt: null,
      name: null,
      by: { displayName: 'Sara' },
      hasSettings: false,
      baseline: false,
      changes: {
        counts: { ...noChanges, modulesAdded: 1, modulesMoved: 1 },
        total: 2,
        lines: [
          { kind: 'module-added', slot: 'main', module: 'faq', name: null, fields: [] },
          { kind: 'module-moved', slot: 'main', module: 'product-shelf', name: null, fields: [] },
        ],
      },
    },
  ],
};

// Page editor 2.3: the landing page with a stored layout (the shape of layout-api.md).
const sec = (
  id: string,
  preset: Section['preset'],
  columns: string[][],
  over: Partial<Section> = {},
): Section => ({
  id,
  preset,
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
  columns: columns.map((modules) => ({ modules })),
  ...over,
});
const withRevision = (list: readonly Placement[]): Placement[] =>
  list.map((p) => ({ ...p, revision: 1 }));
const layoutLanding: PageDetail = {
  ...landing,
  slots: landing.slots.map((entry) =>
    entry.key === 'main' ? { ...entry, modules: [...entry.modules, 'showcase'] } : entry,
  ),
  draft: {
    ...landing.draft,
    placements: {
      hero: withRevision(landing.draft.placements.hero ?? []),
      benefits: withRevision(landing.draft.placements.benefits ?? []),
      main: withRevision([
        ...(landing.draft.placements.main ?? []),
        at('b2', 'banner', { title: 'Dates from Queensland', image: { ref: 'fruits', alt: '' } }),
      ]),
      bottom: [],
    },
    layout: {
      hero: [sec('h1', 'one', [['b1']], { width: 'full' })],
      benefits: [sec('i', 'one', [['i1']])],
      main: [
        sec('m1', 'two-thirds-one-third', [['s1', 's2'], ['b2']], {
          title: 'Deals and dates',
          background: 'tint',
          seeAll: { path: '/offers' },
        }),
        sec('m2', 'one', [['t1']], { width: 'narrow', showOn: 'phone' }),
        sec('m3', 'halves', [[], []]),
      ],
      bottom: [],
    },
    layoutStored: true,
    layoutRevision: 4,
  },
  layoutRules: {
    maxColumns: 4,
    widths: ['full', 'content', 'narrow'],
    maxSections: 20,
    maxModulesPerColumn: 3,
    maxModules: 40,
  },
};

const system: PageDetail = {
  ...landing,
  id: null,
  kind: 'system',
  systemKey: 'search',
  slug: null,
  path: '/search',
  templateKey: 'system.search',
  title: 'Search',
  editLevel: 'limited',
  status: 'default',
  hasDraft: false,
  publishedVersionNo: null,
  publishedAt: null,
  updatedAt: null,
  linked: null,
  startsAt: null,
  endsAt: null,
  slots: [
    { key: 'top', kind: 'modules', modules: ['banner'], min: 0, max: 1, width: 'full' },
    { key: 'results', kind: 'fixed', modules: [], min: 0, max: 0, width: 'full' },
    {
      key: 'no-results',
      kind: 'modules',
      modules: ['product-shelf', 'text-block'],
      min: 0,
      max: 2,
      width: 'full',
    },
  ],
  draft: {
    versionNo: null,
    updatedAt: null,
    settings: null,
    placements: {
      top: [],
      results: [],
      'no-results': [at('n1', 'product-shelf', { source: { kind: 'bestsellers' }, limit: 12 })],
    },
  },
};

const navigation: PageDetail = {
  ...system,
  systemKey: 'navigation',
  path: '/',
  templateKey: 'system.navigation',
  title: 'Navigation',
  editLevel: 'navigation',
  status: 'published',
  hasDraft: true,
  publishedVersionNo: 1,
  updatedAt: '2026-11-02T01:00:00Z',
  slots: [],
  draft: {
    versionNo: 2,
    updatedAt: '2026-11-02T01:00:00Z',
    settings: null,
    placements: {
      rail: [
        at('r1', 'nav-link', {
          label: 'Offers',
          icon: 'tax',
          target: { kind: 'path', path: '/offers' },
        }),
        at('r2', 'nav-link', { label: 'Meat', target: { kind: 'category', id: 'c1' } }, false),
        at('r3', 'nav-link', { label: 'Cart', target: { kind: 'system-page', key: 'cart' } }),
      ],
      'drawer-popular': [at('p1', 'nav-category', { categoryId: 'c2', label: 'Lamb cuts' })],
      'drawer-categories': [
        at('d1', 'nav-category', { categoryId: 'c1' }),
        at('d2', 'nav-category', { categoryId: 'c2' }),
      ],
    },
  },
  versions: [
    {
      id: 'v1',
      versionNo: 1,
      state: 'published',
      createdAt: '2026-10-01T01:00:00Z',
      publishedAt: '2026-10-02T01:00:00Z',
    },
    {
      id: 'v2',
      versionNo: 2,
      state: 'draft',
      createdAt: '2026-11-02T01:00:00Z',
      publishedAt: null,
    },
  ],
};

const catalogue = {
  templates: [{ key: 'campaign-landing', scope: 'dynamic', linkable: ['category'] }],
};
const tree = {
  defaultLocale: 'en-AU',
  categories: [
    { id: 'c1', status: 'active', depth: 0, names: [{ locale: 'en-AU', name: 'Meat' }] },
    { id: 'c2', status: 'active', depth: 1, names: [{ locale: 'en-AU', name: 'Lamb' }] },
  ],
};

const view = window.location.hash.slice(1);

// "Add module > Showcase" (page editor 0.3): a library of showcases and a page that holds some.
const lib = (
  n: number,
  name: string,
  status: string,
  layout: string,
  health: unknown,
  content = 'product',
) => ({
  id: `0190a000-0000-7000-8000-0000000001${n}0`,
  content,
  internalName: name,
  status,
  layout,
  health,
});
const library = [
  lib(1, 'Iftar favourites', 'live', 'carousel', { shown: 'source', reason: null, itemCount: 12 }),
  lib(2, 'Weekend deals', 'live', 'deal-band', { shown: 'source', reason: null, itemCount: 8 }),
  lib(3, 'Eid gifts', 'draft', 'grid', null),
  lib(4, 'Spring picks', 'paused', 'carousel', null),
  lib(5, 'Lunar New Year', 'scheduled', 'grid', null),
  lib(6, 'Dates and nuts', 'live', 'ranked-list', {
    shown: 'hidden',
    reason: 'too-few',
    itemCount: 0,
  }),
  lib(
    7,
    'Halal brands',
    'live',
    'tile-row',
    { shown: 'fallback', reason: null, itemCount: 5 },
    'category',
  ),
];
const scAt = (n: number, key: number) => at(`s${n}`, 'showcase', { showcaseId: library[key]!.id });
const scPage = (ids: number[], more = 0): PageDetail => ({
  ...landing,
  slots: landing.slots.map((entry) =>
    entry.key === 'main'
      ? { ...entry, modules: [...entry.modules, 'showcase'], max: 12 }
      : entry.key === 'benefits'
        ? { ...entry, modules: [...entry.modules, 'showcase'] }
        : entry,
  ),
  draft: {
    ...landing.draft,
    placements: {
      ...landing.draft.placements,
      main: [
        ...ids.map((key, n) => scAt(n, key)),
        ...Array.from({ length: more }, (_, n) =>
          at(`x${n}`, 'showcase', { showcaseId: `0190a000-0000-7000-8000-0000000009${n}0` }),
        ),
      ],
    },
  },
});

const refuse = (code: string, status: number, fields?: unknown) =>
  Promise.resolve(
    new Response(
      JSON.stringify({ code, ...(fields === undefined ? {} : { details: { fields } }) }),
      {
        status,
      },
    ),
  );
window.fetch = ((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (view.startsWith('sc-')) {
    if (init?.method !== undefined && init.method !== 'GET') {
      if (view === 'sc-add-error' && path.endsWith('/modules')) {
        return refuse('storefront.slot-full', 409);
      }
      if (view === 'sc-new-error' && path === 'storefront/admin/showcases') {
        return refuse('x', 500);
      }
      return Promise.resolve(new Response(JSON.stringify(scPage([0])), { status: 200 }));
    }
    if (path === 'storefront/admin/showcases') {
      if (view === 'sc-load-failed') return refuse('x', 500);
      return Promise.resolve(
        new Response(
          JSON.stringify({ items: view === 'sc-empty' ? [] : library, total: library.length }),
          {
            status: 200,
          },
        ),
      );
    }
  }
  if (init?.method !== undefined && init.method !== 'GET') {
    if (view === 'edit-errors') {
      return refuse('validation.failed', 400, [
        { path: 'config.title', code: 'required' },
        { path: 'config.href', code: 'format' },
      ]);
    }
    if (view === 'nav-errors') {
      return refuse('validation.failed', 400, [
        { path: 'slots.rail[0].config.label', code: 'length' },
        { path: 'slots.drawer-popular[0].config.categoryId', code: 'uuid' },
      ]);
    }
    if (view === 'nav-changed') return refuse('storefront.draft-changed', 409);
    if (view === 'content-stale') return refuse('storefront.placement-not-found', 404);
    if (view === 'versions-gone') return refuse('storefront.version-not-found', 404);
    if (view === 'publish-errors') {
      return refuse('validation.failed', 400, [{ path: 'slots.main', code: 'too-few-modules' }]);
    }
    if (view === 'publish-changed') return refuse('storefront.draft-changed', 409);
    if (view === 'settings-errors') {
      return refuse('validation.failed', 400, [
        { path: 'slug', code: 'reserved' },
        { path: 'seo.description', code: 'length' },
      ]);
    }
    if (view === 'ly-stale') return refuse('storefront.layout-changed', 409);
    return Promise.resolve(
      new Response(JSON.stringify(view.startsWith('ly') ? layoutLanding : landing), {
        status: 200,
      }),
    );
  }
  const body =
    path === 'storefront/admin/catalogue'
      ? catalogue
      : path === 'catalog/admin/categories'
        ? tree
        : path === 'storefront/admin/pages'
          ? { pages: [] }
          : { code: 'not-found' };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const zone = 'Australia/Brisbane';
const screen = view.startsWith('nav')
  ? 'nav'
  : view.startsWith('settings')
    ? 'settings'
    : view.startsWith('versions')
      ? 'versions'
      : 'content';
const admin = view.startsWith('publish') || view.startsWith('admin') || screen === 'versions';
const scDetail = !view.startsWith('sc-')
  ? null
  : view === 'sc-rows'
    ? scPage([0, 1, 2, 3, 4, 5, 6])
    : view === 'sc-full'
      ? scPage([0, 1], 6)
      : scPage([0]);
const detail = view.startsWith('ly')
  ? layoutLanding
  : scDetail !== null
    ? scDetail
    : view.endsWith('system')
      ? system
      : view === 'admin-nodraft'
        ? { ...landing, hasDraft: false }
        : view === 'versions-empty'
          ? { ...landing, versions: [] }
          : landing;
const canEdit = !view.includes('readonly');
const withPending: PageDetail =
  view === 'settings-pending'
    ? {
        ...landing,
        draft: {
          ...landing.draft,
          settings: {
            title: 'Ramadan and Eid specials',
            slug: 'ramadan-eid',
            seo: landing.seo,
            linked: landing.linked,
            startsAt: landing.startsAt,
            endsAt: '2026-12-20T00:00:00Z',
          },
        },
      }
    : detail;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {screen === 'nav' ? (
        <NavigationEditor
          page={
            view === 'nav-empty'
              ? {
                  ...navigation,
                  hasDraft: false,
                  draft: {
                    ...navigation.draft,
                    placements: { rail: [], 'drawer-popular': [], 'drawer-categories': [] },
                  },
                  versions: [],
                }
              : navigation
          }
          canEdit={view !== 'nav-readonly'}
          canApprove={view.startsWith('nav-approve') || view === 'nav-changed'}
          csrfToken="tok"
          zone={zone}
        />
      ) : screen === 'content' ? (
        <PageContent
          page={withPending}
          canEdit={canEdit}
          canPublish={admin}
          canArchive={admin}
          canConvert={view !== 'sc-readonly-create'}
          canReadShowcases={view.startsWith('sc-')}
          csrfToken="tok"
          zone={zone}
        />
      ) : screen === 'versions' ? (
        <PageVersions
          page={withPending}
          canEdit={canEdit}
          canPublish={admin}
          canArchive={admin}
          csrfToken="tok"
          zone={zone}
        />
      ) : (
        <PageSettings page={withPending} canEdit={canEdit} csrfToken="tok" zone={zone} />
      )}
    </main>
  </NextIntlClientProvider>,
);
