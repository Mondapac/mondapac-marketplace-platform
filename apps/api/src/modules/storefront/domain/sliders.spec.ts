import { Temporal } from '@mondapac/shared-kernel';
import { SUPPORTED_LANGUAGE_CODES } from '../../languages';
import type { Problems } from './fields';
import { sliderLinkStatus, type SliderLinkFacts, type SliderTarget } from './slider-targets';
import {
  copyOfSlider,
  EMPTY_SLIDER,
  missingForSliderPublish,
  parseSlider,
  readStoredSlider,
  sameSlider,
  SLIDER_LIMITS,
  sliderChanges,
  sliderPictures,
  sliderTextsByPath,
  slideStatuses,
  tooManyLive,
  type SliderDocument,
} from './sliders';
import { publicSliderOf, type SliderSiteFacts } from './slider-public';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const IMAGE = uuid(0x51);
const NOW = Temporal.Instant.from('2026-12-23T00:00:00Z');
const days = (n: number) => NOW.add({ hours: 24 * n }).toString();

const slide = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  style: 'beside',
  textSide: 'start',
  background: 'plain',
  picture: null,
  label: null,
  headline: `Slide ${n}`,
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' },
  show: { device: 'all', categories: [], sellers: [] },
  sponsored: false,
  ...over,
});
const picture = (over: Record<string, unknown> = {}) => ({
  ref: IMAGE,
  alt: 'A table',
  focus: { x: 50, y: 50 },
  phone: null,
  languages: [],
  ...over,
});
const slider = (slides: unknown[], over: Record<string, unknown> = {}) => ({
  ...EMPTY_SLIDER,
  slides,
  ...over,
});
const parse = (raw: unknown): SliderDocument => {
  const problems: Problems = [];
  const parsed = parseSlider(problems, '', raw);
  expect(problems).toEqual([]);
  return parsed!;
};
const problemsOf = (raw: unknown) => {
  const problems: Problems = [];
  expect(parseSlider(problems, 'document', raw)).toBeNull();
  return problems.map(({ path, code }) => `${path}: ${code}`);
};
const dates = (startsAt: string | null, endsAt: string | null) => ({
  when: { kind: 'dates', startsAt, endsAt },
});

describe('the slider document', () => {
  it('keeps a full document as it was sent, and reads it back', () => {
    const full = slider(
      [
        slide(1, {
          style: 'over',
          textSide: 'end',
          background: 'brand',
          picture: picture({ languages: [{ language: 'fa', ref: 'family-table', alt: 'سفره' }] }),
          label: 'New',
          text: 'Fresh every day',
          buttonLabel: 'Shop',
          target: { kind: 'seller', id: uuid(9) },
          sponsored: true,
          ...dates('2026-12-24T00:00:00Z', null),
        }),
      ],
      { fallbackSlideId: uuid(1) },
    );
    expect(parse(full)).toEqual(full);
    expect(readStoredSlider(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it('takes a picture for every language of the registry, and no more than the limit', () => {
    const withLanguages = (codes: readonly string[]) =>
      slider([
        slide(1, {
          picture: picture({
            languages: codes.map((language) => ({ language, ref: IMAGE, alt: null })),
          }),
        }),
      ]);
    const all = withLanguages(SUPPORTED_LANGUAGE_CODES);
    expect(parse(all)).toEqual(all);
    const codes = Array.from(
      { length: SLIDER_LIMITS.languages + 1 },
      (_, n) => `x${String.fromCharCode(97 + n)}`,
    );
    expect(problemsOf(withLanguages(codes))).toHaveLength(1);
  });

  it('names every problem by its path', () => {
    expect(problemsOf(slider([slide(1, { headline: 'x'.repeat(61) })]))).toEqual([
      'document.slides[0].headline: length',
    ]);
    expect(problemsOf(slider([slide(1), slide(1)]))).toEqual(['document.slides[1].id: duplicate']);
    // The audit of the switch takes version 7 ids only, so another one is refused at the save.
    expect(
      problemsOf(slider([{ ...slide(1), id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }])),
    ).toEqual(['document.slides[0].id: format']);
    expect(problemsOf(slider([slide(1)], { fallbackSlideId: uuid(2) }))).toEqual([
      'document.fallbackSlideId: not-found',
    ]);
    expect(problemsOf(slider([slide(1, dates(days(2), days(1)))]))).toEqual([
      'document.slides[0].when.endsAt: before-start',
    ]);
    expect(problemsOf(slider([slide(1, dates(null, null))]))).toEqual([
      'document.slides[0].when: required',
    ]);
    expect(problemsOf(slider([slide(1, { text: '<b>Sale</b>' })]))).toEqual([
      'document.slides[0].text: markup',
    ]);
    expect(
      problemsOf(
        slider([
          slide(1, {
            picture: picture({
              languages: [
                { language: 'fa', ref: IMAGE, alt: null },
                { language: 'fa', ref: IMAGE, alt: null },
              ],
            }),
          }),
        ]),
      ),
    ).toEqual(['document.slides[0].picture.languages[1].language: duplicate']);
  });

  it.each([
    ['a missing key', slider([{ ...slide(1), sponsored: undefined }])],
    ['an unknown key', slider([slide(1, { html: '<b>' })])],
    ['another view', slider([], { view: 'cards' })],
    ['a fast rotation', slider([], { display: { ...EMPTY_SLIDER.display, seconds: 2 } })],
    [
      'an outside link',
      slider([slide(1, { target: { kind: 'external', url: 'https://x.y', newTab: true } })]),
    ],
    ['a typed path', slider([slide(1, { target: { kind: 'path', path: '/x', newTab: false } })])],
    ['a picture address', slider([slide(1, { picture: picture({ ref: 'https://x.y/a.jpg' }) })])],
    ['a colour value', slider([slide(1, { background: '#fff' })])],
    ['too many slides', slider(Array.from({ length: 31 }, (_, n) => slide(n + 1)))],
    ['no object', []],
  ])('refuses %s', (_name, raw) => {
    expect(problemsOf(raw).length).toBeGreaterThan(0);
    expect(readStoredSlider(raw)).toBeNull();
  });

  it('refuses a document over 64 KiB', () => {
    const wide = '😀';
    const heavy = slide(1, {
      text: wide.repeat(SLIDER_LIMITS.text),
      picture: picture({
        alt: wide.repeat(SLIDER_LIMITS.alt),
        languages: ['ar', 'fa', 'tr'].map((language) => ({
          language,
          ref: IMAGE,
          alt: wide.repeat(SLIDER_LIMITS.alt),
        })),
      }),
    });
    const slides = Array.from({ length: SLIDER_LIMITS.slides }, (_, n) => ({
      ...heavy,
      id: uuid(n + 1),
    }));
    expect(problemsOf(slider(slides))).toEqual(['document: size']);
  });

  it('writes the same instant in one form, so it is never a change', () => {
    const a = parse(slider([slide(1, dates('2026-12-24T10:00:00+10:00', null))]));
    const b = parse(slider([slide(1, dates('2026-12-24T00:00:00.000Z', null))]));
    expect(sameSlider(a, b)).toBe(true);
  });
});

describe("a picture's focus and phone picture (2.2)", () => {
  const PHONE = uuid(0x71);
  const withPicture = (over: Record<string, unknown>) =>
    slider([slide(1, { style: 'over', picture: picture(over) })]);

  it('keeps the focus and a phone picture of the library', () => {
    const full = withPicture({
      focus: { x: 0, y: 100 },
      phone: { ref: PHONE, focus: { x: 35, y: 20 } },
    });
    expect(parse(full)).toEqual(full);
    expect(sliderPictures(parse(full))).toEqual([
      { path: 'slides[0].picture.ref', ref: IMAGE },
      { path: 'slides[0].picture.phone.ref', ref: PHONE },
    ]);
  });

  it('refuses a focus outside the picture, a part of a percent and a ready-made phone picture', () => {
    expect(problemsOf(withPicture({ focus: { x: 101, y: -1 } }))).toEqual([
      'document.slides[0].picture.focus.x: range',
      'document.slides[0].picture.focus.y: range',
    ]);
    expect(problemsOf(withPicture({ focus: { x: 10.5, y: 3 } }))).toEqual([
      'document.slides[0].picture.focus.x: range',
    ]);
    expect(
      problemsOf(withPicture({ phone: { ref: 'family-table', focus: { x: 50, y: 50 } } })),
    ).toEqual(['document.slides[0].picture.phone.ref: format']);
    expect(problemsOf(withPicture({ phone: { ref: PHONE } }))).toEqual([
      'document.slides[0].picture.phone.focus: required',
    ]);
  });

  it('asks the editor for both keys, and reads a version stored before them with the centre', () => {
    const old = { ref: IMAGE, alt: 'A table', languages: [] };
    expect(problemsOf(slider([slide(1, { picture: old })]))).toEqual([
      'document.slides[0].picture.focus: required',
      'document.slides[0].picture.phone: required',
    ]);
    expect(readStoredSlider(slider([slide(1, { picture: old })]))?.slides[0]?.picture).toEqual({
      ...old,
      focus: { x: 50, y: 50 },
      phone: null,
    });
    // A wrong stored value is not mended: it is refused as always.
    expect(readStoredSlider(slider([slide(1, { picture: { ...old, focus: 'top' } })]))).toBeNull();
  });
});

describe('what a publish needs', () => {
  const missing = (...slides: unknown[]) =>
    missingForSliderPublish(parse(slider(slides))).map(({ path }) => path);

  it('names what each style lacks', () => {
    expect(missing()).toEqual(['slides']);
    expect(missing(slide(1))).toEqual([]);
    expect(missing(slide(1, { headline: null, style: 'over' }))).toEqual([
      'slides[0].picture',
      'slides[0].headline',
    ]);
    expect(missing(slide(1, { buttonLabel: 'Shop' }))).toEqual(['slides[0].target']);
  });

  it('asks a picture-only slide for a description in every language', () => {
    const only = (own: Record<string, unknown>) =>
      slide(1, { style: 'picture-only', headline: null, picture: picture(own) });
    expect(missing(only({}))).toEqual([]);
    expect(
      missing(only({ alt: null, languages: [{ language: 'fa', ref: IMAGE, alt: null }] })),
    ).toEqual(['slides[0].picture.alt', 'slides[0].picture.languages[0].alt']);
  });
});

describe('versions and copies', () => {
  it('counts what changed by slide', () => {
    const before = parse(slider([slide(1), slide(2), slide(3)]));
    const after = parse(
      slider([slide(3), slide(1, { headline: 'New' }), slide(4)], {
        display: { ...EMPTY_SLIDER.display, height: 'low' },
      }),
    );
    expect(sliderChanges(before, after)).toEqual({
      added: 1,
      removed: 1,
      changed: 1,
      reordered: true,
      display: true,
    });
  });

  it('gives a copy new slide ids and moves the fallback with them', () => {
    let n = 100;
    const source = parse(slider([slide(1), slide(2)], { fallbackSlideId: uuid(2) }));
    const copy = copyOfSlider(source, () => uuid(++n));
    expect(copy.slides.map((entry) => entry.id)).toEqual([uuid(101), uuid(102)]);
    expect(copy.fallbackSlideId).toBe(uuid(102));
    expect(copy.slides[0]!.headline).toBe('Slide 1');
  });

  it('walks every picture and text with its path', () => {
    const document = parse(
      slider([
        slide(1, { picture: picture({ languages: [{ language: 'fa', ref: 'k', alt: 'ب' }] }) }),
      ]),
    );
    expect(sliderPictures(document)).toEqual([
      { path: 'slides[0].picture.ref', ref: IMAGE },
      { path: 'slides[0].picture.languages[0].ref', ref: 'k' },
    ]);
    expect(sliderTextsByPath(document)).toMatchObject({
      'slides[0].headline': 'Slide 1',
      'slides[0].picture.alt': 'A table',
      'slides[0].picture.languages[0].alt': 'ب',
    });
  });
});

describe('what is on the site', () => {
  const target = { kind: 'product', id: uuid(0xb1) };
  const document = parse(
    slider(
      [
        slide(1),
        slide(2, dates(days(1), null)),
        slide(3, dates(null, days(0))),
        slide(4),
        slide(5, { target }),
        slide(6, { target }),
        slide(7),
      ],
      { fallbackSlideId: uuid(7) },
    ),
  );
  const links = new Map([
    [uuid(5), 'product-not-live' as const],
    [uuid(6), 'unknown' as const],
  ]);

  it('says what each slide does now', () => {
    expect([...slideStatuses(document, new Set([uuid(4)]), links, NOW).values()]).toEqual([
      'live',
      'scheduled',
      'ended',
      'off',
      'link-problem',
      'unknown',
      'standby',
    ]);
  });

  it('shows the fallback only while no other slide is live', () => {
    const off = new Set([uuid(1), uuid(4)]);
    expect(slideStatuses(document, off, links, NOW).get(uuid(7))).toBe('live');
  });

  it('treats an unanswered link as unknown, never as live', () => {
    expect(slideStatuses(document, new Set(), new Map(), NOW).get(uuid(5))).toBe('unknown');
  });

  it('counts the slides of every moment, now and later', () => {
    const many = (count: number, over: (n: number) => Record<string, unknown> = () => ({})) =>
      Array.from({ length: count }, (_, n) => slide(n + 1, over(n)));
    const none = new Set<string>();
    const over = (raw: unknown[], off = none, own = {}) =>
      tooManyLive(parse(slider(raw, own)), off, NOW);
    expect(over(many(8))).toBe(false);
    expect(over(many(9))).toBe(true);
    // One that is off, ended, or the fallback is not counted.
    expect(over(many(9), new Set([uuid(1)]))).toBe(false);
    expect(over(many(9, (n) => (n === 0 ? dates(null, days(-1)) : {})))).toBe(false);
    expect(over(many(9), none, { fallbackSlideId: uuid(1) })).toBe(false);
    // The ninth starts when the first ends, or a day before that.
    const relay = (start: number) => [
      slide(1, dates(null, days(5))),
      ...many(8).slice(1),
      slide(9, dates(days(start), null)),
    ];
    expect(over(relay(5))).toBe(false);
    expect(over(relay(4))).toBe(true);
  });
});

describe('the live rule of a slide link', () => {
  const facts: SliderLinkFacts = {
    publishedInfoPages: new Set(),
    liveLandingPages: new Set(),
    categories: new Map(),
    products: new Set(),
    sellers: new Set([uuid(1)]),
    brands: new Set([uuid(2)]),
  };
  const to = (kind: 'seller' | 'brand' | 'product', n: number) =>
    ({ kind, id: uuid(n) }) as SliderTarget;

  it('asks sellers and brands by their own facts and the rest by the shared rule', () => {
    expect(sliderLinkStatus(to('seller', 1), facts)).toBe('live');
    expect(sliderLinkStatus(to('seller', 2), facts)).toBe('seller-not-live');
    expect(sliderLinkStatus(to('brand', 2), facts)).toBe('live');
    expect(sliderLinkStatus(to('brand', 1), facts)).toBe('brand-not-live');
    expect(sliderLinkStatus(to('product', 1), facts)).toBe('product-not-live');
  });

  it('is unknown while the owner does not answer', () => {
    const silent = { ...facts, sellers: null, brands: null, products: null };
    for (const kind of ['seller', 'brand', 'product'] as const) {
      expect(sliderLinkStatus(to(kind, 1), silent)).toBe('unknown');
    }
  });
});

describe('the Peek and Cards views (PR 2.1)', () => {
  const display = (over: Record<string, unknown>) => ({ ...EMPTY_SLIDER.display, ...over });
  const cards = (count: number, over: Record<string, unknown> = {}) =>
    slider(
      Array.from({ length: count }, (_, n) => slide(n + 1)),
      { view: 'cards', display: display({ autoplay: 'off' }), ...over },
    );

  it('keeps the settings of a row: cards per view, picture shape, title and See all', () => {
    const seeAll = { kind: 'category', id: uuid(0xc1) };
    const document = parse(
      cards(3, {
        display: display({
          autoplay: 'off',
          cardsPerView: 6,
          cardShape: 'round',
          title: 'Cook something this week',
          seeAll,
        }),
      }),
    );
    expect(document.display).toMatchObject({ cardsPerView: 6, cardShape: 'round', seeAll });
    expect(readStoredSlider(JSON.parse(JSON.stringify(document)))).toEqual(document);
    expect(sliderTextsByPath(document)['display.title']).toBe('Cook something this week');
  });

  it('refuses what a view does not offer', () => {
    expect(problemsOf(slider([], { view: 'peek', display: display({ height: 'high' }) }))).toEqual([
      'document.display.height: not-for-view',
      'document.display.autoplay: not-for-view',
    ]);
    expect(problemsOf(cards(3, { display: display({ autoplay: 'desktop' }) }))).toEqual([
      'document.display.autoplay: not-for-view',
    ]);
    expect(
      problemsOf(cards(3, { display: display({ autoplay: 'off', cardsPerView: 7 }) })),
    ).toEqual(['document.display.cardsPerView: range']);
    expect(problemsOf(slider([], { view: 'carousel' }))).toEqual(['document.view: enum']);
  });

  it('reads a version stored before PR 2.1 with the new settings at their defaults', () => {
    const { cardsPerView, cardShape, title, seeAll, ...old } = EMPTY_SLIDER.display;
    const stored = { ...EMPTY_SLIDER, slides: [slide(1)], display: old };
    expect(readStoredSlider(stored)?.display).toEqual(EMPTY_SLIDER.display);
    expect([cardsPerView, cardShape, title, seeAll]).toEqual([4, 'square', null, null]);
    // What the editor sends must hold every key.
    expect(problemsOf(stored)).toEqual(
      expect.arrayContaining(['document.display.cardsPerView: required']),
    );
  });

  it('asks a Cards slider for three cards besides the fallback before a publish', () => {
    const codes = (raw: unknown) =>
      missingForSliderPublish(parse(raw)).map(({ path, code }) => `${path}: ${code}`);
    expect(codes(cards(2))).toEqual(['slides: too-few']);
    expect(codes(cards(3, { fallbackSlideId: uuid(3) }))).toEqual(['slides: too-few']);
    expect(codes(cards(3))).toEqual([]);
  });

  it('allows twelve cards on the site at one moment, a Peek eight', () => {
    expect(tooManyLive(parse(cards(12)), new Set(), NOW)).toBe(false);
    expect(tooManyLive(parse(cards(13)), new Set(), NOW)).toBe(true);
    const peek = (count: number) =>
      parse(
        slider(
          Array.from({ length: count }, (_, n) => slide(n + 1)),
          { view: 'peek', display: display({ autoplay: 'off' }) },
        ),
      );
    expect(tooManyLive(peek(8), new Set(), NOW)).toBe(false);
    expect(tooManyLive(peek(9), new Set(), NOW)).toBe(true);
  });

  describe('as buyers get it', () => {
    const facts = (categories: boolean): SliderSiteFacts =>
      ({
        menuPages: new Map(),
        publishedInfoPages: new Map(),
        liveLandingPages: new Map(),
        categories: categories
          ? new Map([
              [
                uuid(0xc1),
                {
                  id: uuid(0xc1),
                  parentId: null,
                  slug: 'spices',
                  name: 'Spices',
                  inMenu: true,
                  imageUrl: null,
                },
              ],
            ])
          : null,
        products: new Map(),
        sellerSlugs: new Map(),
        brandSlugs: new Map(),
      }) as unknown as SliderSiteFacts;
    const seeAll = { kind: 'category', id: uuid(0xc1) };
    const state = (categories = true) => ({
      off: new Set<string>(),
      facts: facts(categories),
      language: null,
      now: NOW,
    });

    it('sends the title and the address of See all, never its target', () => {
      const document = parse(
        cards(3, { display: display({ autoplay: 'off', title: 'Spices', seeAll }) }),
      );
      const shown = publicSliderOf(uuid(0xa1), document, state())!;
      expect(shown.view).toBe('cards');
      expect(shown.display).not.toHaveProperty('seeAll');
      expect(shown.display).not.toHaveProperty('title');
      expect(shown.display).toMatchObject({ cardsPerView: 4, cardShape: 'square' });
      expect(shown.heading?.title).toBe('Spices');
      expect(JSON.stringify(shown)).not.toContain(uuid(0xc1));
    });

    it('leaves out a See all link that does not open now, and keeps the row', () => {
      const document = parse(
        cards(3, { display: display({ autoplay: 'off', title: 'Spices', seeAll }) }),
      );
      expect(publicSliderOf(uuid(0xa1), document, state(false))?.heading).toEqual({
        title: 'Spices',
        href: null,
      });
      const untitled = parse(cards(3, { display: display({ autoplay: 'off', seeAll }) }));
      expect(publicSliderOf(uuid(0xa1), untitled, state(false))?.heading).toBeNull();
    });

    it('gives a Hero slider no heading', () => {
      const hero = parse(slider([slide(1)], { display: display({ title: 'Not shown' }) }));
      expect(publicSliderOf(uuid(0xa1), hero, state())?.heading).toBeNull();
    });
  });
});
