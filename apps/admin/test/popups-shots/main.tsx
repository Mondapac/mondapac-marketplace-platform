import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PopupEditor } from '../../src/content/popups/popup-editor.tsx';
import { PopupsView } from '../../src/content/popups/popups-view.tsx';
import {
  popupOfferKey,
  type PopupDetail,
  type PopupOfferChoices,
  type PopupOfferRef,
  type PopupOfferView,
  type PopupSummary,
  type PopupVersion,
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
      pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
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
window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (path.startsWith('lists/')) {
    return Promise.resolve(
      new Response(JSON.stringify({ filters: [], items: [] }), { status: 200 }),
    );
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
              : view === 'blocked'
                ? { ...detail('draft'), blockedFields: ['content.headline', 'content.ctaLabel'] }
                : LINKED[view] !== undefined
                  ? withOffer(detail(view === 'offer-approve' ? 'pending' : 'draft'), LINKED[view])
                  : detail(view === 'draft' || view === 'offer-off' ? 'draft' : 'pending')
          }
          gates={gates}
          csrfToken="tok"
          zone="Australia/Brisbane"
          startReview={view === 'review' || view === 'offer-approve'}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
