import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PreviewFrameOrigin } from '../../src/content/pages/page-preview.tsx';
import { PopupEditor } from '../../src/content/popups/popup-editor.tsx';
import { PopupsView } from '../../src/content/popups/popups-view.tsx';
import type {
  PopupDetail,
  PopupSummary,
  PopupVersion,
} from '../../src/content/popups/popup-types.ts';

const row = (
  n: number,
  name: string,
  status: PopupSummary['status'],
  format: PopupSummary['format'] = 'modal',
): PopupSummary => ({
  id: `0190a000-0000-7000-8000-00000000000${n}`,
  format,
  internalName: name,
  status,
  startsAt: '2026-12-01T00:00:00Z',
  endsAt: '2026-12-31T00:00:00Z',
  priority: 50,
  hasDraft: status === 'draft' || status === 'pending',
  updatedAt: '2026-12-03T02:00:00Z',
});
const items = [
  row(1, 'First order 10% off', 'live'),
  row(2, 'Free delivery weekend', 'scheduled', 'top-bar'),
  row(3, 'Eid specials', 'pending'),
  row(4, 'Back to school', 'draft'),
  row(5, 'Winter clearance', 'paused', 'top-bar'),
  row(6, 'Ramadan 2026', 'ended'),
  row(7, 'Old welcome', 'archived'),
];
const version = (): PopupVersion =>
  ({
    id: 'v1',
    versionNo: 2,
    internalName: 'Eid specials',
    format: 'modal',
    content: {
      eyebrow: 'Eid Mubarak',
      headline: 'Eid specials are here',
      body: 'Fresh lamb, dates and sweets, delivered to your door.',
      ctaLabel: 'Shop offers',
      ctaPath: '/offers',
      dismissLabel: 'Not now',
      image: null,
    },
    targeting: {
      audience: 'everyone',
      devices: 'all',
      areas: [],
      pages: [
        { scope: 'home', scopeId: null, includeSubcategories: false },
        { scope: 'category', scopeId: null, includeSubcategories: true },
      ],
    },
    timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
    priority: 50,
    startsAt: '2026-12-05T00:00:00Z',
    endsAt: '2026-12-20T00:00:00Z',
    createdAt: '2026-12-03T00:00:00Z',
    approvedAt: null,
  }) as unknown as PopupVersion;
const detail = (status: PopupDetail['status']): PopupDetail => ({
  ...row(3, 'Eid specials', status),
  draft: version(),
  live: null,
  blockedFields: [],
  pending: status === 'pending',
  versions: [{ id: 'v1', versionNo: 2, createdAt: '2026-12-03T00:00:00Z', approvedAt: null }],
});

/** An approved popup on the site, for the Performance card. */
const live = (): PopupDetail => {
  const approved = { ...version(), approvedAt: '2026-12-04T00:00:00Z' };
  return {
    ...detail('live'),
    draft: null,
    live: approved,
    versions: [
      { id: 'v1', versionNo: 2, createdAt: approved.createdAt, approvedAt: approved.approvedAt },
    ],
  };
};
/** 28 days of counts, ending today. */
const stats = () => {
  const first = Date.now() - 27 * 86_400_000;
  const days = Array.from({ length: 28 }, (_, n) => {
    const shown = Math.round(1150 + n * 9 + 170 * Math.sin(n * 1.4));
    const used = Math.round(shown * (n < 14 ? 0.059 : 0.068));
    const closed = Math.round(shown * (n < 14 ? 0.64 : 0.6));
    const part = (share: number) => ({
      shown: Math.round(shown * share),
      used: Math.round(used * share),
      closed: Math.round(closed * share),
    });
    return {
      day: new Date(first + n * 86_400_000).toISOString().slice(0, 10),
      shown,
      used,
      closed,
      phone: part(0.59),
      desktop: part(0.41),
    };
  });
  return { from: '', to: '', popups: [{ popupId: row(3, '', 'live').id, days }] };
};

const view = window.location.hash.slice(1);
let links = 0;
window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (path.startsWith('lists/')) {
    return Promise.resolve(
      new Response(JSON.stringify({ filters: [], items: [] }), { status: 200 }),
    );
  }
  if (path === 'engagement/admin/popup-stats') {
    return Promise.resolve(new Response(JSON.stringify(stats()), { status: 200 }));
  }
  if (path === 'storefront/admin/popups/preview') {
    const url = `${window.location.origin}/popup-preview?token=t${(links += 1)}`;
    const link = { url, expiresAt: '2026-12-24T10:10:00Z', offer: 'hidden' };
    return Promise.resolve(new Response(JSON.stringify(link), { status: 201 }));
  }
  const body = path.endsWith('/counts')
    ? { counts: { draft: 1, pending: 1, scheduled: 1, live: 1, paused: 1, ended: 1, archived: 1 } }
    : {
        items,
        total: items.length,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
      };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const keys = [
  'storefront.popup.read',
  'storefront.popup.edit',
  'storefront.popup.pause',
  'storefront.popup.approve',
];
const gates = { edit: true, pause: true, approve: true };
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <PreviewFrameOrigin origin={window.location.origin}>
      <main className="mx-auto max-w-7xl p-4 md:p-6">
        {view === 'list' ? (
          <PopupsView
            permissionKeys={keys}
            csrfToken="tok"
            paging="pages"
            accountId="acc"
            marketId="AU"
            zone="Australia/Brisbane"
          />
        ) : (
          <PopupEditor
            popup={
              view === 'new'
                ? null
                : view === 'performance'
                  ? live()
                  : view === 'blocked'
                    ? {
                        ...detail('draft'),
                        blockedFields: ['content.headline', 'content.ctaLabel'],
                      }
                    : detail(view === 'draft' ? 'draft' : 'pending')
            }
            gates={gates}
            csrfToken="tok"
            zone="Australia/Brisbane"
            startReview={view === 'review'}
          />
        )}
      </main>
    </PreviewFrameOrigin>
  </NextIntlClientProvider>,
);
