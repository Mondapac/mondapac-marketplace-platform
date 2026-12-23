import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageContent } from '../../src/content/pages/page-content.tsx';
import type { Section } from '../../src/content/pages/layout-types.ts';
import type { PageDetail, Placement } from '../../src/content/pages/page-types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-000000000${100 + n}`;
const at = (n: number, module: string, config: Record<string, unknown>): Placement => ({
  id: id(n),
  module,
  enabled: true,
  config,
  revision: 1,
});
const one = (n: number, module: string): Section => ({
  id: id(50 + n),
  preset: 'one',
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
  columns: [{ modules: [module] }],
});
const promo = at(2, 'banner', { title: 'Weekend barbecue', image: { ref: 'meat', alt: 'Meat' } });
const sliderAt = (n: number, enabled = true): Placement => ({
  ...at(n, 'slider', { sliderId: id(n) }),
  enabled,
});
const placements = {
  top: [sliderAt(21), sliderAt(22), sliderAt(23), sliderAt(24, false)],
  categories: [at(1, 'category-circles', {})],
  main: [promo, at(3, 'product-shelf', { title: 'Best sellers', source: { kind: 'bestsellers' } })],
};
const layout = {
  top: [21, 22, 23, 24].map((n) => one(n, id(n))),
  categories: [one(1, id(1))],
  main: [one(2, id(2)), one(3, id(3))],
};
const slot = (key: string, modules: readonly string[], min: number, max: number) => ({
  key,
  kind: 'modules' as const,
  modules,
  min,
  max,
  width: 'full' as const,
});
const page: PageDetail = {
  id: id(0),
  kind: 'system',
  systemKey: 'home',
  slug: null,
  path: '/',
  templateKey: 'system.home',
  title: 'Home',
  editLevel: 'full',
  status: 'published',
  hasDraft: true,
  publishedVersionNo: 2,
  publishedAt: '2026-11-01T01:00:00Z',
  updatedAt: '2026-11-02T01:00:00Z',
  seo: {},
  linked: null,
  startsAt: null,
  endsAt: null,
  archivedRedirect: null,
  slots: [
    slot('top', ['banner', 'slider'], 0, 5),
    slot('categories', ['category-circles', 'showcase'], 0, 1),
    slot('main', ['product-shelf', 'showcase', 'banner', 'tiles'], 1, 12),
  ],
  draft: {
    versionNo: 3,
    updatedAt: '2026-11-02T01:00:00Z',
    settings: null,
    placements,
    layout,
    layoutStored: true,
    layoutRevision: 1,
  },
  layoutRules: {
    maxColumns: 4,
    widths: ['full', 'content', 'narrow'],
    maxSections: 20,
    maxModulesPerColumn: 3,
    maxModules: 40,
  },
  published: {
    versionNo: 2,
    placements: { ...placements, top: [sliderAt(21), sliderAt(22), sliderAt(24)] },
    layout,
  },
  blockedFields: [],
  versions: [],
};

const slider = (n: number, name: string, status: string, total: number, live: number) => ({
  id: id(n),
  name,
  view: 'hero',
  status,
  slides: { total, live },
});
const sliders = [
  slider(21, 'Home top', 'published', 6, 4),
  slider(22, 'Cook this week', 'changed', 5, 5),
  slider(23, 'Summer campaign', 'draft', 3, 0),
  slider(24, 'Dairy stores', 'published', 2, 2),
  slider(25, 'Eid gifts', 'paused', 4, 0),
  slider(26, 'New bakeries', 'published', 3, 3),
];
window.fetch = ((input: string) => {
  const { pathname } = new URL(input, 'http://x');
  const body = pathname.endsWith('/admin/sliders')
    ? { items: sliders }
    : pathname.endsWith('/slides/order')
      ? { maxActive: 8, slides: [] }
      : null;
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), { status: body === null ? 503 : 200 }),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageContent
        page={page}
        canEdit
        canPublish
        canReadSlides
        showcases={{ read: true, publish: true, sliders: true }}
        csrfToken="tok"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);
