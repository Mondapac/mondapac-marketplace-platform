import {
  CENTRE,
  type Slide,
  type SliderDocument,
  type SliderLimits,
  type SliderList,
  type SliderView,
} from '../src/content/sliders/slider-types.ts';
import { answerOf as sharedAnswerOf, uuid } from './mega-menus-data.ts';

// Sample sliders for the specs and the screenshots (test/sliders-shots).

export { uuid };

export const LIMITS: SliderLimits = {
  sliders: 100,
  name: 80,
  versions: 500,
  slides: 30,
  live: 8,
  liveCards: 12,
  minCards: 3,
  minCardsPerView: 2,
  maxCardsPerView: 6,
  title: 60,
  label: 40,
  headline: 60,
  text: 160,
  buttonLabel: 24,
  alt: 160,
  languages: 20,
  minSeconds: 5,
  maxSeconds: 10,
};
export const SLIDER = uuid(700);
export const PICTURE = uuid(200);
/** Slide ids by what the sample slide is there for. */
export const IDS = {
  live: uuid(601),
  scheduled: uuid(602),
  broken: uuid(603),
  picture: uuid(604),
  fresh: uuid(605),
} as const;

export const slideOf = (id: string, over: Partial<Slide> = {}): Slide => ({
  id,
  style: 'beside',
  textSide: 'start',
  background: 'soft',
  picture: null,
  label: null,
  headline: null,
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' },
  sponsored: false,
  ...over,
});

export const DOCUMENT: SliderDocument = {
  view: 'hero',
  display: {
    height: 'medium',
    indicator: 'dots',
    autoplay: 'desktop',
    seconds: 7,
    cardsPerView: 4,
    cardShape: 'square',
    title: null,
    seeAll: null,
  },
  fallbackSlideId: null,
  slides: [
    slideOf(IDS.live, {
      style: 'over',
      picture: { ref: PICTURE, alt: null, focus: CENTRE, phone: null, languages: [] },
      label: 'Weekend barbecue',
      headline: 'Lamb and beef, ready for the grill',
      text: 'From butchers near you, delivered on Saturday.',
      buttonLabel: 'Shop barbecue',
      target: { kind: 'category', id: uuid(6) },
    }),
    slideOf(IDS.scheduled, {
      picture: { ref: 'fruits', alt: null, focus: CENTRE, phone: null, languages: [] },
      headline: 'Boxing Day fruit boxes',
      buttonLabel: 'Shop fruit',
      target: { kind: 'seller', id: uuid(801) },
      when: {
        kind: 'dates',
        startsAt: '2030-12-25T14:00:00Z',
        endsAt: '2031-01-02T13:59:00Z',
      },
    }),
    slideOf(IDS.broken, {
      picture: { ref: 'cheese', alt: null, focus: CENTRE, phone: null, languages: [] },
      headline: 'Fresh from the dairy',
      background: 'brand',
      textSide: 'end',
      target: { kind: 'category', id: uuid(11) },
    }),
    slideOf(IDS.picture, {
      style: 'picture-only',
      picture: {
        ref: PICTURE,
        alt: 'Date Fest: date boxes from $12',
        focus: CENTRE,
        phone: null,
        languages: [],
      },
      target: { kind: 'brand', id: uuid(901) },
      sponsored: true,
    }),
  ],
};

export const viewOf = (over: Partial<SliderView> = {}): SliderView => ({
  id: SLIDER,
  name: 'Home top',
  status: 'changed',
  version: 7,
  hasDraftChanges: true,
  pausedAt: null,
  submitted: null,
  draft: {
    document: DOCUMENT,
    changedAt: '2026-12-23T01:00:00Z',
    changedBy: { displayName: 'John' },
  },
  published: { version: 5, document: DOCUMENT, publishedAt: '2026-12-22T01:00:00Z' },
  slides: {
    [IDS.live]: { on: true, link: 'live', site: 'live' },
    [IDS.scheduled]: { on: true, link: 'live', site: 'scheduled' },
    [IDS.broken]: { on: true, link: 'category-hidden', site: 'link-problem' },
    [IDS.picture]: { on: false, link: 'live', site: 'off' },
  },
  missing: [],
  blockedFields: [],
  versions: [
    {
      version: 5,
      publishedAt: '2026-12-22T01:00:00Z',
      publishedBy: { displayName: 'John' },
      restoredFrom: null,
      changes: { added: 1, removed: 0, changed: 2, reordered: true, display: true },
    },
    {
      version: 2,
      publishedAt: '2026-12-20T01:00:00Z',
      publishedBy: { displayName: null },
      restoredFrom: 1,
      changes: { added: 0, removed: 0, changed: 0, reordered: false, display: false },
    },
  ],
  choices: { limits: LIMITS },
  warnings: [],
  ...over,
});

export const LIST: SliderList = {
  items: (
    [
      ['Home top', 'changed', 4, 1],
      ['Summer campaign', 'published', 3, 3],
      ['Dairy stores', 'draft', 5, 0],
      ['Ramadan 2026', 'paused', 6, 0],
    ] as const
  ).map(([name, status, total, live], index) => ({
    id: uuid(700 + index),
    name,
    view: 'hero',
    status,
    version: 7 - index,
    publishedVersion: status === 'draft' ? null : 5,
    submitted: status === 'draft',
    slides: { total, live },
    warnings: status === 'changed' ? 2 : 0,
    updatedAt: '2026-12-23T01:00:00Z',
    updatedBy: { displayName: index === 2 ? null : 'John' },
    onPage: index < 2,
    nextChange:
      index === 0
        ? { at: '2026-12-26T08:00:00Z', starts: 1, ends: 0 }
        : index === 1
          ? { at: '2026-12-31T13:00:00Z', starts: 0, ends: 2 }
          : null,
  })),
  limits: { sliders: 100 },
};

/** Brisbane midnight 23 Dec 2026 and 30 days on (the Schedule page, PR 3.1). */
const DAY0 = Date.parse('2026-12-22T14:00:00Z');
const at = (days: number, hours = 0) =>
  new Date(DAY0 + (days * 24 + hours) * 3_600_000).toISOString().replace('.000Z', 'Z');
const evenings = Array.from({ length: 30 }, (_, day) => ({
  start: at(day, 18),
  end: at(day, 22),
}));
export const SCHEDULE = {
  from: at(0),
  to: at(30),
  timeZone: 'Australia/Brisbane',
  days: 30,
  sliders: [
    {
      id: uuid(700),
      name: 'Home top',
      view: 'hero',
      paused: false,
      onPage: true,
      hasFallback: true,
      slides: [
        {
          id: uuid(1),
          name: 'Iftar boxes, every evening',
          when: {
            kind: 'weekly',
            days: [1, 2, 3, 4, 5, 6, 7],
            from: '18:00',
            to: '22:00',
            startsAt: null,
            endsAt: null,
          },
          off: false,
          followsOffer: false,
          fallback: false,
          spans: evenings,
        },
        {
          id: uuid(2),
          name: 'Boxing Day fruit boxes',
          when: { kind: 'always' },
          off: false,
          followsOffer: false,
          fallback: false,
          spans: [{ start: at(3), end: at(5) }],
        },
        {
          id: uuid(3),
          name: 'New year dates',
          when: { kind: 'always' },
          off: false,
          followsOffer: false,
          fallback: false,
          spans: [{ start: at(8, 6), end: at(14) }],
        },
        {
          id: uuid(4),
          name: 'Welcome to Mondapac',
          when: { kind: 'always' },
          off: false,
          followsOffer: false,
          fallback: true,
          spans: [{ start: at(0), end: at(30) }],
        },
      ],
      gaps: [
        { start: at(0), end: at(0, 18) },
        { start: at(14, 22), end: at(15, 18) },
      ],
    },
    {
      id: uuid(701),
      name: 'Summer campaign',
      view: 'peek',
      paused: false,
      onPage: true,
      hasFallback: false,
      slides: [
        {
          id: uuid(5),
          name: 'Mangoes are here',
          when: { kind: 'always' },
          off: false,
          followsOffer: false,
          fallback: false,
          spans: [{ start: at(0), end: at(9, 8) }],
        },
        {
          id: uuid(6),
          name: 'First order discount',
          when: { kind: 'always' },
          off: false,
          followsOffer: true,
          fallback: false,
          spans: [],
        },
        {
          id: uuid(7),
          name: 'Cold drinks',
          when: { kind: 'always' },
          off: true,
          followsOffer: false,
          fallback: false,
          spans: [{ start: at(2), end: at(20) }],
        },
      ],
      gaps: [{ start: at(9, 8), end: at(30) }],
    },
    {
      id: uuid(703),
      name: 'Ramadan 2026',
      view: 'cards',
      paused: true,
      onPage: false,
      hasFallback: false,
      slides: [],
      gaps: [{ start: at(0), end: at(30) }],
    },
  ],
};

export const STORES = [
  ['Family Fruit Co', 'family-fruit', 'approved'],
  ['Corner Dairy', 'corner-dairy', 'suspended'],
].map(([storeName, slug, status], index) => ({
  sellerId: uuid(801 + index),
  storeName,
  slug,
  status,
}));
export const BRANDS = [
  { id: uuid(901), name: 'Date Fest', status: 'active', logoImageId: null, productCount: 3 },
  { id: uuid(902), name: 'Old Mill', status: 'archived', logoImageId: null, productCount: 1 },
];
export const LANGUAGES = [
  { code: 'ar', englishName: 'Arabic', state: 'published' },
  { code: 'fa', englishName: 'Persian', state: 'draft' },
  { code: 'tr', englishName: 'Turkish', state: 'turned-off' },
];

const page = <T>(items: readonly T[]) => ({ items, total: items.length, hasNext: false });

/** What the API answers to the reads of the editor, by path (and body for the Sellers list). */
export function answerOf(
  path: string,
  body?: { readonly ids?: string; readonly q?: string },
): unknown {
  if (path === 'sellers/admin/sellers/list') {
    const ids = body?.ids?.split(',');
    const q = (body?.q ?? '').toLowerCase();
    return page(
      STORES.filter((store) =>
        ids === undefined
          ? store.storeName!.toLowerCase().includes(q)
          : ids.includes(store.sellerId),
      ),
    );
  }
  if (path.startsWith('catalog/admin/brands?')) {
    const ids = new URLSearchParams(path.split('?')[1]).get('ids')?.split(',');
    return page(BRANDS.filter((brand) => ids === undefined || ids.includes(brand.id)));
  }
  if (path === 'languages/admin/translation-list/languages') return { languages: LANGUAGES };
  if (path === 'storefront/admin/sliders') return LIST;
  if (path === `storefront/admin/sliders/${SLIDER}/pages`) return { pages: [] };
  if (path.startsWith('storefront/admin/sliders/list')) {
    return { ...page(LIST.items), page: 1, pageSize: 25, paging: 'pages', view: 'all' };
  }
  if (path.startsWith('storefront/admin/sliders/counts')) {
    return { counts: { all: 4, live: 2, 'needs-attention': 1, draft: 1, paused: 1 } };
  }
  if (path === 'storefront/admin/sliders/schedule') return SCHEDULE;
  if (path === `storefront/admin/sliders/${uuid(701)}`) {
    return viewOf({ id: uuid(701), name: 'Summer campaign' });
  }
  return sharedAnswerOf(path);
}
