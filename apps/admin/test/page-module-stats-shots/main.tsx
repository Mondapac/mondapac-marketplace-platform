import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageContent } from '../../src/content/pages/page-content.tsx';
import type { PageDetail, Placement } from '../../src/content/pages/page-types.ts';

const at = (id: string, module: string, config: Record<string, unknown>, enabled = true) =>
  ({ id, module, enabled, config }) satisfies Placement;
const HERO = '0190a000-0000-7000-8000-000000000101';
const DATES = '0190a000-0000-7000-8000-000000000102';
const SHELF = '0190a000-0000-7000-8000-000000000103';
const DRAFT_ONLY = '0190a000-0000-7000-8000-000000000104';
const FAQ = '0190a000-0000-7000-8000-000000000105';
const hero = at(HERO, 'banner', { title: 'Ramadan specials', image: { ref: 'r', alt: 'Dates' } });
const dates = at(DATES, 'banner', {
  title: 'Dates from Queensland',
  image: { ref: 'q', alt: 'Q' },
});
const shelf = at(SHELF, 'product-shelf', {
  title: 'Best sellers',
  source: { kind: 'bestsellers' },
});
const fresh = at(DRAFT_ONLY, 'text-block', {
  title: 'Delivery before Eid',
  body: 'Order by Friday.',
});
const faq = at(FAQ, 'faq', { items: [{ question: 'Delivery?', answer: 'Yes' }] });
const page = (published: boolean): PageDetail => ({
  id: '0190a000-0000-7000-8000-0000000000a1',
  kind: 'dynamic',
  systemKey: null,
  slug: 'ramadan-specials',
  path: '/l/ramadan-specials',
  templateKey: 'campaign-landing',
  title: 'Ramadan specials',
  editLevel: 'full',
  status: published ? 'published' : 'draft',
  hasDraft: true,
  publishedVersionNo: published ? 2 : null,
  publishedAt: published ? '2026-11-01T01:00:00Z' : null,
  updatedAt: '2026-11-02T01:00:00Z',
  seo: {},
  linked: null,
  startsAt: null,
  endsAt: null,
  archivedRedirect: null,
  slots: [
    { key: 'hero', kind: 'modules', modules: ['banner'], min: 1, max: 1, width: 'full' },
    {
      key: 'main',
      kind: 'modules',
      modules: ['banner', 'product-shelf', 'text-block'],
      min: 1,
      max: 8,
      width: 'full',
    },
    { key: 'bottom', kind: 'modules', modules: ['faq'], min: 0, max: 2, width: 'column' },
  ],
  draft: {
    versionNo: 3,
    updatedAt: '2026-11-02T01:00:00Z',
    settings: null,
    placements: { hero: [hero], main: [dates, shelf, fresh], bottom: [faq] },
  },
  published: published
    ? {
        versionNo: 2,
        placements: { hero: [hero], main: [dates, shelf], bottom: [faq] },
      }
    : null,
  blockedFields: [],
  versions: [],
});
const view = window.location.hash.slice(1);
const big = view.startsWith('big');
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  if (path !== 'engagement/admin/block-stats') {
    return Promise.resolve(new Response(JSON.stringify({ code: 'not-found' }), { status: 404 }));
  }
  if (view.startsWith('failed')) return Promise.resolve(new Response('{}', { status: 503 }));
  const blocks = big
    ? [
        { placementId: HERO, impressions: 1234567, clicks: 98765 },
        { placementId: DATES, impressions: 876543, clicks: 4321 },
        { placementId: SHELF, impressions: 2000000, clicks: 150000 },
      ]
    : [
        { placementId: HERO, impressions: 1234, clicks: 56 },
        { placementId: DATES, impressions: 210, clicks: 3 },
      ];
  return Promise.resolve(new Response(JSON.stringify({ blocks }), { status: 200 }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageContent
        page={page(!view.startsWith('draft'))}
        canEdit
        canReadStats={!view.startsWith('nokey')}
        csrfToken="tok"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);
