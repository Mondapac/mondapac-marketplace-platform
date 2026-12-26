import { Temporal } from '@mondapac/shared-kernel';
import {
  NO_END,
  copyName,
  copyWindow,
  ctaPathAllowed,
  nextChange,
  offerEndAt,
  parseDraft,
  parseNewPopup,
  parsePopupAsk,
  picturesOf,
  signUpPicturesFor,
  prioritiesBeside,
  readContent,
  readTargeting,
  readTiming,
  servedOrder,
  showNow,
  storedContent,
  storedTargeting,
  storedTiming,
  targetingMatches,
  unservedParts,
  unservedTargets,
  waitsForArea,
  type PopupAsk,
  type PopupTargeting,
  isStoredSignUp,
  partsFit,
  draftOfVersion,
  withoutDiscount,
} from './popups';

const T0 = Temporal.Instant.from('2026-12-01T00:00:00Z');
const CATEGORY = '00000000-0000-4000-8000-0000000000ca';
const PARENT = '00000000-0000-4000-8000-0000000000cb';
const SELLER = '00000000-0000-4000-8000-0000000000e1';
const AREA = '00000000-0000-4000-8000-0000000000a1';

const draft = (overrides: Record<string, unknown> = {}) => ({
  internalName: 'Delivery to Logan',
  format: 'modal',
  content: {
    headline: 'Now delivering to Logan',
    ctaLabel: 'See what delivers',
    ctaPath: '/offers',
  },
  targeting: { pages: [{ scope: 'home' }] },
  startsAt: T0.toString(),
  endsAt: T0.add({ hours: 24 * 7 }).toString(),
  ...overrides,
});

const problemsOf = (body: unknown, fixed = null as 'modal' | 'top-bar' | null) => {
  const parsed = parseDraft(body, fixed);
  return parsed.ok ? [] : parsed.problems.map((p) => `${p.path}:${p.code}`);
};

describe('popup draft', () => {
  it('accepts a minimal draft and fills the defaults of the design', () => {
    const parsed = parseNewPopup(draft());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.priority).toBe(50);
    expect(parsed.value.targeting.audience).toBe('everyone');
    expect(parsed.value.targeting.devices).toBe('all');
    expect(parsed.value.timing).toEqual({
      trigger: 'delay',
      delaySeconds: 8,
      pageNumber: null,
      restDays: 7,
      maxViews: 3,
    });
  });

  it.each([
    [
      'markup in the headline',
      { content: { headline: '<b>Hi</b>', ctaLabel: 'Go', ctaPath: '/' } },
      'content.headline:markup',
    ],
    [
      'a URL in the body',
      { content: { headline: 'Hi', body: 'see www.evil.com', ctaLabel: 'Go', ctaPath: '/' } },
      'content.body:url',
    ],
    [
      'an external link',
      { content: { headline: 'Hi', ctaLabel: 'Go', ctaPath: 'https://evil.com' } },
      'content.ctaPath:path',
    ],
    [
      'a protocol-relative path',
      { content: { headline: 'Hi', ctaLabel: 'Go', ctaPath: '//evil.com' } },
      'content.ctaPath:path',
    ],
    [
      'the cart as a target',
      { content: { headline: 'Hi', ctaLabel: 'Go', ctaPath: '/cart' } },
      'content.ctaPath:path',
    ],
    [
      'a long headline',
      { content: { headline: 'x'.repeat(61), ctaLabel: 'Go', ctaPath: '/' } },
      'content.headline:length',
    ],
    [
      'a window that is too long',
      { endsAt: T0.add({ hours: 24 * 91 }).toString() },
      'endsAt:too-long',
    ],
    ['a window that ends first', { endsAt: T0.toString() }, 'endsAt:before-start'],
    ['a priority of 0', { priority: 0 }, 'priority:range'],
    ['an unknown field', { colour: 'red' }, 'colour:unknown-field'],
    [
      'a page scope without a seller',
      { targeting: { pages: [{ scope: 'seller' }] } },
      'targeting.pages[0].scopeId:required',
    ],
    [
      'subcategories without a category',
      { targeting: { pages: [{ scope: 'home', includeSubcategories: true }] } },
      'targeting.pages[0].includeSubcategories:not-allowed',
    ],
    [
      'a non-listed page kind',
      { targeting: { pages: [{ scope: 'cart' }] } },
      'targeting.pages[0].scope:enum',
    ],
    [
      'the same page twice',
      { targeting: { pages: [{ scope: 'home' }, { scope: 'home' }] } },
      'targeting.pages[1]:duplicate',
    ],
    [
      'an audience that needs the offer link',
      { targeting: { audience: 'first-order', pages: [{ scope: 'home' }] } },
      'targeting.audience:enum',
    ],
    [
      'exit intent for mobile only',
      {
        targeting: { devices: 'mobile', pages: [{ scope: 'home' }] },
        timing: { trigger: 'exit-intent' },
      },
      'timing.trigger:desktop-only',
    ],
    [
      'a delay with a scroll trigger',
      { timing: { trigger: 'scroll', delaySeconds: 5 } },
      'timing.delaySeconds:not-allowed',
    ],
    ['rest of 31 days', { timing: { restDays: 31 } }, 'timing.restDays:range'],
    ['11 views', { timing: { maxViews: 11 } }, 'timing.maxViews:range'],
  ])('refuses %s', (_name, overrides, expected) => {
    expect(problemsOf(draft(overrides))).toContain(expected);
  });

  it('keeps the format of an existing popup and refuses to change it', () => {
    expect(problemsOf(draft({ format: 'top-bar' }), 'modal')).toContain('format:enum');
    const kept = draft({ format: undefined });
    expect(problemsOf({ ...kept, content: { ...kept.content, offer: null } }, 'modal')).toEqual([]);
  });

  it('needs the offer key on a draft change, so a save never drops a linked offer', () => {
    const offer = { kind: 'promotion', id: '00000000-0000-4000-8000-0000000000f1' };
    const withOffer = (value: unknown) => draft({ content: { ...draft().content, offer: value } });
    // Create may leave it out: a new popup has no offer to lose.
    expect(problemsOf(draft())).toEqual([]);
    // A change without the key is refused, never read as "no offer".
    expect(problemsOf(draft(), 'modal')).toEqual(['content.offer:required']);
    expect(problemsOf(withOffer(undefined), 'modal')).toEqual(['content.offer:required']);
    // null says "no offer"; a ref keeps the offer.
    expect(problemsOf(withOffer(null), 'modal')).toEqual([]);
    const kept = parseDraft({ ...withOffer(offer), endsWithOffer: false }, 'modal');
    expect(kept.ok && kept.value.content.offer).toEqual(offer);
    const none = parseDraft(withOffer(null), 'modal');
    expect(none.ok && none.value.content.offer).toBeNull();
  });

  it('takes a phone picture, stores it only when there is one, and refuses a bad one', () => {
    const withImage = (image: unknown) =>
      draft({ content: { headline: 'Hi', ctaLabel: 'Go', ctaPath: '/', offer: null, image } });
    const main = { ref: 'fruits', alt: 'Fruit' };
    const parsed = parseNewPopup(withImage({ ...main, phone: { ref: CATEGORY } }));
    if (!parsed.ok) throw new Error('refused');
    const image = { ...main, decorative: false, phone: { ref: CATEGORY } };
    expect(parsed.value.content.image).toEqual(image);
    const stored = storedContent(parsed.value.content);
    expect(stored.image).toEqual(image);
    expect(readContent(stored)?.image).toEqual(image);
    // Without one the stored form is that of before the field, and it reads as none.
    const plain = parseNewPopup(withImage(main));
    if (!plain.ok) throw new Error('refused');
    expect(storedContent(plain.value.content).image).toEqual({ ...main, decorative: false });
    expect(readContent(storedContent(plain.value.content))?.image?.phone).toBeNull();
    for (const [phone, problem] of [
      [{}, 'content.image.phone.ref:required'],
      [{ ref: 'https://evil.com/a.jpg' }, 'content.image.phone.ref:format'],
      [{ ref: 'apple', alt: 'x' }, 'content.image.phone.alt:unknown-field'],
      ['apple', 'content.image.phone:type'],
    ] as const) {
      expect(problemsOf(withImage({ ...main, phone }))).toEqual([problem]);
    }
  });

  describe('the picture-only layout', () => {
    const PHONE = '00000000-0000-4000-8000-0000000000f2';
    const picture = {
      desktop: { ref: CATEGORY },
      phone: { ref: PHONE },
      description: 'Summer fruit week. 20% off fresh fruit.',
      linkPath: '/c/fruit',
    };
    const only = (value: unknown, extra = {}) =>
      draft({ content: { layout: 'picture', offer: null, picture: value, ...extra } });

    it('keeps the picture, its words and its link, and has no card texts', () => {
      const parsed = parseDraft(only(picture, { dismissLabel: 'Not now' }), 'modal');
      if (!parsed.ok) throw new Error('refused');
      const { content } = parsed.value;
      expect(content).toMatchObject({
        layout: 'picture',
        headline: null,
        ctaLabel: null,
        ctaPath: null,
        dismissLabel: 'Not now',
        image: null,
        picture,
      });
      expect(storedContent(content)).toEqual({
        layout: 'picture',
        dismissLabel: 'Not now',
        picture,
      });
      expect(readContent(storedContent(content))).toEqual(content);
      expect(picturesOf(content)).toEqual([
        { path: 'content.picture.desktop.ref', ref: CATEGORY, shape: 'popup' },
        { path: 'content.picture.phone.ref', ref: PHONE, shape: 'mobile' },
      ]);
    });

    it('needs only the picture and its description', () => {
      const parsed = parseNewPopup(
        only({ desktop: { ref: CATEGORY }, description: 'x'.repeat(250) }),
      );
      if (!parsed.ok) throw new Error('refused');
      expect(parsed.value.content.picture).toMatchObject({ phone: null, linkPath: null });
      const stored = storedContent(parsed.value.content);
      expect(Object.keys(stored.picture as object)).toEqual(['desktop', 'description']);
      expect(readContent(stored)).toEqual(parsed.value.content);
    });

    it.each([
      [undefined, {}, 'content.picture:required'],
      [{ ...picture, desktop: undefined }, {}, 'content.picture.desktop:required'],
      [{ ...picture, desktop: {} }, {}, 'content.picture.desktop.ref:required'],
      [{ ...picture, description: ' ' }, {}, 'content.picture.description:required'],
      [{ ...picture, description: 'x'.repeat(251) }, {}, 'content.picture.description:length'],
      [{ ...picture, linkPath: '/cart' }, {}, 'content.picture.linkPath:path'],
      [{ ...picture, colour: 'red' }, {}, 'content.picture.colour:unknown-field'],
      [picture, { headline: 'Hi' }, 'content.headline:not-allowed-here'],
      [picture, { ctaPath: '/' }, 'content.ctaPath:not-allowed-here'],
      [picture, { layout: 'poster' }, 'content.layout:enum'],
      [
        picture,
        { layout: 'card', headline: 'Hi', ctaLabel: 'Go', ctaPath: '/' },
        'content.picture:not-allowed-here',
      ],
    ])('refuses %j with %j', (value, extra, expected) => {
      expect(problemsOf(only(value, extra))).toEqual([expected]);
    });

    it('is a popup window only, and a change names what it goes without', () => {
      expect(problemsOf({ ...only(picture), format: 'top-bar' })).toEqual([
        'content.layout:not-allowed-here',
      ]);
      expect(problemsOf(only({ desktop: picture.desktop, description: 'Fruit' }), 'modal')).toEqual(
        ['content.picture.phone:required', 'content.picture.linkPath:required'],
      );
      expect(problemsOf(only({ ...picture, phone: null, linkPath: null }), 'modal')).toEqual([]);
    });

    it('reads a popup stored before the layouts as a card and stores a card as before', () => {
      const stored = { headline: 'Hi', ctaLabel: 'Go', ctaPath: '/' };
      const content = readContent(stored);
      expect(content).toMatchObject({ layout: 'card', picture: null });
      expect(content === null ? null : storedContent(content)).toEqual(stored);
    });
  });

  it('aligns the text of a top bar, and only of a top bar', () => {
    const bar = (alignment?: unknown) =>
      draft({ format: 'top-bar', content: { ...draft().content, offer: null, alignment } });
    const contentOf = (body: unknown) => {
      const parsed = parseNewPopup(body);
      return parsed.ok ? parsed.value.content : null;
    };
    expect(contentOf(bar())?.alignment).toBe('center');
    expect(contentOf(bar('start'))?.alignment).toBe('start');
    expect(problemsOf(bar('left'))).toEqual(['content.alignment:enum']);
    expect(problemsOf({ ...bar('start'), format: 'modal' })).toEqual([
      'content.alignment:not-allowed-here',
    ]);
    // A change that leaves it out is refused, so an older form never puts it back to center.
    expect(problemsOf(bar(), 'top-bar')).toEqual(['content.alignment:required']);
    expect(problemsOf(bar('center'), 'top-bar')).toEqual([]);
    // Stored only when it is not the default; read back as it was.
    const start = contentOf(bar('start'));
    const center = contentOf(bar('center'));
    if (start === null || center === null) throw new Error('valid content expected');
    expect(storedContent(start)).toHaveProperty('alignment', 'start');
    expect(storedContent(center)).not.toHaveProperty('alignment');
    expect(readContent(storedContent(start))).toEqual(start);
    expect(readContent(storedContent(center))).toEqual(center);
  });

  it('allows "never again" as null rest days and refuses exit intent on a top bar', () => {
    expect(problemsOf(draft({ timing: { restDays: null } }))).toEqual([]);
    expect(problemsOf(draft({ format: 'top-bar', timing: { trigger: 'exit-intent' } }))).toContain(
      'timing.trigger:not-allowed-here',
    );
  });

  it('allows only the site paths of the list', () => {
    for (const path of [
      '/',
      '/offers',
      '/c/fresh-meat',
      '/p/abc?x=1',
      '/l/eid-2026',
      '/sellers',
      '/help/delivery',
    ]) {
      expect(ctaPathAllowed(path)).toBe(true);
    }
    for (const path of [
      '/cart',
      '/checkout',
      '/account',
      '/login',
      '/admin',
      '/a/../c',
      '//x',
      'offers',
      '/%2e%2e/c',
    ]) {
      expect(ctaPathAllowed(path)).toBe(false);
    }
  });
});

describe('a popup that ends with its offer', () => {
  const PROMOTION = { kind: 'promotion', id: '01930000-0000-7000-8000-000000000001' };
  const content = (offer: unknown) => ({ ...draft().content, offer });

  it('is off by default, and kept when asked for with an offer', () => {
    const plain = parseNewPopup(draft());
    expect(plain.ok && plain.value.endsWithOffer).toBe(false);
    const linked = parseNewPopup(draft({ content: content(PROMOTION), endsWithOffer: true }));
    expect(linked.ok && linked.value.endsWithOffer).toBe(true);
  });

  it('is refused without an offer that can end, and must be named on a change with one', () => {
    expect(problemsOf(draft({ endsWithOffer: true }))).toEqual(['endsWithOffer:not-allowed']);
    expect(
      problemsOf(draft({ content: content({ kind: 'first-order' }), endsWithOffer: true })),
    ).toEqual(['endsWithOffer:not-allowed']);
    expect(problemsOf(draft({ endsWithOffer: 'yes' }))).toEqual(['endsWithOffer:type']);
    expect(problemsOf(draft({ content: content(PROMOTION) }), 'modal')).toEqual([
      'endsWithOffer:required',
    ]);
    expect(problemsOf(draft({ content: content(null) }), 'modal')).toEqual([]);
  });

  it('ends when the offer does, and never later than the longest window', () => {
    const at = (days: number) => T0.add({ hours: 24 * days });
    expect(offerEndAt(T0, at(10)).toString()).toBe(at(10).toString());
    expect(offerEndAt(T0, at(120)).toString()).toBe(at(90).toString());
    expect(offerEndAt(T0, null).toString()).toBe(at(90).toString());
  });
});

describe('the priority that puts a popup beside another', () => {
  const popup = (popupId: string, priority: number, startsInHours = 0) => ({
    popupId,
    priority,
    startsAt: T0.add({ hours: startsInHours }),
    endsAt: T0.add({ hours: 100 }),
  });

  it.each([
    ['the later start wins a tie', popup('b', 50, 5), popup('a', 60), { before: 60, after: 59 }],
    ['the earlier start loses it', popup('a', 50), popup('b', 60, 5), { before: 61, after: 60 }],
    [
      'the smaller id wins an equal start',
      popup('a', 50),
      popup('b', 60),
      { before: 60, after: 59 },
    ],
    ['nothing is left above 100', popup('b', 50), popup('a', 100), { before: null, after: 100 }],
    ['nothing is left below 1', popup('a', 50), popup('b', 1), { before: 1, after: null }],
  ])('%s', (_name, self, other, expected) => {
    const beside = prioritiesBeside(self, other);
    expect(beside).toEqual(expected);
    // The priorities do what they say in the order buyers are offered popups.
    if (beside.before !== null) {
      expect(servedOrder({ ...self, priority: beside.before }, other)).toBeLessThan(0);
    }
    if (beside.after !== null) {
      expect(servedOrder({ ...self, priority: beside.after }, other)).toBeGreaterThan(0);
    }
  });
});

describe('popup ask', () => {
  it('needs a page kind, a device and an id for every page but home', () => {
    expect(parsePopupAsk({ page: 'home', device: 'mobile' }).ok).toBe(true);
    expect(parsePopupAsk({ page: 'category', device: 'mobile' }).ok).toBe(false);
    expect(parsePopupAsk({ page: 'home', id: CATEGORY, device: 'mobile' }).ok).toBe(false);
    expect(parsePopupAsk({ page: 'cart', device: 'mobile' }).ok).toBe(false);
    expect(parsePopupAsk({ page: 'home', device: 'tablet' }).ok).toBe(false);
    expect(parsePopupAsk({ page: 'home', device: 'mobile', other: '1' }).ok).toBe(false);
  });

  it('reads the language the buyer reads the site in', () => {
    const languageOf = (language?: unknown) => {
      const parsed = parsePopupAsk({ page: 'home', device: 'mobile', language });
      return parsed.ok ? parsed.value.language : parsed.problems;
    };
    expect(languageOf()).toBeNull();
    expect(languageOf('fa')).toBe('fa');
    for (const bad of ['', 'FA', 'fa-IR', 'fa,ar', 7, ['fa']]) {
      expect(languageOf(bad)).toEqual([{ path: 'language', code: 'format' }]);
    }
  });
});

describe('popup targeting', () => {
  const targeting = (overrides: Partial<PopupTargeting> = {}): PopupTargeting => ({
    audience: 'everyone',
    devices: 'all',
    areas: [],
    pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
    holdoutPercent: null,
    ...overrides,
  });
  const ask = (overrides: Partial<PopupAsk> = {}): PopupAsk => ({
    page: { kind: 'home', id: null },
    device: 'desktop',
    area: null,
    language: null,
    ...overrides,
  });

  it('matches the page kinds', () => {
    expect(targetingMatches(targeting(), ask(), [])).toBe(true);
    expect(
      targetingMatches(targeting(), ask({ page: { kind: 'category', id: CATEGORY } }), []),
    ).toBe(false);
    const everywhere = targeting({
      pages: [{ scope: 'all', scopeId: null, includeSubcategories: false }],
    });
    for (const kind of ['home', 'category', 'product', 'seller', 'landing'] as const) {
      expect(
        targetingMatches(
          everywhere,
          ask({ page: { kind, id: kind === 'home' ? null : SELLER } }),
          [],
        ),
      ).toBe(true);
    }
  });

  it('matches one category, with or without its subcategories', () => {
    const exact = targeting({
      pages: [{ scope: 'category', scopeId: PARENT, includeSubcategories: false }],
    });
    const tree = targeting({
      pages: [{ scope: 'category', scopeId: PARENT, includeSubcategories: true }],
    });
    const child = ask({ page: { kind: 'category', id: CATEGORY } });
    expect(targetingMatches(exact, child, [CATEGORY, PARENT])).toBe(false);
    expect(targetingMatches(tree, child, [CATEGORY, PARENT])).toBe(true);
    expect(targetingMatches(exact, ask({ page: { kind: 'category', id: PARENT } }), [PARENT])).toBe(
      true,
    );
  });

  it('matches one seller only on that seller page', () => {
    const one = targeting({
      pages: [{ scope: 'seller', scopeId: SELLER, includeSubcategories: false }],
    });
    expect(targetingMatches(one, ask({ page: { kind: 'seller', id: SELLER } }), [])).toBe(true);
    expect(targetingMatches(one, ask({ page: { kind: 'seller', id: CATEGORY } }), [])).toBe(false);
    expect(targetingMatches(one, ask(), [])).toBe(false);
  });

  it('keeps to the device and the delivery area', () => {
    expect(targetingMatches(targeting({ devices: 'mobile' }), ask(), [])).toBe(false);
    expect(targetingMatches(targeting({ devices: 'desktop' }), ask(), [])).toBe(true);
    const inArea = targeting({ areas: ['north'] });
    expect(targetingMatches(inArea, ask(), [])).toBe(false);
    expect(targetingMatches(inArea, ask({ area: 'south' }), [])).toBe(false);
    expect(targetingMatches(inArea, ask({ area: 'north' }), [])).toBe(true);
  });

  it('waits for the area only when nothing else keeps the popup away', () => {
    const inArea = targeting({ devices: 'desktop', areas: ['north'] });
    expect(waitsForArea(inArea, ask(), [])).toBe(true);
    expect(waitsForArea(inArea, ask({ area: 'south' }), [])).toBe(false);
    expect(waitsForArea(inArea, ask({ device: 'mobile' }), [])).toBe(false);
    expect(waitsForArea(targeting(), ask(), [])).toBe(false);
  });

  it('takes an area by its code only', () => {
    const area = (value: unknown) => parsePopupAsk({ page: 'home', device: 'mobile', area: value });
    expect(area('greater-brisbane')).toMatchObject({
      ok: true,
      value: { area: 'greater-brisbane' },
    });
    for (const bad of ['', 'Greater Brisbane', '4000 x', 'a'.repeat(65), ['north'], 4000]) {
      expect(area(bad).ok).toBe(false);
    }
  });

  it('names an area saved as a UUID as not shown, and no page scope', () => {
    const row = (scope: PopupTargeting['pages'][number]['scope'], scopeId: string | null) => ({
      scope,
      scopeId,
      includeSubcategories: false,
    });
    expect(
      unservedTargets(
        targeting({
          pages: [
            row('all', null),
            row('home', null),
            row('category', CATEGORY),
            row('product', null),
            row('seller', SELLER),
            row('landing', SELLER),
          ],
        }),
      ),
    ).toEqual([]);
    expect(
      unservedTargets(
        targeting({
          areas: ['north', AREA],
          pages: [row('home', null), row('seller', SELLER), row('landing', SELLER)],
        }),
      ),
    ).toEqual([{ path: 'targeting.areas[1]', code: 'not-served' }]);
  });
});

describe('popup order and cache', () => {
  const p = (id: string, priority: number, startHours: number, endHours: number) => ({
    popupId: id,
    priority,
    startsAt: T0.add({ hours: startHours }),
    endsAt: T0.add({ hours: endHours }),
  });

  it('shows the larger priority first, then the later start, and only live ones', () => {
    const now = T0.add({ hours: 5 });
    const shown = showNow(
      [
        p('a', 10, 0, 10),
        p('b', 90, 4, 10),
        p('c', 90, 2, 10),
        p('d', 99, 6, 10),
        p('e', 99, 0, 5),
      ],
      now,
    );
    expect(shown.map((x) => x.popupId)).toEqual(['b', 'c', 'a']);
  });

  it('finds the nearest start or end ahead', () => {
    const now = T0.add({ hours: 5 });
    expect(nextChange([p('a', 1, 0, 10), p('b', 1, 7, 20)], now)?.toString()).toBe(
      T0.add({ hours: 7 }).toString(),
    );
    expect(nextChange([p('a', 1, 0, 3)], now)).toBeNull();
  });
});

describe('a copy', () => {
  it('names the copy within 80 characters, counting a surrogate pair once', () => {
    expect(copyName('Eid offers')).toBe('Eid offers (copy)');
    const long = copyName('🎁'.repeat(80));
    expect(Array.from(long)).toHaveLength(80);
    expect(long.endsWith('🎁 (copy)')).toBe(true);
    expect(copyName(`${'a'.repeat(72)} b`)).toBe(`${'a'.repeat(72)} (copy)`);
  });

  it('runs seven calendar days from the next local midnight, over a clock change too', () => {
    // Sydney leaves daylight saving on 4 April 2027: its seven days are 169 hours.
    const window = copyWindow(Temporal.Instant.from('2027-04-01T14:00:00Z'), 'Australia/Sydney', {
      endsAt: T0,
    });
    expect(window.startsAt.toString()).toBe('2027-04-02T13:00:00Z');
    expect(window.endsAt.toString()).toBe('2027-04-09T14:00:00Z');
  });
});

describe('a sign-up form (guest sign-up PR 1.1)', () => {
  const signUp = {
    layout: 'sign-up',
    headline: 'Make your next shop easier',
    benefits: ['Keep your cart on all your devices', 'Follow the stores you like'],
  };
  const guests = { audience: 'guests', pages: [{ scope: 'home' }] };
  const form = ({ content, targeting, timing, ...rest }: Record<string, object> = {}) => {
    // Undefined is left out by JSON, so the body has no `endsAt`.
    return {
      ...draft(),
      endsAt: undefined,
      noEnd: true,
      content: { ...signUp, ...content },
      targeting: { ...guests, ...targeting },
      timing: { trigger: 'page-number', ...timing },
      ...rest,
    };
  };

  it('is for guests, from page 3 after 5 seconds, beside a group that never sees it, without an end', () => {
    const parsed = parseNewPopup(form());
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
    const { content, targeting, timing, endsAt } = parsed.value;
    expect(content).toMatchObject({ ...signUp, body: null, ctaLabel: null, ctaPath: null });
    expect(targeting).toMatchObject({ audience: 'guests', holdoutPercent: 50 });
    expect(timing).toMatchObject({ trigger: 'page-number', pageNumber: 3, delaySeconds: 5 });
    expect(endsAt).toEqual(NO_END);
    // Stored and read back the same.
    expect(readContent(storedContent(content))).toEqual(content);
    expect(readTargeting(storedTargeting(targeting))).toEqual(targeting);
    expect(readTiming(storedTiming(timing))).toEqual(timing);
  });

  it.each([
    ['a button', { content: { ctaLabel: 'Go' } }, 'content.ctaLabel:not-allowed-here'],
    ['a button path', { content: { ctaPath: '/' } }, 'content.ctaPath:not-allowed-here'],
    [
      'another offer than the first-order discount',
      { content: { offer: { kind: 'promotion', id: '01930000-0000-7000-8000-000000000001' } } },
      'content.offer:not-allowed-here',
    ],
    [
      'the terms of its discount from a client',
      { content: { offer: { kind: 'first-order' }, offerFacts: null } },
      'content.offerFacts:unknown-field',
    ],
    ['a picture', { content: { image: { ref: 'x' } } }, 'content.image:not-allowed-here'],
    ['no title', { content: { headline: undefined } }, 'content.headline:required'],
    ['four benefits', { content: { benefits: ['a', 'b', 'c', 'd'] } }, 'content.benefits:count'],
    ['a long benefit', { content: { benefits: ['a'.repeat(61)] } }, 'content.benefits[0]:length'],
    ['a benefit twice', { content: { benefits: ['a', 'a'] } }, 'content.benefits[1]:duplicate'],
    ['page 1', { timing: { pageNumber: 1 } }, 'timing.pageNumber:range'],
    ['page 11', { timing: { pageNumber: 11 } }, 'timing.pageNumber:range'],
    ['over a minute', { timing: { delaySeconds: 61 } }, 'timing.delaySeconds:range'],
    ['a top bar', { format: 'top-bar' }, 'content.layout:not-allowed-here'],
    ['members', { targeting: { audience: 'everyone' } }, 'targeting.audience:not-allowed-here'],
    ['another trigger', { timing: { trigger: 'scroll' } }, 'timing.trigger:not-allowed-here'],
    [
      'a comparison group over half',
      { targeting: { holdoutPercent: 51 } },
      'targeting.holdoutPercent:range',
    ],
    ['both ends', { endsAt: T0.add({ hours: 5 }).toString() }, 'endsAt:not-allowed'],
  ])('refuses %s', (_what, patch, problem) => {
    expect(problemsOf(form(patch as never))).toEqual([problem]);
  });

  it('takes an end date, and keeps it within 90 days', () => {
    const until = (endsAt: string) => problemsOf(form({ noEnd: false, endsAt } as never));
    expect(until(T0.add({ hours: 48 }).toString())).toEqual([]);
    expect(until(T0.add({ hours: 2161 }).toString())).toEqual(['endsAt:too-long']);
    // The stored moment of "no end" is ours alone.
    expect(until(NO_END.toString())).toEqual(['endsAt:too-long']);
  });

  it('leaves what is its own out of every other popup', () => {
    expect(problemsOf(draft({ noEnd: true, endsAt: undefined }))).toEqual([
      'noEnd:not-allowed-here',
    ]);
    expect(problemsOf(draft({ targeting: guests }))).toEqual([
      'targeting.audience:not-allowed-here',
    ]);
    expect(problemsOf(draft({ timing: { trigger: 'page-number' } }))).toEqual([
      'timing.trigger:not-allowed-here',
    ]);
    expect(problemsOf(draft({ timing: { trigger: 'scroll', pageNumber: 3 } }))).toEqual([
      'timing.pageNumber:not-allowed',
    ]);
    // The read of a card answers an empty list, so it may be sent back.
    expect(problemsOf(draft({ content: { ...draft().content, benefits: [] } }))).toEqual([]);
    expect(problemsOf(draft({ content: { ...draft().content, benefits: ['a'] } }))).toEqual([
      'content.benefits:not-allowed-here',
    ]);
  });

  it('wants a change to name what it could put back unseen', () => {
    expect(problemsOf(form({ content: { benefits: undefined, offer: null } }), 'modal')).toEqual([
      'content.benefits:required',
      'content.look:required',
      'content.art:required',
      'targeting.holdoutPercent:required',
      'timing.pageNumber:required',
      'timing.delaySeconds:required',
    ]);
  });

  it('is read back only whole, and only with the parts that belong to it', () => {
    const parsed = parseNewPopup(form());
    if (!parsed.ok) throw new Error('not a form');
    const { content, targeting, timing } = parsed.value;
    const stored = {
      ...parsed.value,
      content: storedContent(content),
      targeting: storedTargeting(targeting),
      timing: storedTiming(timing),
    };
    expect(draftOfVersion(stored)).toEqual(parsed.value);
    expect(partsFit(content, targeting, timing)).toBe(true);
    const lost = (part: object, key: string) =>
      Object.fromEntries(Object.entries(part).filter(([name]) => name !== key));
    expect(readTargeting(lost(stored.targeting, 'holdoutPercent'))).toBeNull();
    expect(readTiming(lost(stored.timing, 'pageNumber'))).toBeNull();
    expect(readTiming(lost(stored.timing, 'delaySeconds'))).toBeNull();
    for (const mixed of [
      { targeting: { pages: [{ scope: 'home' }] } },
      { timing: { trigger: 'delay' } },
      { content: { headline: 'Card' } },
    ]) {
      expect(draftOfVersion({ ...stored, ...mixed })).toBeNull();
    }
  });

  it('never turns into another popup, and the site can show it', () => {
    expect(isStoredSignUp(form().content)).toBe(true);
    expect(isStoredSignUp({ layout: 'sign-up', look: 'newer' })).toBe(true);
    for (const other of [draft().content, { layout: 'picture' }, null, 'sign-up']) {
      expect(isStoredSignUp(other)).toBe(false);
    }
    const parsed = parseNewPopup(form());
    if (!parsed.ok) throw new Error('not a form');
    const { content, targeting } = parsed.value;
    expect(unservedParts(content, targeting, true)).toEqual([]);
    expect(unservedParts(content, targeting, false)).toEqual([
      { path: 'content.layout', code: 'switched-off' },
    ]);
  });

  describe('its look and pictures (guest sign-up PR 1.4)', () => {
    const ref = (n: number) => ({ ref: `01990000-0000-7000-8000-00000000000${n}` });
    const fa = { desktop: ref(3), phone: ref(4), description: 'خرید هفتگی' };
    const art = {
      desktop: ref(1),
      phone: ref(2),
      description: 'The weekly shop',
      byLanguage: { fa },
    };
    const contentOf = (content: object) => {
      const parsed = parseNewPopup(form({ content }));
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      return parsed.value.content;
    };

    it('is text without a word about it, and is stored as before', () => {
      const content = contentOf({});
      expect(content).toMatchObject({ look: 'text', art: null });
      expect(storedContent(content)).not.toHaveProperty('look');
      expect(storedContent(content)).not.toHaveProperty('art');
    });

    it.each(['picture-text', 'designed'])('is stored and read back the same as %s', (look) => {
      const content = contentOf({ look, art });
      expect(content).toMatchObject({ look, art, image: null, picture: null });
      expect(readContent(storedContent(content))).toEqual(content);
      expect(picturesOf(content)).toEqual([
        { path: 'content.art.desktop.ref', ...ref(1), shape: 'mobile' },
        { path: 'content.art.phone.ref', ...ref(2), shape: 'wide' },
        { path: 'content.art.byLanguage.fa.desktop.ref', ...ref(3), shape: 'mobile' },
        { path: 'content.art.byLanguage.fa.phone.ref', ...ref(4), shape: 'wide' },
      ]);
    });

    it('shows words on a picture only to those who read its language', () => {
      const of = (content: object, language: string | null) =>
        signUpPicturesFor(contentOf(content), language)?.desktop ?? 'text';
      for (const look of ['picture-text', 'designed']) {
        expect(of({ look, art }, null)).toEqual(ref(1));
        expect(of({ look, art }, 'fa')).toEqual(ref(3));
        expect(of({ look, art }, 'ar')).toBe('text');
      }
      // A decorative picture has no words, so it serves everyone without a picture of their own.
      const decorative = { look: 'picture-text', art: { ...art, description: null } };
      expect(of(decorative, 'fa')).toEqual(ref(3));
      expect(of(decorative, 'ar')).toEqual(ref(1));
      expect(of({}, null)).toBe('text');
    });

    const nine = Object.fromEntries([...'abcdefghi'].map((each) => [`x${each}`, fa]));
    it.each([
      ['a look nobody knows', { look: 'poster', art }, ['content.look:enum']],
      ['a look without its picture', { look: 'designed' }, ['content.art:required']],
      ['a picture with the text look', { art }, ['content.art:not-allowed-here']],
      [
        'a designed picture that says nothing',
        { look: 'designed', art: { ...art, description: null } },
        ['content.art.description:required'],
      ],
      [
        'a language that says nothing',
        { look: 'designed', art: { ...art, byLanguage: { fa: { ...fa, description: null } } } },
        ['content.art.byLanguage.fa.description:required'],
      ],
      [
        'no desktop picture, and no word about phones',
        { look: 'picture-text', art: { description: null } },
        ['content.art.desktop:required', 'content.art.phone:required'],
      ],
      [
        'a decorative picture nobody called one',
        { look: 'picture-text', art: { ...art, description: undefined } },
        ['content.art.description:required'],
      ],
      [
        'markup in a description',
        { look: 'designed', art: { ...art, description: '<b>Hi</b>' } },
        ['content.art.description:markup'],
      ],
      [
        'nine languages',
        { look: 'designed', art: { ...art, byLanguage: nine } },
        ['content.art.byLanguage:count'],
      ],
      [
        'a language that is none',
        { look: 'designed', art: { ...art, byLanguage: { 'fa-IR': fa } } },
        ['content.art.byLanguage:format'],
      ],
      [
        'a crop or anything else',
        { look: 'designed', art: { ...art, linkPath: '/offers' } },
        ['content.art.linkPath:unknown-field'],
      ],
    ])('refuses %s', (_what, content, problems) => {
      expect(problemsOf(form({ content }))).toEqual(problems);
    });

    it('keeps eight languages of long descriptions within what the database takes', () => {
      const long = (text: string) => ({
        look: 'designed',
        art: {
          ...art,
          description: text,
          byLanguage: Object.fromEntries(
            [...'abcdefgh'].map((each) => [`x${each}`, { ...fa, description: text }]),
          ),
        },
      });
      expect(problemsOf(form({ content: long('ش'.repeat(250)) }))).toEqual([]);
      expect(problemsOf(form({ content: long('😀'.repeat(250)) }))).toEqual([
        'content.art:too-large',
      ]);
    });

    it('is no part of another popup, whose read answers null for both', () => {
      const card = (extra: object) =>
        problemsOf(draft({ content: { ...draft().content, ...extra } }));
      expect(card({ look: null, art: null })).toEqual([]);
      expect(card({ look: 'text', art })).toEqual([
        'content.look:not-allowed-here',
        'content.art:not-allowed-here',
      ]);
    });

    it('wants a change to name the languages too', () => {
      const { desktop, phone, description } = art;
      const without = { desktop, phone, description };
      const named = {
        targeting: { holdoutPercent: 50 },
        timing: { pageNumber: 3, delaySeconds: 5 },
      };
      const content = { look: 'designed', art: without, offer: null };
      expect(problemsOf(form({ ...named, content }), 'modal')).toEqual([
        'content.art.byLanguage:required',
      ]);
    });
  });

  describe('its first-order discount (guest sign-up PR 3.1)', () => {
    const offer = { kind: 'first-order' };
    const offerFacts = {
      reward: { kind: 'percent', bps: 1000 },
      cap: { amount: '2000', currency: 'AUD' },
      minSpend: null,
    };
    const art = {
      desktop: { ref: '01990000-0000-7000-8000-000000000001' },
      phone: null,
      description: '10% off',
      byLanguage: {},
    };

    it('is asked for by the client and stored with what the server read', () => {
      const parsed = parseNewPopup(form({ content: { offer } }));
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      expect(parsed.value.content).toMatchObject({ offer, offerFacts: null });
      const content = { ...parsed.value.content, offerFacts } as typeof parsed.value.content;
      expect(readContent(storedContent(content))).toEqual(content);
    });

    it.each([
      ['without its facts', { offer }],
      ['with facts of no offer', { offerFacts }],
      ['with a cap of no currency', { offer, offerFacts: { ...offerFacts, cap: { amount: '1' } } }],
      ['with one fact missing', { offer, offerFacts: { reward: offerFacts.reward, cap: null } }],
      [
        'with a reward nobody knows',
        { offer, offerFacts: { ...offerFacts, reward: { kind: 'x' } } },
      ],
    ])('cannot be read back %s', (_what, extra) => {
      expect(readContent({ ...signUp, ...extra })).toBeNull();
    });

    it('leaves the same words and nothing of the discount when it is taken away', () => {
      const parsed = parseNewPopup(form({ content: { offer, look: 'designed', art } }));
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      expect(withoutDiscount(parsed.value.content)).toEqual({
        ...parsed.value.content,
        look: 'text',
        art: null,
        offer: null,
        offerFacts: null,
      });
    });
  });

  it('has no next change at "no end", and a copy has no end either', () => {
    expect(nextChange([{ startsAt: T0, endsAt: NO_END }], T0.add({ hours: 1 }))).toBeNull();
    expect(copyWindow(T0, 'UTC', { endsAt: NO_END }).endsAt).toEqual(NO_END);
  });
});
