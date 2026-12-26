import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { withCampaigns } from '../campaign-dates-data.ts';
import { answerOf, uuid } from '../mega-menus-data.ts';
import { PreviewFrameOrigin } from '../../src/content/pages/page-preview.tsx';
import { PopupEditor } from '../../src/content/popups/popup-editor.tsx';
import { PopupNew } from '../../src/content/popups/popup-new.tsx';
import { PopupSettingsPanel } from '../../src/content/popups/popup-settings-panel.tsx';
import { PopupsView } from '../../src/content/popups/popups-view.tsx';
import {
  popupOfferKey,
  type PopupDetail,
  type PopupOfferChoices,
  type PopupOfferRef,
  type PopupOfferView,
  type PopupRow,
  type PopupOverlapItem,
  type PopupPage,
  type PopupSummary,
  type PopupVersion,
  type PopupWhere,
  type SignUpArt,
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
    attention: ['no-translation'],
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
  listRow(8, 'Guest sign-up', 'pending', 1, 9, {
    layout: 'sign-up',
    endsAt: '9999-12-31T00:00:00Z',
    noEnd: true,
    priority: 80,
    where: [page('home'), page('category'), page('product')],
  }),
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
        { scope: 'category', scopeId: null, includeSubcategories: false },
      ],
    },
    timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
    priority: 50,
    startsAt: '2026-12-05T00:00:00Z',
    endsAt: '2026-12-20T00:00:00Z',
    endsWithOffer: false,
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
  submittedBy: null,
  ownDraft: false,
  versions: [
    {
      endsAt: '2026-12-31T00:00:00Z',
      createdBy: { displayName: 'Sara' },
      id: 'v1',
      versionNo: 2,
      createdAt: '2026-12-03T00:00:00Z',
      approvedAt: null,
    },
  ],
});

/** An approved popup on the site, for the Performance card. */
const live = (): PopupDetail => {
  const approved = { ...version(), approvedAt: '2026-12-04T00:00:00Z' };
  return {
    ...detail('live'),
    draft: null,
    live: approved,
    submittedBy: null,
    ownDraft: false,
    versions: [
      {
        endsAt: '2026-12-31T00:00:00Z',
        createdBy: { displayName: 'Sara' },
        id: 'v1',
        versionNo: 2,
        createdAt: approved.createdAt,
        approvedAt: approved.approvedAt,
      },
    ],
  };
};
/** A waiting draft against its approved version, with the earlier versions (`#review`, `#own`, ...). */
const reviewed = (): PopupDetail => {
  const base = { ...detail('live'), pending: true, hasDraft: true };
  const approved = { ...version(), id: 'v3', versionNo: 3, approvedAt: '2026-12-02T00:00:00Z' };
  const draft = {
    ...approved,
    id: 'v4',
    versionNo: 4,
    approvedAt: null,
    content: { ...approved.content!, headline: 'Eid specials for the whole family', eyebrow: null },
    targeting: {
      ...approved.targeting!,
      pages: [
        { scope: 'home', scopeId: null, includeSubcategories: false },
        { scope: 'product', scopeId: LAMB.productId, includeSubcategories: false },
      ],
    },
    endsAt: '2026-12-31T13:59:00Z',
  } as PopupVersion;
  const row = (id: string, versionNo: number, name: string | null, approvedAt: string | null) => ({
    id,
    versionNo,
    endsAt: '2026-12-10T00:00:00Z',
    createdAt: `2026-12-0${versionNo}T03:20:00Z`,
    createdBy: { displayName: name },
    approvedAt,
  });
  return {
    ...base,
    draft,
    live: approved,
    submittedBy: { displayName: 'Sara Karimi' },
    ownDraft: view === 'own',
    versions: [
      row('v4', 4, 'Sara Karimi', null),
      row('v3', 3, 'Omar Haddad', '2026-12-04T01:00:00Z'),
      row('v2', 2, null, null),
      row('v1', 1, 'Sara Karimi', '2026-12-01T06:00:00Z'),
    ],
  };
};
/** A top bar whose text stands at the start of the line, with a number typed by hand. */
const topBar = (): PopupDetail => {
  const base = detail('draft');
  const draft = base.draft!;
  const content = { ...draft.content!, headline: '20% off lamb this week', eyebrow: null };
  return {
    ...base,
    format: 'top-bar',
    draft: { ...draft, format: 'top-bar', content: { ...content, alignment: 'start' } },
  };
};
/** An uploaded picture with another one for phones. */
const pictures = (): PopupDetail => {
  const base = detail('draft');
  const draft = base.draft!;
  const image = {
    ref: uuid(201),
    alt: 'Lamb roast with dates on an Eid table',
    decorative: false,
    phone: { ref: uuid(203) },
  };
  return { ...base, draft: { ...draft, content: { ...draft.content!, image } } };
};
/** One designed picture that is the whole popup, with an offer; waiting for approval with a phone one. */
const design = (waiting: boolean): PopupDetail => {
  const base = withOffer(detail(waiting ? 'pending' : 'draft'), PLATFORM[0]!);
  const picture = {
    desktop: { ref: uuid(201) },
    phone: waiting ? { ref: uuid(203) } : null,
    description: 'Eid Mubarak. Fresh lamb, dates and sweets.',
    linkPath: '/offers',
  };
  const none = { eyebrow: null, headline: null, body: null, ctaLabel: null, ctaPath: null };
  const content = { ...base.draft!.content!, ...none, layout: 'picture' as const, picture };
  return { ...base, draft: { ...base.draft!, content } };
};
/** A sign-up form for guests, without an end date, waiting for approval (guest sign-up PR 1.1). */
const signUp = (): PopupDetail => {
  const base = detail('pending');
  const draft = base.draft!;
  const end = { endsAt: '9999-12-31T00:00:00Z', noEnd: true };
  const none = { eyebrow: null, body: null, ctaLabel: null, ctaPath: null, dismissLabel: null };
  return {
    ...base,
    ...end,
    internalName: 'Guest sign-up',
    draft: {
      ...draft,
      ...end,
      internalName: 'Guest sign-up',
      priority: 80,
      content: {
        ...draft.content!,
        ...none,
        layout: 'sign-up',
        headline: 'Make your next shop easier',
        benefits: [
          'Keep your cart on all your devices',
          'Follow the stores you like',
          'Track orders and buy again quickly',
        ],
      },
      targeting: { ...draft.targeting!, audience: 'guests', holdoutPercent: 50 },
      timing: {
        trigger: 'page-number',
        pageNumber: 3,
        delaySeconds: 5,
        restDays: 14,
        maxViews: 3,
      },
    },
  };
};
/** Its designed picture in two languages, or one beside its text that has no words (PR 1.4). */
const signUpArt = (look: 'designed' | 'picture-text'): PopupDetail => {
  const base = signUp();
  const phone = { ref: uuid(203) };
  const main = { desktop: { ref: uuid(201) }, phone };
  const art: SignUpArt =
    look === 'designed'
      ? {
          ...main,
          description: 'Eid Mubarak. Fresh lamb, dates and sweets',
          byLanguage: {
            fa: {
              desktop: { ref: uuid(202) },
              phone: null,
              description: 'عید مبارک. گوشت تازه و خرما',
            },
          },
        }
      : { ...main, description: null, byLanguage: {} };
  return {
    ...base,
    signUpForms: true,
    draft: { ...base.draft!, content: { ...base.draft!.content!, look, art } },
  };
};
/** Its picture promises the first order discount, which waits for the GST ruling (PR 3.1). */
const signUpOffer = (live: boolean): PopupDetail => {
  const base = signUpArt('designed');
  const content = { ...base.draft!.content!, offer: { kind: 'first-order' as const } };
  const version = { ...base.draft!, content };
  return {
    ...base,
    offers: { 'first-order': FIRST_ORDER },
    ...(live
      ? {
          status: 'live' as const,
          pending: false,
          hasDraft: false,
          draft: null,
          live: version,
          attention: ['sign-up-without-offer'] as const,
          signUpOfferChanged: true,
        }
      : { draft: version }),
  };
};
/** The first page of the slide library, for the library window. */
const library = () => ({
  items: Array.from({ length: 9 }, (_, n) => ({
    imageId: uuid(200 + n),
    hasMobile: false,
    width: 1920,
    height: 720,
    createdAt: new Date(Date.parse('2026-12-22T03:00:00Z') - n * 40 * 3_600_000).toISOString(),
  })),
  nextBefore: uuid(208),
});
/** Aimed at the home page, two categories, a product, a store and a landing page, all picked by name; the button at one too. */
const where = (): PopupDetail => {
  const base = detail('draft');
  const draft = base.draft!;
  const page = (scope: PopupPage['scope'], scopeId: string | null, below = false): PopupPage => ({
    scope,
    scopeId,
    includeSubcategories: below,
  });
  return {
    ...base,
    draft: {
      ...draft,
      content: { ...draft.content!, ctaPath: '/c/lamb' },
      targeting: {
        ...draft.targeting!,
        pages: [
          page('home', null),
          page('category', uuid(6), true),
          page('category', uuid(3)),
          page('product', uuid(100)),
          page('seller', uuid(61)),
          page('landing', uuid(50)),
        ],
      },
    },
  };
};
/** An old draft aimed at a UUID, from before areas had codes. */
const unserved = (): PopupDetail => {
  const base = where();
  const pages: PopupPage[] = [{ scope: 'home', scopeId: null, includeSubcategories: false }];
  const targeting = { ...base.draft!.targeting!, areas: ['greater-brisbane', uuid(71)], pages };
  return { ...base, draft: { ...base.draft!, targeting }, attention: ['target-not-served'] };
};
/** 28 days of counts, ending yesterday. */
const stats = () => {
  const first = Date.now() - 28 * 86_400_000;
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

/** The Order card: the popups on the same pages, in buyers' order. */
const other = (n: number, patch: Partial<PopupOverlapItem>): PopupOverlapItem => ({
  id: row(n, '', 'live').id,
  internalName: 'First order welcome',
  status: 'live',
  priority: 50,
  devices: 'all',
  pages: [{ scope: 'home', scopeId: null, includeSubcategories: false, name: null }],
  startsAt: '2026-12-05T00:00:00Z',
  endsAt: '2026-12-12T00:00:00Z',
  before: 51,
  after: 50,
  ...patch,
});
const OTHERS = [
  other(1, { priority: 70, before: 71, after: 70 }),
  other(2, {
    internalName: 'Free delivery weekend',
    status: 'scheduled',
    priority: 40,
    before: 41,
    after: 40,
    devices: 'mobile',
    pages: [
      { scope: 'home', scopeId: null, includeSubcategories: false, name: null },
      { scope: 'category', scopeId: 'c', includeSubcategories: true, name: 'Meat & poultry' },
    ],
  }),
];
/** A live popup that ends with its offer, extended since the approval. */
const extended = (): PopupDetail => {
  const base = live();
  const offer = PLATFORM[0]!;
  const content = { ...base.live!.content!, offer: offer.ref };
  return {
    ...base,
    live: { ...base.live!, endsWithOffer: true, content },
    offers: { [popupOfferKey(offer.ref)]: offer },
    attention: ['offer-extended'],
  };
};

// The Translations window (`#translated`): Persian half done, Arabic not started.
const LANGUAGES = [
  {
    code: 'ar',
    englishName: 'Arabic',
    nativeName: 'العربية',
    direction: 'rtl',
    state: 'published',
  },
  { code: 'fa', englishName: 'Persian', nativeName: 'فارسی', direction: 'rtl', state: 'published' },
];
const PERSIAN: Readonly<Record<string, string>> = {
  eyebrow: 'عید مبارک',
  headline: 'ویژه‌های عید رسید',
};
const translated = (language: string) =>
  [
    ['eyebrow', 'Eid Mubarak'],
    ['headline', 'Eid specials are here'],
    ['body', 'Fresh lamb, dates and sweets, delivered to your door.'],
    ['button', 'Shop offers'],
    ['dismiss', 'Not now'],
  ].map(([part, english]) => {
    const text = language === 'fa' ? (PERSIAN[part!] ?? null) : null;
    return {
      key: `page.p-${row(3, '', 'live').id}.${part}`,
      english,
      status: text === null ? 'missing' : 'reviewed',
      text,
      version: text === null ? 0 : 1,
      sensitive: false,
    };
  });

const view = window.location.hash.slice(1);
const REVIEWED = ['review', 'own', 'versions'];
let links = 0;
window.fetch = withCampaigns(((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (path.startsWith('lists/')) {
    return Promise.resolve(
      new Response(JSON.stringify({ filters: [], items: [] }), { status: 200 }),
    );
  }
  if (path === 'storefront/admin/slide-images') {
    return Promise.resolve(new Response(JSON.stringify(library()), { status: 200 }));
  }
  if (path === 'engagement/admin/popup-stats') {
    return Promise.resolve(new Response(JSON.stringify(stats()), { status: 200 }));
  }
  if (path.endsWith('/overlaps')) {
    const items =
      view === 'order-top' ? [other(1, { priority: 100, before: null, after: 100 })] : OTHERS;
    const answer = { versionNo: 2, priority: 50, items: view === 'order-alone' ? [] : items };
    return Promise.resolve(
      new Response(JSON.stringify({ ...answer, complete: view !== 'order-alone' }), {
        status: 200,
      }),
    );
  }
  if (path === 'storefront/admin/popups/preview') {
    const url = `${window.location.origin}/popup-preview?token=t${(links += 1)}`;
    const { language } = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      language?: string;
    };
    const link = {
      url: language === undefined ? url : `${url}&language=${language}`,
      expiresAt: '2026-12-24T10:10:00Z',
      offer: view === 'translated' ? 'live' : 'hidden',
      languages: ['ar', 'fa'],
      translation: language === undefined ? null : language === 'fa' ? 'some' : 'none',
    };
    return Promise.resolve(new Response(JSON.stringify(link), { status: 201 }));
  }
  if (path === 'languages/admin/translation-list/languages') {
    return Promise.resolve(new Response(JSON.stringify({ languages: LANGUAGES }), { status: 200 }));
  }
  if (path === 'languages/admin/translations') {
    const rows = translated(new URLSearchParams(input.split('?')[1]).get('language') ?? '');
    return Promise.resolve(new Response(JSON.stringify({ rows }), { status: 200 }));
  }
  if (path.endsWith('/popups/calendar')) {
    return Promise.resolve(new Response(JSON.stringify(CALENDAR()), { status: 200 }));
  }
  if (path.endsWith('/popups/offers')) {
    const off = view === 'offer-off' || view === 'sign-up-promotions-off';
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
  const picked = view.startsWith('offer') ? null : answerOf(input.replace(/^\/api\//, ''));
  if (picked !== null) {
    return Promise.resolve(new Response(JSON.stringify(picked), { status: 200 }));
  }
  if (path === 'catalog/categories') {
    return Promise.resolve(new Response(JSON.stringify({ categories: [] }), { status: 200 }));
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
}) as typeof fetch);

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
        {view === 'settings' ? (
          <PopupSettingsPanel
            initial={{
              version: 3,
              changedAt: '2026-12-23T03:00:00Z',
              enabled: true,
              restDays: 2,
              holdWithCart: false,
            }}
            gates={gates}
            csrfToken="tok"
          />
        ) : view === 'list' || view === 'list-off' ? (
          <PopupsView
            permissionKeys={keys}
            csrfToken="tok"
            paging="pages"
            off={view === 'list-off'}
            accountId="acc"
            marketId="AU"
            zone="Australia/Brisbane"
          />
        ) : view === 'new' ? (
          <PopupNew gates={gates} csrfToken="tok" zone="Australia/Brisbane" />
        ) : (
          <PopupEditor
            popup={
              REVIEWED.includes(view)
                ? reviewed()
                : view.startsWith('sign-up-offer')
                  ? signUpOffer(view === 'sign-up-offer-live')
                  : view.startsWith('sign-up-art')
                    ? signUpArt(view.includes('plain') ? 'picture-text' : 'designed')
                    : view.startsWith('sign-up')
                      ? signUp()
                      : view === 'where'
                        ? where()
                        : view === 'pictures' || view === 'pictures-ready-only'
                          ? pictures()
                          : view === 'design' || view === 'design-review'
                            ? design(view === 'design-review')
                            : view === 'unserved'
                              ? unserved()
                              : view === 'top-bar'
                                ? topBar()
                                : view === 'extended'
                                  ? extended()
                                  : view === 'performance'
                                    ? live()
                                    : view === 'translated'
                                      ? { ...live(), attention: ['no-translation'] }
                                      : view === 'blocked'
                                        ? {
                                            ...detail('draft'),
                                            blockedFields: ['content.headline', 'content.ctaLabel'],
                                          }
                                        : LINKED[view] !== undefined
                                          ? withOffer(
                                              detail(
                                                view === 'offer-approve' ? 'pending' : 'draft',
                                              ),
                                              LINKED[view],
                                            )
                                          : detail(
                                              view === 'draft' ||
                                                view.startsWith('order') ||
                                                view === 'offer-off'
                                                ? 'draft'
                                                : 'pending',
                                            )
            }
            gates={gates}
            csrfToken="tok"
            zone="Australia/Brisbane"
            canTranslate
            canOpenCampaigns
            pictures={{
              marketId: 'AU',
              browse: view !== 'pictures-ready-only',
              upload: view !== 'pictures-ready-only',
            }}
            startReview={[
              'review',
              'own',
              'offer-approve',
              'design-review',
              'sign-up-review',
              'sign-up-art-review',
              'sign-up-offer-review',
              'sign-up-art-plain-review',
            ].includes(view)}
          />
        )}
      </main>
    </PreviewFrameOrigin>
  </NextIntlClientProvider>,
);
