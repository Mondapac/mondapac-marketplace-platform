import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import type { AppearanceLookDependencies } from '../storefront-dependencies';
import { FONT_CHOICES } from '../../domain/appearance-look';
import { saveLook, viewAdminLook, viewPublicLook } from './appearance-look-flow';
import { MemoryAppearanceLookStore } from './memory-appearance-look-store';

const T0 = Temporal.Instant.from('2026-12-17T00:00:00Z');

const GOOD = {
  primary: '#12355b',
  secondary: '#1d5f8a',
  highlight: '#ffd166',
  tint: '#e6eef6',
  text: '#0b1a2a',
  muted: '#4a5a6a',
  onAccent: 'text',
};

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('appearance look in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const account = (() => {
    const parsed = parseId(`01990000-0000-7000-8000-0000000000ed`);
    if (!parsed.ok) throw new Error('bad id');
    return parsed.value as Id<'Account'>;
  })();
  const contextIn = (
    target: MarketContext,
    population: 'admin' | 'customer' = 'admin',
  ): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: account,
        sessionId: account as unknown as Id<'Session'>,
        sellerId: null,
      }),
      `look-${target.marketId.toLowerCase()}-abcdef`,
    );

  let store: MemoryAppearanceLookStore;
  let audit: { action: string; after?: unknown }[];
  let deps: AppearanceLookDependencies;
  /** The Market's languages by state, the default first; null: the list cannot be read. */
  let languages: [string, 'published' | 'draft' | 'turned-off'][] | null;

  beforeEach(() => {
    store = new MemoryAppearanceLookStore();
    audit = [];
    languages = [
      ['en', 'published'],
      ['fa', 'published'],
      ['ar', 'published'],
      ['de', 'draft'],
    ];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      appearanceLooks: store,
      audit: {
        record: (_c: CallContext, entry: { action: string; after?: unknown }) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(T0),
      contentLanguages: {
        contentLanguages: () =>
          Promise.resolve(
            languages?.map(([language, state], index) => ({
              code: language,
              nativeName: null,
              englishName: null,
              direction: null,
              state,
              isDefault: index === 0,
              writable: state !== 'turned-off',
            })) ?? null,
          ),
      },
      locales: {
        published: () =>
          (languages ?? []).filter(([, state]) => state === 'published').map(([l]) => l),
      },
    };
  });

  const base = {
    expectedVersion: 0,
    defaultPalette: 'B',
    buyerChoice: true,
    buyerPalettes: ['B', 'A', 'C', 'D'],
    customPalettes: [] as unknown[],
    corners: 'soft',
    textSize: 'standard',
    fonts: { enHeading: 'default', enBody: 'default', fa: 'default', ar: 'default' },
  };
  const save = (body: Record<string, unknown>, target: MarketContext = market) =>
    saveLook(deps, contextIn(target), { ...base, ...body });
  const custom = (over: Record<string, unknown> = {}, colors: Record<string, unknown> = {}) => ({
    code: 'P1',
    name: 'Ocean',
    archived: false,
    colors: { ...GOOD, ...colors },
    ...over,
  });
  const fieldsOf = (result: Awaited<ReturnType<typeof save>>) =>
    !result.ok && result.error.code === 'validation.failed' ? result.error.fields : [];

  it('shows the look the site ships with before the first save', async () => {
    const result = await viewPublicLook(deps, contextIn(market, 'customer'));
    expect(result.ok && result.value).toMatchObject({
      version: 0,
      defaultPalette: 'B',
      buyerChoice: true,
      shape: { corners: 'soft', textSize: 'standard', radii: { card: 5, tile: 14, hero: 18 } },
    });
    expect(result.ok && result.value.palettes.map((p) => p.code)).toEqual(['B', 'A', 'C', 'D']);
    expect(result.ok && 'fontChoices' in result.value).toBe(false);
  });

  it('refuses anyone who is not an admin', async () => {
    expect(await viewAdminLook(deps, contextIn(market, 'customer'))).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    const saved = await saveLook(deps, contextIn(market, 'customer'), base);
    expect(saved).toEqual({ ok: false, error: { code: 'access.denied' } });
  });

  it('saves a custom palette that is readable, audits once and publishes at once', async () => {
    const result = await save({
      customPalettes: [custom()],
      defaultPalette: 'P1',
      buyerPalettes: ['P1', 'B'],
      corners: 'round',
      textSize: 'larger',
    });
    expect(result.ok && result.value.version).toBe(1);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe('storefront.appearance.changed');
    const pub = await viewPublicLook(deps, contextIn(market, 'customer'));
    expect(pub.ok && pub.value).toMatchObject({
      defaultPalette: 'P1',
      shape: { corners: 'round', textScale: 1.08, radii: { card: 10, tile: 20, hero: 24 } },
    });
    expect(pub.ok && pub.value.palettes.find((p) => p.code === 'P1')).toMatchObject({
      name: 'Ocean',
      builtIn: false,
      buyerChoosable: true,
    });
    // The other Market keeps the shipped look.
    const elsewhere = await viewPublicLook(deps, contextIn(other, 'customer'));
    expect(elsewhere.ok && elsewhere.value.version).toBe(0);
  });

  it('blocks Save when a colour pair is hard to read', async () => {
    const result = await save({
      customPalettes: [custom({}, { primary: '#f2a93b', muted: '#cccccc' })],
    });
    expect(fieldsOf(result)).toEqual([
      { path: 'customPalettes.0.colors.primary', code: 'contrast' },
      { path: 'customPalettes.0.colors.muted', code: 'contrast' },
    ]);
    expect(store.versions.size).toBe(0);
  });

  it('refuses colours that are not #rrggbb', async () => {
    for (const bad of ['red', '#fff', 'url(x)', '#12355b;}', 5]) {
      const result = await save({ customPalettes: [custom({}, { primary: bad })] });
      expect(fieldsOf(result)).toEqual([
        { path: 'customPalettes.0.colors.primary', code: 'format' },
      ]);
    }
  });

  it('refuses unknown keys, bad codes, duplicates, names and more than eight palettes', async () => {
    expect(fieldsOf(await save({ extra: 1 }))).toEqual([{ path: 'extra', code: 'unknown' }]);
    expect(fieldsOf(await save({ customPalettes: [custom({ code: 'A' })] }))).toEqual([
      { path: 'customPalettes.0.code', code: 'value' },
    ]);
    expect(fieldsOf(await save({ customPalettes: [custom(), custom()] }))).toEqual([
      { path: 'customPalettes.1.code', code: 'duplicate' },
    ]);
    expect(fieldsOf(await save({ customPalettes: [custom({ name: ' ' })] }))).toEqual([
      { path: 'customPalettes.0.name', code: 'length' },
    ]);
    const nine = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9'].map((c) =>
      custom({ code: c }),
    );
    expect(fieldsOf(await save({ customPalettes: nine }))).toEqual([
      { path: 'customPalettes', code: 'too-many' },
    ]);
  });

  it('keeps the default and the buyer list to live palettes', async () => {
    expect(fieldsOf(await save({ defaultPalette: 'P3' }))).toEqual([
      { path: 'defaultPalette', code: 'value' },
    ]);
    expect(
      fieldsOf(await save({ customPalettes: [custom({ archived: true })], defaultPalette: 'P1' })),
    ).toEqual([{ path: 'defaultPalette', code: 'value' }]);
    expect(fieldsOf(await save({ buyerPalettes: ['B', 'Z'] }))).toEqual([
      { path: 'buyerPalettes', code: 'value' },
    ]);
    expect(fieldsOf(await save({ buyerPalettes: [] }))).toEqual([
      { path: 'buyerPalettes', code: 'required' },
    ]);
    // Switching buyer choice off needs no list.
    expect((await save({ buyerChoice: false, buyerPalettes: [] })).ok).toBe(true);
  });

  it('accepts only ids of the closed lists for corners, text size and fonts', async () => {
    expect(fieldsOf(await save({ corners: 'pill' }))).toEqual([{ path: 'corners', code: 'value' }]);
    expect(fieldsOf(await save({ textSize: 'huge' }))).toEqual([
      { path: 'textSize', code: 'value' },
    ]);
    expect(fieldsOf(await save({ fonts: { ...base.fonts, fa: 'comic-sans' } }))).toEqual([
      { path: 'fonts.fa', code: 'value' },
    ]);
  });

  it('saves a font of the list per role, only from its own list', async () => {
    const fonts = { enHeading: 'lora', enBody: 'inter', fa: 'plex-arabic', ar: 'cairo' };
    expect((await save({ fonts })).ok).toBe(true);
    const seen = await viewPublicLook(deps, contextIn(market, 'customer'));
    expect(seen.ok && seen.value.fonts).toEqual(fonts);
    // Lora is a heading only, and Naskh is for Arabic only (design review 17 Dec).
    expect(
      fieldsOf(await save({ expectedVersion: 1, fonts: { ...fonts, enBody: 'lora' } })),
    ).toEqual([{ path: 'fonts.enBody', code: 'value' }]);
    expect(
      fieldsOf(await save({ expectedVersion: 1, fonts: { ...fonts, fa: 'noto-naskh' } })),
    ).toEqual([{ path: 'fonts.fa', code: 'value' }]);
    expect((await save({ expectedVersion: 1, fonts: { ...fonts, ar: 'noto-naskh' } })).ok).toBe(
      true,
    );
  });

  it('keeps every font id inside the column CHECK pattern, so a new id needs no migration', () => {
    for (const ids of Object.values(FONT_CHOICES)) {
      for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]{0,31}$/u);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids[0]).toBe('default');
    }
  });

  it('refuses a stale version and does not drop a saved palette', async () => {
    expect((await save({ customPalettes: [custom()] })).ok).toBe(true);
    const stale = await save({ expectedVersion: 0, customPalettes: [custom()], corners: 'sharp' });
    expect(stale).toEqual({ ok: false, error: { code: 'storefront.conflict' } });
    const dropped = await save({ expectedVersion: 1, customPalettes: [] });
    expect(fieldsOf(dropped)).toEqual([{ path: 'customPalettes', code: 'removed' }]);
    // Archiving is the way out; buyers then fall back, and the public list hides it.
    const archived = await save({
      expectedVersion: 1,
      customPalettes: [custom({ archived: true })],
    });
    expect(archived.ok).toBe(true);
    const pub = await viewPublicLook(deps, contextIn(market, 'customer'));
    expect(pub.ok && pub.value.palettes.some((p) => p.code === 'P1')).toBe(false);
    const admin = await viewAdminLook(deps, contextIn(market));
    expect(admin.ok && admin.value.palettes.find((p) => p.code === 'P1')?.archived).toBe(true);
  });

  it('lets the default move off a palette in the same save that archives it', async () => {
    expect(
      (await save({ customPalettes: [custom()], defaultPalette: 'P1', buyerPalettes: ['P1', 'B'] }))
        .ok,
    ).toBe(true);
    // Archiving a palette that is still the default or still offered to buyers is refused...
    const stillDefault = await save({
      expectedVersion: 1,
      customPalettes: [custom({ archived: true })],
      defaultPalette: 'P1',
      buyerPalettes: ['P1', 'B'],
    });
    expect(fieldsOf(stillDefault)).toEqual([
      { path: 'defaultPalette', code: 'value' },
      { path: 'buyerPalettes', code: 'value' },
    ]);
    // ...and accepted once both name another palette; buyers then see the new default.
    const moved = await save({
      expectedVersion: 1,
      customPalettes: [custom({ archived: true })],
      defaultPalette: 'A',
      buyerPalettes: ['A', 'B'],
    });
    expect(moved.ok).toBe(true);
    const pub = await viewPublicLook(deps, contextIn(market, 'customer'));
    expect(pub.ok && pub.value.defaultPalette).toBe('A');
    expect(pub.ok && pub.value.palettes.map((p) => p.code)).toEqual(['B', 'A', 'C', 'D']);
  });

  it('leaves archived colours unchecked (the gate runs again when it is brought back)', async () => {
    expect((await save({ customPalettes: [custom()] })).ok).toBe(true);
    const bad = { primary: '#f2a93b' };
    const archived = await save({
      expectedVersion: 1,
      customPalettes: [custom({ archived: true }, bad)],
    });
    expect(archived.ok).toBe(true);
    const back = await save({ expectedVersion: 2, customPalettes: [custom({}, bad)] });
    expect(fieldsOf(back)).toEqual([{ path: 'customPalettes.0.colors.primary', code: 'contrast' }]);
  });

  it('shows the public side nothing of who changed the look, or the admin-only font list', async () => {
    expect((await save({ customPalettes: [custom()] })).ok).toBe(true);
    const pub = await viewPublicLook(deps, contextIn(market, 'customer'));
    const text = JSON.stringify(pub.ok ? pub.value : null);
    expect(text).not.toMatch(/changedBy|changedAt|fontChoices|accountId/u);
    const admin = await viewAdminLook(deps, contextIn(market));
    expect(admin.ok && admin.value.fontChoices).toBeDefined();
  });

  describe('the language picker of the store header', () => {
    const offered = async () => {
      const pub = await viewPublicLook(deps, contextIn(market, 'customer'));
      return pub.ok ? pub.value.headerLanguages : null;
    };
    const ticks = async () => {
      const admin = await viewAdminLook(deps, contextIn(market));
      return admin.ok ? admin.value.pickerLanguages : null;
    };

    it('is on with the published starting languages, and offers the default and the ticked ones', async () => {
      expect(await offered()).toEqual(['en', 'fa', 'ar']);
      const admin = await viewAdminLook(deps, contextIn(market));
      expect(admin.ok && admin.value).toMatchObject({
        languagePicker: true,
        pickerLanguages: ['ar', 'fa', 'hi', 'zh'],
        siteLanguages: ['en', 'fa', 'ar'],
      });
      const saved = await save({ languagePicker: true, pickerLanguages: ['fa'] });
      expect(saved.ok && saved.value).toMatchObject({
        version: 1,
        languagePicker: true,
        pickerLanguages: ['fa'],
      });
      expect(audit[0]?.after).toEqual({ version: 1, changed: ['header'] });
      expect(await offered()).toEqual(['en', 'fa']);
      // The other Market has its own switch.
      const elsewhere = await viewPublicLook(deps, contextIn(other, 'customer'));
      expect(elsewhere.ok && elsewhere.value.headerLanguages).toEqual(['en', 'fa', 'ar']);
      const off = await save({ expectedVersion: 1, languagePicker: false });
      expect(off.ok).toBe(true);
      expect(await offered()).toEqual([]);
    });

    it('takes only languages published on the site, never the default', async () => {
      for (const language of ['de', 'el', 'en']) {
        const refused = await save({ languagePicker: true, pickerLanguages: ['fa', language] });
        expect(fieldsOf(refused)).toEqual([{ path: 'pickerLanguages', code: 'value' }]);
      }
      expect(store.versions.size).toBe(0);
    });

    it('refuses what is not a list of language codes', async () => {
      for (const [value, problemCode] of [
        ['fa', 'type'],
        [['fa', 'fa'], 'value'],
        [['FA'], 'value'],
        [['fa-IR'], 'value'],
        [[7], 'value'],
        [Array(51).fill('fa'), 'too-many'],
      ] as const) {
        expect(fieldsOf(await save({ pickerLanguages: value }))).toEqual([
          { path: 'pickerLanguages', code: problemCode },
        ]);
      }
      expect(fieldsOf(await save({ languagePicker: 'yes' }))).toEqual([
        { path: 'languagePicker', code: 'type' },
      ]);
    });

    it('keeps the tick of a language that is turned off and counts it again later', async () => {
      expect((await save({ languagePicker: true, pickerLanguages: ['fa', 'ar'] })).ok).toBe(true);
      languages = [
        ['en', 'published'],
        ['fa', 'turned-off'],
        ['ar', 'published'],
      ];
      expect(await offered()).toEqual(['en', 'ar']);
      const other = await save({
        expectedVersion: 1,
        languagePicker: true,
        pickerLanguages: ['fa', 'ar'],
        corners: 'round',
      });
      expect(other.ok).toBe(true);
      languages[1] = ['fa', 'published'];
      expect(await offered()).toEqual(['en', 'fa', 'ar']);
    });

    it('does not tick a newly published language by itself', async () => {
      expect((await save({ languagePicker: true, pickerLanguages: ['fa'] })).ok).toBe(true);
      languages![3] = ['de', 'published'];
      expect(await offered()).toEqual(['en', 'fa']);
    });

    it('keeps the saved header when a save does not name it (an older panel)', async () => {
      expect((await save({ languagePicker: true, pickerLanguages: ['fa'] })).ok).toBe(true);
      expect((await save({ expectedVersion: 1, corners: 'round' })).ok).toBe(true);
      expect(await ticks()).toEqual(['fa']);
      expect(await offered()).toEqual(['en', 'fa']);
    });

    it('saves the rest, but no new tick, while the languages cannot be read', async () => {
      expect((await save({ languagePicker: true, pickerLanguages: ['fa'] })).ok).toBe(true);
      languages = null;
      const rest = await save({
        expectedVersion: 1,
        languagePicker: true,
        pickerLanguages: ['fa'],
        corners: 'round',
      });
      expect(rest.ok && rest.value.siteLanguages).toBeNull();
      const tick = await save({
        expectedVersion: 2,
        languagePicker: true,
        pickerLanguages: ['fa', 'ar'],
      });
      expect(tick).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    });

    it('shows buyers neither the switch nor the ticks', async () => {
      expect((await save({ languagePicker: true, pickerLanguages: ['fa'] })).ok).toBe(true);
      const pub = await viewPublicLook(deps, contextIn(market, 'customer'));
      expect(JSON.stringify(pub)).not.toMatch(/languagePicker|pickerLanguages|siteLanguages/u);
    });
  });

  it('writes nothing and no audit when nothing changed', async () => {
    const result = await save({});
    expect(result.ok && result.value.version).toBe(0);
    expect(audit).toHaveLength(0);
  });
});
