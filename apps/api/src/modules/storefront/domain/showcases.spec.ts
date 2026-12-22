import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import { parseModuleConfig } from './modules';
import { addPlacement, defaultPlacements, showcaseRefs } from './placements';
import {
  claimChecks,
  colourChecks,
  contrastRatio,
  defaultConfig,
  draftChecks,
  MAX_SHOWCASES_PER_PAGE,
  parseConfig,
  parseDraft,
  parseNewShowcase,
  parseWindow,
  readConfig,
  RELATED_SOURCES,
  showcaseStatusOf,
  SOURCE_KINDS,
  storedConfig,
  usesRelatedSource,
  type ShowcaseConfig,
  type ShowcaseContent,
} from './showcases';
import { templateOf } from './templates';

// Showcases (design v5): the closed settings schema per content type, the derived status, the
// title claims and colour contrast that stop a publish, and the page module that only names a
// showcase.

const T0 = Temporal.Instant.from('2026-12-22T00:00:00Z');
const parse = (value: string) => Temporal.Instant.from(value);
const ID = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const problemsOf = (content: ShowcaseContent, value: unknown) => {
  const parsed = parseConfig(content, value);
  return parsed.ok ? [] : parsed.problems.map((p) => `${p.path}:${p.code}`);
};
const product = (overrides: Record<string, unknown> = {}) => ({
  ...storedConfig(defaultConfig('product')),
  ...overrides,
});
const configOf = (content: ShowcaseContent, value: unknown): ShowcaseConfig => {
  const parsed = parseConfig(content, value);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  return parsed.value;
};

describe('showcase settings', () => {
  it.each(['product', 'brand', 'category'] as const)(
    'reads back the default settings of a %s showcase unchanged',
    (content) => {
      const stored = storedConfig(defaultConfig(content));
      expect(readConfig(content, stored)).toEqual(defaultConfig(content));
      expect(readConfig(content, JSON.parse(JSON.stringify(stored)))).toEqual(
        defaultConfig(content),
      );
    },
  );

  it('offers each content type only its own layouts and sources', () => {
    expect(
      problemsOf('brand', { ...storedConfig(defaultConfig('brand')), layout: 'grid' }),
    ).toEqual(['config.layout:enum']);
    expect(
      problemsOf('category', { ...storedConfig(defaultConfig('category')), layout: 'grid' }),
    ).toEqual([]);
    expect(
      problemsOf('brand', {
        ...storedConfig(defaultConfig('brand')),
        source: { kind: 'specials' },
      }),
    ).toEqual(['config.source.kind:enum']);
    expect(problemsOf('product', product({ layout: 'tile-row' }))).toEqual(['config.layout:enum']);
  });

  it('refuses settings that do not belong to the content, and unknown keys', () => {
    const brand = storedConfig(defaultConfig('brand'));
    expect(problemsOf('brand', { ...brand, filters: { specialsOnly: true } })).toEqual([
      'config.filters:not-allowed',
    ]);
    expect(problemsOf('brand', { ...brand, perSellerLimit: 2 })).toEqual([
      'config.perSellerLimit:not-allowed',
    ]);
    expect(problemsOf('brand', { ...brand, card: { rating: false } })).toEqual([
      'config.card:not-allowed',
    ]);
    expect(problemsOf('product', product({ html: '<b>x</b>' }))).toEqual([
      'config.html:unknown-field',
    ]);
    expect(problemsOf('product', product({ source: { kind: 'specials', window: '7d' } }))).toEqual([
      'config.source.window:unknown-field',
    ]);
  });

  it('takes the icons of the picker, keeps the old keys, and refuses any other name', () => {
    for (const icon of ['flame', 'percent', 'star', 'new', 'brand', 'gift', 'spices', 'none']) {
      expect(problemsOf('product', product({ icon }))).toEqual([]);
    }
    expect(configOf('product', product({ icon: 'gift' })).icon).toBe('gift');
    for (const icon of ['bolt', 'Flame', '', 7, null]) {
      expect(problemsOf('product', product({ icon })).length).toBeGreaterThan(0);
    }
  });

  it('shows rank numbers only for products really sold in a window', () => {
    expect(problemsOf('product', product({ layout: 'ranked-list' }))).toEqual([]);
    expect(
      problemsOf('product', product({ layout: 'ranked-list', source: { kind: 'new-arrivals' } })),
    ).toEqual(['config.layout:needs-bestsellers']);
    expect(problemsOf('product', product({ layout: 'ranked-list', order: 'cheapest' }))).toEqual([
      'config.order:not-allowed',
    ]);
  });

  it('orders by ending soonest only when the products have an end (specials)', () => {
    expect(problemsOf('product', product({ order: 'ending-soonest' }))).toEqual([
      'config.order:needs-specials',
    ]);
    expect(
      problemsOf('product', product({ order: 'ending-soonest', source: { kind: 'specials' } })),
    ).toEqual([]);
  });

  it('keeps the limits of the design: 4 to 24 products, 4 to 16 categories, 1 to 3 rows', () => {
    expect(problemsOf('product', product({ limit: 3 }))).toEqual(['config.limit:range']);
    expect(problemsOf('product', product({ limit: 25 }))).toEqual(['config.limit:range']);
    expect(
      problemsOf('category', { ...storedConfig(defaultConfig('category')), limit: 17 }),
    ).toEqual(['config.limit:range']);
    expect(problemsOf('product', product({ layout: 'grid', rows: 4 }))).toEqual([
      'config.rows:range',
    ]);
    expect(problemsOf('product', product({ rows: 2 }))).toEqual(['config.rows:not-allowed']);
  });

  it('takes a custom colour only as #RRGGBB, never CSS text', () => {
    expect(
      problemsOf('product', product({ colour: { preset: 'custom', background: 'red' } })),
    ).toEqual(['config.colour.background:format']);
    expect(
      problemsOf(
        'product',
        product({ colour: { preset: 'custom', background: '#fff; background:url(x)' } }),
      ),
    ).toEqual(['config.colour.background:format']);
    const ok = configOf(
      'product',
      product({ colour: { preset: 'custom', background: '#1a7f37' } }),
    );
    expect(ok.colour).toEqual({ preset: 'custom', background: '#1A7F37', text: 'auto' });
  });

  it('links "Show all" only to a page of the site', () => {
    expect(
      problemsOf('product', product({ showAll: { kind: 'path', path: 'https://evil.example' } })),
    ).toEqual(['config.showAll.path:format']);
    expect(problemsOf('product', product({ showAll: { kind: 'path', path: '/offers' } }))).toEqual(
      [],
    );
  });

  it('takes a fallback only for products, and never a hand-picked or page source', () => {
    expect(
      problemsOf('product', product({ fallback: { source: { kind: 'chosen' }, title: null } })),
    ).toEqual(['config.fallback.source.kind:enum']);
    expect(
      problemsOf('product', product({ fallback: { source: { kind: 'specials' }, title: null } })),
    ).toEqual([]);
    expect(
      problemsOf('brand', {
        ...storedConfig(defaultConfig('brand')),
        fallback: { source: { kind: 'specials' }, title: null },
      }),
    ).toEqual(['config.fallback:not-allowed']);
  });
});

describe('showcase checks before a publish', () => {
  it.each([
    ['Up to 50% off', 'title-claims-percent'],
    ['تخفیف ۳۰ درصد', 'title-claims-percent'],
    ['The cheapest in town', 'title-claims-cheapest'],
    ['Ends tonight', 'title-claims-end-time'],
    ['Only 3 hours left', 'title-claims-end-time'],
  ])('blocks the title "%s" (%s)', (title, code) => {
    const config = configOf('product', product({ title }));
    expect(claimChecks(config)).toEqual([{ code, severity: 'block', path: 'config.title' }]);
  });

  it('lets a plain title through', () => {
    expect(claimChecks(configOf('product', product({ title: 'Summer picks' })))).toEqual([]);
  });

  it('blocks a custom colour whose text reads below 4.5:1', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    const low = configOf(
      'product',
      product({ colour: { preset: 'custom', background: '#777777', text: '#888888' } }),
    );
    expect(colourChecks(low)).toEqual([
      { code: 'colour-contrast-low', severity: 'block', path: 'config.colour' },
    ]);
    const auto = configOf(
      'product',
      product({ colour: { preset: 'custom', background: '#777777' } }),
    );
    expect(colourChecks(auto)).toEqual([]);
  });

  it('needs the minimum of hand-picked items, and warns about a ranked source without fallback', () => {
    const chosen = configOf('product', product({ source: { kind: 'chosen' }, minimum: 4 }));
    expect(draftChecks(chosen, { chosen: [ID(1)], pinned: [], excluded: [] })).toEqual([
      { code: 'chosen-too-few', severity: 'block', path: 'chosen' },
      { code: 'time-left-without-end', severity: 'warn', path: 'config.card.timeLeft' },
    ]);
    const ranked = configOf('product', product());
    expect(
      draftChecks(ranked, { chosen: [], pinned: [], excluded: [] }).map((c) => c.code),
    ).toEqual(['ranked-without-fallback', 'time-left-without-end']);
  });

  it.each(['for-you', 'recently-viewed'] as const)(
    'takes the personal source %s on a carousel or grid, with no shared settings',
    (kind) => {
      const personal = (overrides: Record<string, unknown> = {}) =>
        product({ source: { kind }, ...overrides });
      expect(problemsOf('product', personal())).toEqual([]);
      expect(problemsOf('product', personal({ layout: 'grid', rows: 2 }))).toEqual([]);
      expect(problemsOf('product', personal({ layout: 'deal-band' }))).toEqual([
        'config.layout:not-allowed',
      ]);
      expect(problemsOf('product', personal({ layout: 'ranked-list' }))).toEqual([
        'config.layout:not-allowed',
        'config.layout:needs-bestsellers',
      ]);
      expect(problemsOf('product', personal({ order: 'cheapest' }))).toEqual([
        'config.order:not-allowed',
      ]);
      expect(problemsOf('product', personal({ perSellerLimit: 2 }))).toEqual([
        'config.perSellerLimit:not-allowed',
      ]);
      expect(
        problemsOf(
          'product',
          personal({ fallback: { source: { kind: 'specials' }, title: null } }),
        ),
      ).toEqual(['config.fallback:not-allowed']);
      expect(
        problemsOf(
          'product',
          personal({
            filters: { ...defaultConfig('product').filters, priceMax: 500 },
          }),
        ),
      ).toEqual(['config.filters:not-allowed']);
      // Never a fallback source, and never brand or category content.
      expect(
        problemsOf('product', product({ fallback: { source: { kind }, title: null } })),
      ).toEqual(['config.fallback.source.kind:enum']);
      expect(
        problemsOf('brand', { ...storedConfig(defaultConfig('brand')), source: { kind } }),
      ).toEqual(['config.source.kind:enum']);
      const config = configOf('product', personal());
      expect(draftChecks(config, { chosen: [], pinned: [], excluded: [] })).toContainEqual({
        code: 'personal-shown-with-consent',
        severity: 'warn',
        path: 'config.source',
      });
    },
  );
});

describe('sources related to the open product (related products design v2)', () => {
  it.each(['similar', 'same-brand', 'same-seller'] as const)(
    'takes %s with the sold-out switch off by default, and as a fallback',
    (kind) => {
      expect(configOf('product', product({ source: { kind } })).hideWhenSoldOut).toBe(false);
      expect(
        configOf('product', product({ source: { kind }, hideWhenSoldOut: true })).hideWhenSoldOut,
      ).toBe(true);
      expect(problemsOf('product', product({ source: { kind }, hideWhenSoldOut: 'yes' }))).toEqual([
        'config.hideWhenSoldOut:type',
      ]);
      expect(
        problemsOf('product', product({ fallback: { source: { kind }, title: null } })),
      ).toEqual([]);
      expect(
        problemsOf('brand', { ...storedConfig(defaultConfig('brand')), source: { kind } }),
      ).toEqual(['config.source.kind:enum']);
    },
  );

  it('always hides "bought together" for a sold-out product and never falls back to "similar"', () => {
    const bought = (overrides: Record<string, unknown> = {}) =>
      product({ source: { kind: 'bought-together' }, ...overrides });
    expect(configOf('product', bought()).hideWhenSoldOut).toBe(true);
    expect(problemsOf('product', bought({ hideWhenSoldOut: false }))).toEqual([
      'config.hideWhenSoldOut:always-on',
    ]);
    expect(
      problemsOf('product', bought({ fallback: { source: { kind: 'similar' }, title: null } })),
    ).toEqual(['config.fallback.source.kind:not-allowed']);
    // Its fallback is its complement, the same seller, under its own title.
    expect(
      problemsOf(
        'product',
        bought({ fallback: { source: { kind: 'same-seller' }, title: 'More from this store' } }),
      ),
    ).toEqual([]);
    // "Bought together" is a title for real pairs only: never a fallback.
    expect(
      problemsOf(
        'product',
        product({ fallback: { source: { kind: 'bought-together' }, title: null } }),
      ),
    ).toEqual(['config.fallback.source.kind:enum']);
  });

  it('keeps the sold-out switch to related sources and leaves other settings unchanged', () => {
    expect(problemsOf('product', product({ hideWhenSoldOut: true }))).toEqual([
      'config.hideWhenSoldOut:not-allowed',
    ]);
    expect(problemsOf('product', product({ hideWhenSoldOut: null }))).toEqual([]);
    expect('hideWhenSoldOut' in configOf('product', product())).toBe(false);
    // A related fallback does not make the switch the showcase's own.
    expect(
      'hideWhenSoldOut' in
        configOf('product', product({ fallback: { source: { kind: 'similar' }, title: null } })),
    ).toBe(false);
  });

  it('knows which settings need the product page', () => {
    expect(usesRelatedSource(configOf('product', product()))).toBe(false);
    expect(usesRelatedSource(configOf('product', product({ source: { kind: 'similar' } })))).toBe(
      true,
    );
    expect(
      usesRelatedSource(
        configOf('product', product({ fallback: { source: { kind: 'same-brand' }, title: null } })),
      ),
    ).toBe(true);
    expect(SOURCE_KINDS).toEqual(expect.arrayContaining([...RELATED_SOURCES]));
  });

  it('gives the product page one showcase slot before the reviews, and keeps the one below', () => {
    const slots = templateOf('system.product').slots.map((slot) => [slot.key, slot.max]);
    expect(slots).toEqual([
      ['details', 0],
      ['after-details', 1],
      ['below', 3],
    ]);
    expect(templateOf('system.product').slots[1]!.modules).toEqual(['showcase']);
  });
});

describe('showcase draft body', () => {
  const body = (overrides: Record<string, unknown> = {}) => ({
    config: product(),
    ...overrides,
  });

  it('pins only on an automatic, unranked product source, and excludes only from one', () => {
    const pinned = parseDraft('product', body({ pinned: [ID(1)] }), parse);
    expect(pinned.ok).toBe(true);
    const ranked = parseDraft(
      'product',
      body({ config: product({ layout: 'ranked-list' }), pinned: [ID(1)] }),
      parse,
    );
    expect(ranked.ok ? [] : ranked.problems).toEqual([{ path: 'pinned', code: 'not-allowed' }]);
    const chosen = parseDraft(
      'product',
      body({ config: product({ source: { kind: 'chosen' } }), excluded: [ID(2)] }),
      parse,
    );
    expect(chosen.ok ? [] : chosen.problems).toEqual([{ path: 'excluded', code: 'not-allowed' }]);
  });

  it('neither pins nor leaves out products of a personal source', () => {
    const config = product({ source: { kind: 'recently-viewed' } });
    const pinned = parseDraft('product', body({ config, pinned: [ID(1)] }), parse);
    expect(pinned.ok ? [] : pinned.problems).toEqual([{ path: 'pinned', code: 'not-allowed' }]);
    const excluded = parseDraft('product', body({ config, excluded: [ID(2)] }), parse);
    expect(excluded.ok ? [] : excluded.problems).toEqual([
      { path: 'excluded', code: 'not-allowed' },
    ]);
  });

  it('refuses duplicate ids, and hand-picked items on an automatic source', () => {
    const dup = parseDraft('product', body({ pinned: [ID(1), ID(1)] }), parse);
    expect(dup.ok ? [] : dup.problems).toEqual([{ path: 'pinned', code: 'duplicate' }]);
    const chosen = parseDraft('product', body({ chosen: [ID(1)] }), parse);
    expect(chosen.ok ? [] : chosen.problems).toEqual([{ path: 'chosen', code: 'not-allowed' }]);
  });

  it('takes a window whose end is after its start', () => {
    expect(
      parseWindow({ startsAt: T0.toString(), endsAt: T0.subtract({ hours: 1 }).toString() }, parse),
    ).toEqual({ ok: false, problems: [{ path: 'window.endsAt', code: 'before-start' }] });
    expect(parseWindow({ startsAt: null, endsAt: null }, parse)).toEqual({
      ok: true,
      value: { startsAt: null, endsAt: null },
    });
  });

  it('creates a showcase of one of the three content types', () => {
    expect(parseNewShowcase({ internalName: 'Home deals', content: 'product' }).ok).toBe(true);
    const wrong = parseNewShowcase({ internalName: 'x', content: 'slide' });
    expect(wrong.ok ? [] : wrong.problems).toEqual([{ path: 'content', code: 'enum' }]);
  });
});

describe('showcase status', () => {
  const at = (state: 'draft' | 'live' | 'paused' | 'archived', hours?: [number, number]) =>
    showcaseStatusOf(
      {
        state,
        startsAt: hours === undefined ? null : T0.add({ hours: hours[0] }),
        endsAt: hours === undefined ? null : T0.add({ hours: hours[1] }),
      },
      T0,
    );

  it('derives scheduled and ended from the window of a live showcase only', () => {
    expect(at('live')).toBe('live');
    expect(at('live', [1, 2])).toBe('scheduled');
    expect(at('live', [-2, 0])).toBe('ended');
    expect(at('paused', [-2, 0])).toBe('paused');
    expect(at('draft', [1, 2])).toBe('draft');
  });
});

describe('the showcase page module', () => {
  it('holds only a showcase id, and categories only with a category page in mind', () => {
    expect(parseModuleConfig('showcase', { showcaseId: ID(5) })).toEqual({
      ok: true,
      config: { showcaseId: ID(5) },
    });
    const bad = parseModuleConfig('showcase', { showcaseId: ID(5), source: { kind: 'specials' } });
    expect(bad.ok).toBe(false);
    const subcats = parseModuleConfig('showcase', {
      showcaseId: ID(5),
      includeSubcategories: true,
    });
    expect(subcats.ok).toBe(false);
  });

  it('refuses a ninth showcase on one page', () => {
    const home = templateOf('system.home');
    let n = 0;
    let placements = defaultPlacements(home, { title: 'Home' }, () => `p${(n += 1)}`);
    for (let i = 0; i < MAX_SHOWCASES_PER_PAGE; i += 1) {
      const added = addPlacement(
        home,
        placements,
        'main',
        { module: 'showcase', config: { showcaseId: ID(100 + i) } },
        `s${i}`,
      );
      if (!added.ok) throw new Error(JSON.stringify(added.error));
      placements = added.value;
    }
    expect(showcaseRefs(placements)).toHaveLength(MAX_SHOWCASES_PER_PAGE);
    expect(
      addPlacement(
        home,
        placements,
        'main',
        { module: 'showcase', config: { showcaseId: ID(200) } },
        'extra',
      ),
    ).toEqual({ ok: false, error: { code: 'storefront.page-showcases-full' } });
  });
});

describe('the body the admin panel sends to place a showcase', () => {
  it('is accepted by the parser (the panel specs assert they send this exact body)', () => {
    const body = JSON.parse(
      readFileSync(join(process.cwd(), '../../test/fixtures/showcase-placement-body.json'), 'utf8'),
    ) as { module: 'showcase'; config: unknown };
    expect(body.module).toBe('showcase');
    expect(parseModuleConfig(body.module, body.config).ok).toBe(true);
  });

  it('takes the showcase id alone and refuses an empty category list', () => {
    expect(parseModuleConfig('showcase', { showcaseId: ID(5) }).ok).toBe(true);
    // The panel once sent this and every placement failed with "count".
    const bad = parseModuleConfig('showcase', {
      showcaseId: ID(5),
      categoryIds: [],
      includeSubcategories: true,
    });
    expect(bad.ok).toBe(false);
  });
});
