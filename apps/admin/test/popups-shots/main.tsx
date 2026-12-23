import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PreviewFrameOrigin } from '../../src/content/pages/page-preview.tsx';
import { PopupEditor } from '../../src/content/popups/popup-editor.tsx';
import { PopupsView } from '../../src/content/popups/popups-view.tsx';
import {
  popupOfferKey,
  type PopupDetail,
  type PopupOfferChoices,
  type PopupOfferRef,
  type PopupOfferView,
  type PopupRow,
  type PopupSummary,
  type PopupVersion,
  type PopupWhere,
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
  attention: n === 1 ? ['target-not-served'] : [],
});
// The list: a source that does not answer, an offer that ended and a store the site does not show.
const page = (
  scope: PopupWhere['scope'],
  names: string[] = [],
  includeSubcategories = false,
): PopupWhere => ({
  scope,
  scopeId: names.length === 0 ? null : '0190a000-0000-7000-8000-0000000000e1',
  includeSubcategories,
  names,
  state: 'ok',
});
const DAY = 86_400_000;
const days = (n: number) =>
  new Date(Math.floor(Date.now() / DAY) * DAY + n * DAY - 10 * 3_600_000).toISOString();
const listRow = (
  n: number,
  name: string,
  status: PopupSummary['status'],
  from: number,
  to: number,
  patch: Partial<PopupRow> = {},
): PopupRow => ({
  ...row(n, name, status, patch.format),
  startsAt: days(from),
  endsAt: days(to),
  attention: [],
  where: [page('home'), page('category')],
  devices: 'all',
  offer: null,
  views: { shown: 0, used: 0 },
  ...patch,
});
const listOffer = (offerText: string, label: string | null, patch: Partial<PopupOfferView> = {}) =>
  offerView(
    label === null
      ? { kind: 'first-order' }
      : { kind: 'promotion', id: '0190a000-0000-7000-8000-0000000000c1' },
    { offerText, label, ...patch },
  );
const LIST = (): PopupRow[] => [
  listRow(1, 'First order welcome', 'live', -22, 40, {
    offer: listOffer('$10 off', null),
    views: { shown: 4210, used: 286 },
  }),
  listRow(2, 'Free delivery weekend', 'scheduled', 4, 7, {
    format: 'top-bar',
    where: [page('all')],
  }),
  listRow(3, 'Eid specials', 'live', -22, 2, {
    where: [page('category', ['Meat', 'Lamb'], true)],
    offer: listOffer('15% off', 'Eid', { state: 'ended', endsAt: days(-3) }),
    views: { shown: 1980, used: 61 },
    attention: ['offer-ended', 'ends-soon'],
  }),
  listRow(4, 'Seller launch: Al-Noor', 'live', -3, 9, {
    where: [page('seller', ['Al-Noor'])],
    attention: ['target-not-served'],
  }),
  listRow(5, 'New year sale', 'draft', 8, 11, { where: [page('home')], priority: 80 }),
  listRow(6, 'Winter clearance', 'live', -12, 20, {
    devices: 'mobile',
    where: [{ ...page('category', ['Meat']), names: [], state: 'unknown' }],
    offer: listOffer('', null, { status: 'unavailable', state: 'unknown', offerText: null }),
    views: null,
  }),
  listRow(7, 'Ramadan 2026', 'paused', -30, 5, { views: { shown: 12, used: 0 } }),
];
// The overlaps the API answers for LIST in the first span (popup-calendar-flow.ts): the later start
// comes first, New year sale by its priority. A seller store and a paused popup meet nobody.
const CALENDAR = () => {
  const popups = LIST();
  const [welcome, delivery, eid, , newYear, winter] = popups as [
    PopupRow,
    PopupRow,
    PopupRow,
    PopupRow,
    PopupRow,
    PopupRow,
  ];
  const meet = (first: PopupRow, second: PopupRow, from: number, to: number, on: PopupRow) => ({
    first,
    second,
    startsAt: days(from),
    endsAt: days(to),
    pages: on.where,
  });
  return {
    popups,
    overlaps: [
      meet(winter, welcome, -3, 11, winter),
      meet(winter, eid, -3, 2, winter),
      meet(welcome, eid, -3, 2, eid),
      meet(delivery, winter, 4, 7, winter),
      meet(delivery, welcome, 4, 7, welcome),
      meet(newYear, welcome, 8, 11, newYear),
    ],
    moreOverlaps: false,
    complete: true,
  };
};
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
  offers: {},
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
// The Offer section: how each linked offer stands, named by the hash (`#offer-<name>`).
const offerView = (ref: PopupOfferRef, patch: Partial<PopupOfferView> = {}): PopupOfferView => ({
  ref,
  status: 'found',
  state: 'live',
  heldBy: null,
  label: 'Eid sale',
  startsAt: null,
  endsAt: '2027-01-05T13:59:00Z',
  timeZone: 'Australia/Brisbane',
  offerText: '20% off',
  terms: 'Up to $30 · Min. spend $50 · Ends 5 Jan 2027.',
  ...patch,
});
const promotion = (n: number): PopupOfferRef => ({
  kind: 'promotion',
  id: `0190a000-0000-7000-8000-0000000000c${n}`,
});
const FIRST_ORDER = offerView(
  { kind: 'first-order' },
  {
    state: 'held',
    heldBy: 'tax-ruling',
    label: null,
    endsAt: null,
    offerText: '$10 off',
    terms: 'First order only · Min. spend $35.',
  },
);
const PLATFORM = [
  offerView(promotion(1)),
  offerView(promotion(2), {
    label: 'Ramadan boxes',
    state: 'scheduled',
    startsAt: '2027-02-01T00:00:00Z',
    offerText: '$15 off',
  }),
  offerView(promotion(3), { label: 'Weekend trial', state: 'held', heldBy: 'test-mode' }),
];
const LINKED: Record<string, PopupOfferView> = {
  'offer-first-order': FIRST_ORDER,
  'offer-platform': PLATFORM[0]!,
  'offer-list': PLATFORM[0]!,
  'offer-approve': PLATFORM[0]!,
  'offer-failed': PLATFORM[0]!,
  'offer-special': offerView(
    { kind: 'product-special', productId: '0190a000-0000-7000-8000-0000000000d1' },
    { label: 'Lamb shoulder', offerText: '$12.50', terms: 'Lamb shoulder · Was $15.' },
  ),
  'offer-missing': offerView(promotion(9), {
    status: 'missing',
    state: 'ended',
    label: null,
    offerText: null,
    terms: null,
  }),
};
const LAMB = {
  productId: '0190a000-0000-7000-8000-0000000000d1',
  productCode: 'P-1042',
  name: 'Lamb shoulder',
  primaryImageId: null,
  status: 'published',
  offerCount: 2,
};
const withOffer = (base: PopupDetail, linked: PopupOfferView): PopupDetail => ({
  ...base,
  draft: { ...base.draft!, content: { ...base.draft!.content!, offer: linked.ref } },
  offers: { [popupOfferKey(linked.ref)]: linked },
  attention: linked.status === 'missing' ? ['offer-missing'] : [],
});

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
  if (path.endsWith('/popups/calendar')) {
    return Promise.resolve(new Response(JSON.stringify(CALENDAR()), { status: 200 }));
  }
  if (path.endsWith('/popups/offers')) {
    const off = view === 'offer-off';
    const choices: PopupOfferChoices = {
      promotions: off ? 'off' : 'on',
      firstOrder: FIRST_ORDER,
      platform: off ? [] : PLATFORM,
      more: false,
      chosen: LINKED[view] ?? null,
    };
    return Promise.resolve(
      new Response(JSON.stringify(choices), { status: view === 'offer-failed' ? 503 : 200 }),
    );
  }
  if (path.startsWith('catalog/')) {
    return Promise.resolve(
      new Response(JSON.stringify({ items: [LAMB], total: 1 }), { status: 200 }),
    );
  }
  const body = path.endsWith('/counts')
    ? { counts: { attention: 2, draft: 1, scheduled: 1, live: 4, paused: 1 } }
    : {
        items: LIST(),
        total: LIST().length,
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
                    : LINKED[view] !== undefined
                      ? withOffer(
                          detail(view === 'offer-approve' ? 'pending' : 'draft'),
                          LINKED[view],
                        )
                      : detail(view === 'draft' || view === 'offer-off' ? 'draft' : 'pending')
            }
            gates={gates}
            csrfToken="tok"
            zone="Australia/Brisbane"
            startReview={view === 'review' || view === 'offer-approve'}
          />
        )}
      </main>
    </PreviewFrameOrigin>
  </NextIntlClientProvider>,
);
