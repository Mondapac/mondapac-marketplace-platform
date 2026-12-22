import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ShowcaseBulkDialog } from '../../src/content/showcases/showcase-bulk-dialog.tsx';
import {
  ShowcaseCreateDialog,
  ShowcasePublishDialog,
} from '../../src/content/showcases/showcase-dialogs.tsx';
import type {
  ShowcaseDetail,
  ShowcaseSummary,
} from '../../src/content/showcases/showcase-types.ts';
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
  draft: { id: 'v1', versionNo: 3, updatedAt: '2026-12-22T01:00:00Z', publishedAt: null },
  live: null,
  checks: [
    { code: 'title-claims-percent', severity: 'block', path: 'config.title' },
    { code: 'ranked-without-fallback', severity: 'warn', path: 'config.fallback' },
    { code: 'time-left-without-end', severity: 'warn', path: 'config.card.timeLeft' },
  ],
  usedOn: [{ pageId: 'p1', state: 'draft' }],
};

const view = window.location.hash.slice(1);
window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (path.startsWith('lists/')) {
    return Promise.resolve(
      new Response(JSON.stringify({ filters: [], items: [] }), { status: 200 }),
    );
  }
  const body = path.endsWith('/counts')
    ? view === 'empty'
      ? { counts: { all: 0 } }
      : { counts: { all: 6, draft: 1, scheduled: 1, live: 2, paused: 1, ended: 1, archived: 0 } }
    : path.includes('/showcases/')
      ? detail
      : {
          items: view === 'empty' ? [] : items,
          total: view === 'empty' ? 0 : items.length,
          page: 1,
          pageSize: 25,
          paging: 'pages',
          hasNext: false,
        };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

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
      {view === 'publish' ? (
        <ShowcasePublishDialog
          showcase={{ id: detail.id, name: detail.internalName }}
          csrfToken="tok"
          onClose={noop}
          onDone={noop}
          onStale={noop}
        />
      ) : view === 'create' ? (
        <ShowcaseCreateDialog csrfToken="tok" onClose={noop} />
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
