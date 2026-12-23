import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageEditorHeader } from '../../src/content/pages/page-editor-header.tsx';
import { ScheduleBanner } from '../../src/content/pages/schedule-banner.tsx';
import type { Section } from '../../src/content/pages/layout-types.ts';
import type { PageDetail, Placement } from '../../src/content/pages/page-types.ts';

const at = (id: string, module: string, config: Record<string, unknown>, enabled = true) =>
  ({ id, module, enabled, config }) satisfies Placement;
const IFTAR = '0190a000-0000-7000-8000-000000000110';
const EID = '0190a000-0000-7000-8000-000000000120';
const WEEKEND = '0190a000-0000-7000-8000-000000000130';
const hero = at('h1', 'banner', { title: 'Ramadan specials', image: { ref: 'r', alt: 'Dates' } });
const dates = at('b2', 'banner', { title: 'Dates from Queensland', image: { ref: 'q', alt: 'Q' } });
const shelf = at('s1', 'product-shelf', { title: 'Best sellers', source: { kind: 'bestsellers' } });
const faq = at('f1', 'faq', { items: [{ question: 'Delivery?', answer: 'Yes' }] });
const plain = (id: string): Section => ({
  id,
  preset: 'one',
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
  columns: [{ modules: [id] }],
});
const page: PageDetail = {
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
      modules: ['banner', 'showcase'],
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
    placements: {
      hero: [{ ...hero, config: { ...hero.config, title: 'Ramadan and Eid specials' } }],
      main: [
        at('c1', 'showcase', { showcaseId: IFTAR }),
        dates,
        at('c2', 'showcase', { showcaseId: EID }),
        at('c3', 'showcase', { showcaseId: WEEKEND }),
      ],
      bottom: [{ ...faq, enabled: false }],
    },
    // Page editor 2.1: Iftar favourites and the dates banner side by side in one section.
    layout: {
      hero: [plain('h1')],
      main: [
        { ...plain('m1'), preset: 'halves', columns: [{ modules: ['c1'] }, { modules: ['b2'] }] },
        plain('c2'),
        plain('c3'),
      ],
      bottom: [plain('f1')],
    },
    layoutStored: true,
    layoutRevision: 2,
  },
  published: {
    versionNo: 2,
    placements: {
      hero: [hero],
      main: [dates, shelf, at('c3', 'showcase', { showcaseId: WEEKEND })],
      bottom: [faq],
    },
  },
  blockedFields: [],
  versions: [],
};
const showcase = (id: string, name: string, status: string, draft: boolean, endsAt?: string) => ({
  id,
  content: 'product',
  internalName: name,
  status,
  hasDraft: draft,
  endsAt: endsAt ?? null,
  draft: draft
    ? {
        id: `${id.slice(0, -2)}ff`,
        versionNo: 1,
        updatedAt: '2026-11-02T00:30:00Z',
        publishedAt: null,
      }
    : null,
  live: null,
  checks: [],
  usedOn: [],
});
const details: Record<string, unknown> = {
  [IFTAR]: showcase(IFTAR, 'Iftar favourites', 'draft', true),
  [EID]: showcase(EID, 'Eid gifts', 'ended', false, '2026-12-02T03:00:00Z'),
  [WEEKEND]: showcase(WEEKEND, 'Weekend deals', 'live', true),
};
const view = window.location.hash.slice(1);
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
window.fetch = ((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (init?.method === 'POST') {
    if (view === 'refused') {
      return json(
        {
          code: 'storefront.page-showcase-refused',
          details: {
            showcase: {
              id: WEEKEND,
              name: 'Weekend deals',
              code: 'storefront.showcase-draft-changed',
            },
          },
        },
        409,
      );
    }
    return json(page);
  }
  const id = path.split('/').pop()!;
  return details[id] === undefined ? json({ code: 'not-found' }, 404) : json(details[id]);
}) as typeof fetch;

// Page editor 4.1: a page whose changed draft waits for its set time, with an automatic return.
const shown: PageDetail =
  view === 'waiting'
    ? {
        ...page,
        schedule: {
          id: '0190a000-0000-7000-8000-0000000001f1',
          state: 'scheduled',
          publishAt: '2026-12-24T23:00:00Z',
          revertAt: '2026-12-27T23:00:00Z',
          timeZone: 'Australia/Brisbane',
          publishAtLocal: '2026-12-25T09:00',
          revertAtLocal: '2026-12-28T09:00',
          versionNo: 3,
          draftChangedSince: true,
          showcaseIds: [IFTAR],
          createdAt: '2026-12-23T00:00:00Z',
        },
      }
    : page;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto flex max-w-7xl flex-col gap-4 p-4 md:p-6">
      {view === 'waiting' ? <ScheduleBanner page={shown} canCancel csrfToken="tok" /> : null}
      <PageEditorHeader
        page={shown}
        tab="content"
        zone="Australia/Brisbane"
        canEdit
        actions={{
          canPublish: true,
          canArchive: true,
          csrfToken: 'tok',
          showcases: { read: true, publish: view !== 'nokey' },
          starts: { copy: true, saveLayout: true },
        }}
      />
    </main>
  </NextIntlClientProvider>,
);
