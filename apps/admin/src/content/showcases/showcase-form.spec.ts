import { describe, expect, it } from 'vitest';
import {
  fallbackAfterSourceChange,
  formOf,
  hasErrors,
  mapProblems,
  relatedFallbacksOf,
  personalSetAside,
  requestOf,
  sameForm,
  validate,
  type ShowcaseForm,
} from './showcase-form.ts';
import type { ShowcaseConfig, ShowcaseDetail } from './showcase-types.ts';

const ZONE = 'Australia/Brisbane';

const config: ShowcaseConfig = {
  title: 'Deals',
  subtitle: null,
  icon: 'flame',
  showAll: { kind: 'auto' },
  source: { kind: 'bestsellers', window: '7d' },
  filters: {
    categoryId: null,
    includeSubcategories: true,
    brandId: null,
    sellerId: 'seller-kept',
    priceMin: null,
    priceMax: null,
    specialsOnly: false,
    inStockOnly: true,
  },
  order: 'source',
  limit: 12,
  minimum: 4,
  perSellerLimit: null,
  fallback: { source: { kind: 'new-arrivals' }, title: null },
  layout: 'carousel',
  rows: null,
  colour: { preset: 'plain' },
  cardSize: 'regular',
  card: {
    discountBadge: true,
    wasPrice: true,
    timeLeft: true,
    rating: true,
    sellerName: true,
    addToCart: true,
    fewLeft: true,
  },
  devices: 'all',
};

const detail = (over: Partial<ShowcaseDetail> = {}): ShowcaseDetail => ({
  id: 's1',
  content: 'product',
  internalName: 'Deals',
  status: 'draft',
  hasDraft: true,
  startsAt: null,
  endsAt: null,
  draft: {
    id: 'v1',
    versionNo: 1,
    updatedAt: '2026-12-22T01:00:00Z',
    publishedAt: null,
    config,
    items: { chosen: [], pinned: ['p1'], excluded: ['p2'] },
  },
  live: null,
  checks: [],
  usedOn: [],
  ...over,
});

describe('showcase form', () => {
  it('reads a draft into the form and back into the same settings', () => {
    const form = formOf(detail(), ZONE);
    expect(form.sourceKind).toBe('bestsellers');
    expect(form.rankWindow).toBe('7d');
    expect(form.pinned).toEqual(['p1']);
    const body = requestOf(form, detail(), ZONE);
    // The version the form was read from goes along, so a save after someone else's is refused.
    expect(body?.updatedAt).toBe('2026-12-22T01:00:00Z');
    expect(body?.config).toEqual(config);
    expect(body?.pinned).toEqual(['p1']);
    expect(body?.excluded).toEqual(['p2']);
    // A never-published showcase sends its window with the draft.
    expect(body?.window).toEqual({ startsAt: null, endsAt: null, recurrence: null });
  });

  it('reads a stored icon the catalogue lacks as None, and keeps one it has', () => {
    const withIcon = (icon: string) =>
      detail({
        draft: { ...detail().draft!, config: { ...config, icon: icon as ShowcaseConfig['icon'] } },
      });
    expect(formOf(withIcon('gift'), ZONE).icon).toBe('gift');
    expect(formOf(withIcon('bolt'), ZONE).icon).toBe('none');
  });

  it('keeps the filters and the fallback the form does not edit', () => {
    const form: ShowcaseForm = { ...formOf(detail(), ZONE), title: ' Fresh ', limit: '8' };
    const body = requestOf(form, detail(), ZONE);
    const sent = body?.config as ShowcaseConfig;
    expect(sent.title).toBe('Fresh');
    expect(sent.limit).toBe(8);
    expect(sent.filters).toEqual(config.filters);
    expect(sent.fallback).toEqual(config.fallback);
  });

  it('sends no window once the showcase was published', () => {
    const live = detail({
      live: {
        id: 'v0',
        versionNo: 1,
        updatedAt: '2026-12-21T01:00:00Z',
        publishedAt: '2026-12-21T01:00:00Z',
        config,
        items: { chosen: [], pinned: [], excluded: [] },
      },
    });
    expect(requestOf(formOf(live, ZONE), live, ZONE)).not.toHaveProperty('window');
  });

  it('reads and writes the window on the zone clock', () => {
    const timed = detail({ startsAt: '2026-12-25T00:00:00Z', endsAt: '2026-12-26T00:00:00Z' });
    const form = formOf(timed, ZONE);
    expect(form.startsAt).toBe('2026-12-25T10:00');
    expect(requestOf(form, timed, ZONE)?.window).toEqual({
      startsAt: '2026-12-25T00:00:00.000Z',
      endsAt: '2026-12-26T00:00:00.000Z',
      recurrence: null,
    });
  });

  it('sends a weekly repeat with the window and needs an end date for it', () => {
    const timed = detail({
      startsAt: '2026-12-25T00:00:00Z',
      endsAt: '2027-01-31T00:00:00Z',
      recurrence: { preset: 'weekend', days: [6, 7], from: '00:00', to: '24:00' },
    });
    const form = formOf(timed, ZONE);
    expect(form.recurrence).toMatchObject({ repeat: true, days: [6, 7], to: '00:00' });
    expect(requestOf(form, timed, ZONE)?.window).toHaveProperty('recurrence', {
      preset: 'weekend',
      days: [6, 7],
      from: '00:00',
      to: '24:00',
    });
    expect(validate({ ...form, endsAt: '' }, ZONE, 'product').repeat).toBe('needs-end');
    expect(
      mapProblems([{ path: 'window.recurrence', code: 'required-with-recurrence' }]).fields,
    ).toEqual({ repeat: 'needs-end' });
  });

  it('sends a personal source alone: default filters, no order, fallback, pins or left-out', () => {
    const base = formOf(detail(), ZONE);
    const form = { ...base, sourceKind: 'for-you', perSellerLimit: '2', order: 'price-asc' };
    const body = requestOf(form, detail(), ZONE);
    expect(body?.config).toMatchObject({
      source: { kind: 'for-you' },
      order: 'source',
      perSellerLimit: null,
      fallback: null,
      filters: { sellerId: null, specialsOnly: false, inStockOnly: true },
    });
    expect(body).toMatchObject({ chosen: [], pinned: [], excluded: [] });
    expect(validate({ ...form, layout: 'deal-band' }, ZONE, 'product').source).toBe('not-allowed');
    expect(validate({ ...form, layout: 'grid' }, ZONE, 'product').source).toBeUndefined();
    expect(personalSetAside(form, config)).toEqual([
      'per-seller',
      'order',
      'filters',
      'fallback',
      'pinned',
      'excluded',
    ]);
    expect(
      personalSetAside(
        { ...base, order: 'source', fallbackKind: '', pinned: [], excluded: [] },
        {
          ...config,
          filters: { ...config.filters!, sellerId: null },
        },
      ),
    ).toEqual([]);
  });

  it('puts the source of the form where the kind needs its setting', () => {
    const base = formOf(detail(), ZONE);
    const category = requestOf(
      { ...base, sourceKind: 'category', categoryId: 'c1', includeSubcategories: false },
      detail(),
      ZONE,
    );
    expect((category?.config as ShowcaseConfig).source).toEqual({
      kind: 'category',
      categoryId: 'c1',
      includeSubcategories: false,
    });
    const chosen = requestOf({ ...base, sourceKind: 'chosen', chosen: ['a', 'b'] }, detail(), ZONE);
    expect(chosen?.chosen).toEqual(['a', 'b']);
    // Chosen products are dropped when the source is not "chosen".
    expect(requestOf({ ...base, chosen: ['a'] }, detail(), ZONE)?.chosen).toEqual([]);
  });

  it('checks the settings before sending', () => {
    const base = formOf(detail(), ZONE);
    expect(hasErrors(validate(base, ZONE, 'product'))).toBe(false);
    const found = validate(
      {
        ...base,
        internalName: ' ',
        title: 'x'.repeat(81),
        limit: '99',
        minimum: '120',
        sourceKind: 'category',
        colourPreset: 'custom',
        colourBackground: 'red',
        order: 'ending-soonest',
        layout: 'grid',
        rows: '4',
        pinned: ['1', '2', '3', '4', '5', '6', '7'],
      },
      ZONE,
      'product',
    );
    expect(found).toMatchObject({
      internalName: 'required',
      title: 'too-long',
      limit: 'range',
      minimum: 'range',
      source: 'required',
      colour: 'format',
      order: 'needs-specials',
      rows: 'range',
      pinned: 'too-many',
    });
  });

  it('needs a chosen product for the chosen source and keeps a ranked list in rank order', () => {
    const base = formOf(detail(), ZONE);
    expect(validate({ ...base, sourceKind: 'chosen' }, ZONE, 'product').chosen).toBe('required');
    expect(
      validate({ ...base, layout: 'ranked-list', order: 'newest' }, ZONE, 'product').order,
    ).toBe('not-allowed');
  });

  it('marks the fields the API refused', () => {
    const mapped = mapProblems([
      { path: 'config.limit', code: 'range' },
      { path: 'pinned[2]', code: 'too-many' },
      { path: 'config.fallback.source', code: 'type' },
    ]);
    expect(mapped.fields).toEqual({ limit: 'range', pinned: 'invalid' });
    expect(mapped.other).toBe(1);
  });

  it('tells a changed form from a saved one', () => {
    const base = formOf(detail(), ZONE);
    expect(sameForm(base, formOf(detail(), ZONE))).toBe(true);
    expect(sameForm(base, { ...base, title: 'Other' })).toBe(false);
  });

  it('writes the sources of a brand or category showcase', () => {
    const brand = detail({
      content: 'brand',
      draft: {
        ...detail().draft!,
        config: {
          ...config,
          filters: null,
          card: null,
          fallback: null,
          layout: 'tile-row',
          source: { kind: 'chosen' },
        },
        items: { chosen: ['b1', 'b2'], pinned: [], excluded: [] },
      },
    });
    const base = formOf(brand, ZONE);
    expect(base.sourceKind).toBe('chosen');
    const sent = requestOf(base, brand, ZONE);
    expect(sent?.chosen).toEqual(['b1', 'b2']);
    expect((sent?.config as ShowcaseConfig).filters).toBeNull();
    expect((sent?.config as ShowcaseConfig).card).toBeNull();
    const best = requestOf({ ...base, sourceKind: 'bestselling', rankWindow: '7d' }, brand, ZONE);
    expect((best?.config as ShowcaseConfig).source).toEqual({ kind: 'bestselling', window: '7d' });
    expect(best?.chosen).toEqual([]);
    const category = { ...brand, content: 'category' as const };
    const subs = requestOf(
      { ...formOf(category, ZONE), sourceKind: 'subcategories', categoryId: 'c1' },
      category,
      ZONE,
    );
    expect((subs?.config as ShowcaseConfig).source).toEqual({
      kind: 'subcategories',
      categoryId: 'c1',
    });
  });

  it('checks a brand or category showcase by its own rules', () => {
    const base = {
      ...formOf(detail(), ZONE),
      layout: 'tile-row',
      sourceKind: 'chosen',
      chosen: [],
    };
    expect(validate(base, ZONE, 'brand').chosen).toBe('required');
    expect(validate({ ...base, sourceKind: 'subcategories' }, ZONE, 'category').source).toBe(
      'required',
    );
    // Categories show 4 to 16; brands 4 to 24.
    const many = { ...base, chosen: ['a'], limit: '20' };
    expect(validate(many, ZONE, 'category').limit).toBe('range');
    expect(validate(many, ZONE, 'brand').limit).toBeUndefined();
  });

  describe('related sources', () => {
    const related = (kind: string, over: Partial<ShowcaseConfig> = {}) =>
      detail({
        draft: {
          ...detail().draft!,
          config: { ...config, source: { kind }, ...over },
        },
      });
    const sentOf = (form: ShowcaseForm, from: ShowcaseDetail) =>
      requestOf(form, from, ZONE)?.config as ShowcaseConfig;

    it('writes the sold-out switch for a related source and leaves it out of any other', () => {
      const similar = related('similar', { hideWhenSoldOut: false });
      const form = formOf(similar, ZONE);
      expect(form.hideWhenSoldOut).toBe(false);
      expect(sentOf(form, similar).hideWhenSoldOut).toBe(false);
      expect(sentOf({ ...form, hideWhenSoldOut: true }, similar).hideWhenSoldOut).toBe(true);
      // Another source: the setting is not sent at all (the API refuses it there).
      const plain = sentOf({ ...form, sourceKind: 'bestsellers' }, similar);
      expect('hideWhenSoldOut' in plain).toBe(false);
    });

    it('always hides a "bought together" row when the product is sold out', () => {
      const bought = related('bought-together', { hideWhenSoldOut: true });
      const form = formOf(bought, ZONE);
      expect(form.hideWhenSoldOut).toBe(true);
      expect(sentOf({ ...form, hideWhenSoldOut: false }, bought).hideWhenSoldOut).toBe(true);
      // A showcase saved before the switch existed still reads as on.
      expect(formOf(related('bought-together'), ZONE).hideWhenSoldOut).toBe(true);
      expect(formOf(related('similar'), ZONE).hideWhenSoldOut).toBe(false);
    });

    it('sends a related source as its bare kind', () => {
      for (const kind of ['similar', 'same-brand', 'same-seller', 'bought-together', 'picked']) {
        const from = related(kind);
        expect(sentOf(formOf(from, ZONE), from).source).toEqual({ kind });
        expect(hasErrors(validate(formOf(from, ZONE), ZONE, 'product'))).toBe(false);
      }
    });

    it('offers a related fallback only beside a related source, never "similar" for "bought together"', () => {
      expect(relatedFallbacksOf('bestsellers')).toEqual([]);
      expect(relatedFallbacksOf('similar')).toEqual(['similar', 'same-brand', 'same-seller']);
      expect(relatedFallbacksOf('bought-together')).toEqual(['same-brand', 'same-seller']);
      expect(relatedFallbacksOf('picked')).toEqual(['similar', 'same-brand', 'same-seller']);
      expect(fallbackAfterSourceChange('same-seller', 'bought-together')).toBe('same-seller');
      expect(fallbackAfterSourceChange('similar', 'bought-together')).toBe('');
      expect(fallbackAfterSourceChange('same-brand', 'bestsellers')).toBe('');
      expect(fallbackAfterSourceChange('new-arrivals', 'bestsellers')).toBe('new-arrivals');
      expect(fallbackAfterSourceChange('kept', 'bestsellers')).toBe('kept');
    });

    it('reads and writes a related fallback as a kind the form edits', () => {
      const from = related('bought-together', {
        hideWhenSoldOut: true,
        fallback: { source: { kind: 'same-seller' }, title: 'More from this seller' },
      });
      const form = formOf(from, ZONE);
      expect(form.fallbackKind).toBe('same-seller');
      expect(sentOf(form, from).fallback).toEqual({
        source: { kind: 'same-seller' },
        title: 'More from this seller',
      });
    });
  });
});
