import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageContent } from '../../src/content/pages/page-content.tsx';
import type { PageDetail, Placement } from '../../src/content/pages/page-types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-000000000${100 + n}`;
const at = (n: number, module: string, config: Record<string, unknown>): Placement => ({
  id: id(n),
  module,
  enabled: true,
  config,
  revision: 1,
});
const tile = (title: string, href: string, tone = 'tint') => ({
  title,
  image: { ref: 'meat', alt: title },
  tone,
  href,
});
const tiles = at(3, 'tiles', {
  view: 'row',
  items: [
    tile('Fresh lamb', '/c/lamb'),
    tile('Bakeries', '/c/bakery'),
    tile('Dates', '/c/dates', 'brand'),
    tile('Our partner', 'https://example.com/partner'),
  ],
});
const banner = at(2, 'banner', { title: 'Weekend barbecue', image: { ref: 'meat', alt: 'Meat' } });
const SLIDER = id(40);
const sliderModule = at(41, 'slider', { sliderId: SLIDER });
const slot = (key: string, modules: readonly string[], min: number, max: number) => ({
  key,
  kind: 'modules' as const,
  modules,
  min,
  max,
  width: 'full' as const,
});
const pageWith = (main: readonly Placement[]): PageDetail => ({
  id: id(0),
  kind: 'dynamic',
  systemKey: null,
  slug: 'eid',
  path: '/l/eid',
  templateKey: 'landing',
  title: 'Eid table',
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
  slots: [slot('main', ['banner', 'tiles', 'slider', 'showcase'], 1, 12)],
  draft: {
    versionNo: 3,
    updatedAt: '2026-11-02T01:00:00Z',
    settings: null,
    placements: { main },
  },
  published: { versionNo: 2, placements: { main: [banner, tiles] } },
  blockedFields: [],
  versions: [],
});

const slides = ['seller', 'category', 'category', null].map((kind, n) => ({
  id: id(60 + n),
  target: kind === null ? null : { kind, id: id(70 + n) },
}));
const mode = new URLSearchParams(globalThis.location.search).get('mode');
// A page that holds six sliders already: the row is kept.
const others = [1, 2, 3, 4, 5, 6].map((n) => at(80 + n, 'slider', { sliderId: id(80 + n) }));
let created = false;
const listed = () => [
  ...(mode === 'full'
    ? others.map((_, n) => ({
        id: id(81 + n),
        name: `Campaign ${n + 1}`,
        view: 'hero',
        status: 'published',
        slides: { total: 3, live: 3 },
      }))
    : []),
  ...(created
    ? [
        {
          id: SLIDER,
          name: 'Eid table: Tiles',
          view: 'cards',
          status: 'draft',
          slides: { total: 4, live: 0 },
        },
      ]
    : []),
];
window.fetch = ((input: string, init?: RequestInit) => {
  const { pathname } = new URL(input, 'http://x');
  const method = init?.method ?? 'GET';
  let body: unknown = null;
  if (pathname.endsWith('/admin/sliders') && method === 'POST') {
    if (mode !== 'fail') {
      created = true;
      body = { id: SLIDER, draft: { document: { view: 'cards', slides } } };
    }
  } else if (pathname.endsWith('/admin/sliders')) {
    body = { items: listed() };
  } else if (pathname.endsWith('/modules') && method === 'POST') {
    body = pageWith([banner, tiles, sliderModule]);
  } else if (pathname.endsWith('/order')) {
    body = pageWith([banner, sliderModule, tiles]);
  } else if (method === 'DELETE') {
    body = pageWith([banner, sliderModule]);
  }
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), { status: body === null ? 503 : 200 }),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageContent
        page={pageWith(mode === 'full' ? [banner, tiles, ...others] : [banner, tiles])}
        canEdit
        canPublish
        canReadSlides
        canConvertToSlider
        csrfToken="tok"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);
