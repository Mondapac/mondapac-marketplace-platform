import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import { AttributeFamily, coreUpgradeOf, foodFactsUpgradeOf } from './attribute-family';
import { FOOD_FACTS_ATTRIBUTES, FOOD_FACTS_GROUP } from './food-facts';

const NOW = Temporal.Instant.from('2026-10-08T00:00:00Z');
const entry = (code: string) => ({ code, required: false, isVariantOption: false });
const input = (overrides: Partial<Parameters<typeof AttributeFamily.create>[0]> = {}) => ({
  id: 'f1' as Id<'AttributeFamily'>,
  revisionId: 'fr1' as Id<'AttributeFamilyRevision'>,
  marketId: 'ZZ' as MarketId,
  code: 'default',
  groups: [{ groupCode: 'general', attributes: [entry('brand'), entry('colour')] }],
  createdByKind: 'seed' as const,
  now: NOW,
  ...overrides,
});

describe('AttributeFamily.create', () => {
  it('builds an active family at version 1', () => {
    const result = AttributeFamily.create(input());
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.state).toMatchObject({ status: 'active', version: 1, revisionNo: 1 });
  });

  it.each([
    ['a bad family code', { code: 'Default' }, 'attribute-family.code-invalid'],
    [
      'a bad group code',
      { groups: [{ groupCode: '1x', attributes: [] }] },
      'attribute-family.group-invalid',
    ],
    [
      'a repeated group',
      {
        groups: [
          { groupCode: 'g1', attributes: [] },
          { groupCode: 'g1', attributes: [] },
        ],
      },
      'attribute-family.group-repeated',
    ],
    [
      'a bad attribute code',
      { groups: [{ groupCode: 'g1', attributes: [entry('Bad')] }] },
      'attribute-family.attribute-invalid',
    ],
    [
      'an attribute in two groups',
      {
        groups: [
          { groupCode: 'g1', attributes: [entry('brand')] },
          { groupCode: 'g2', attributes: [entry('brand')] },
        ],
      },
      'attribute-family.attribute-repeated',
    ],
  ] as const)('refuses %s', (_label, overrides, code) => {
    const result = AttributeFamily.create(input(overrides));
    expect(result.ok ? null : result.error.code).toBe(code);
  });
});

describe('AttributeFamily written by an admin (attributes A4)', () => {
  const group = (
    groupCode: string,
    attributes: readonly { code: string; level: 'required' | 'recommended' | 'optional' }[],
  ) => ({
    groupCode,
    names: { 'en-AU': groupCode },
    attributes: attributes.map(({ code, level }) => ({
      code,
      level,
      required: level === 'required',
      isVariantOption: false,
    })),
  });
  const core = () =>
    group('core', [
      { code: 'brand', level: 'required' },
      { code: 'country-of-origin', level: 'optional' },
      { code: 'manufacturer', level: 'optional' },
    ]);
  const content = (
    overrides: Partial<Parameters<typeof AttributeFamily.createByAdmin>[0]['content']> = {},
  ) => ({
    names: { 'en-AU': 'Pantry' },
    groups: [core(), group('details', [{ code: 'pack-size', level: 'recommended' }])],
    ...overrides,
  });
  const make = (c = content()) =>
    AttributeFamily.createByAdmin({
      id: 'f1' as Id<'AttributeFamily'>,
      revisionId: 'fr1' as Id<'AttributeFamilyRevision'>,
      marketId: 'AU' as MarketId,
      code: 'pantry',
      content: c,
      defaultLocale: 'en-AU',
      now: NOW,
    });

  it('builds an active admin family at version 1 with its names', () => {
    const result = make();
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.state).toMatchObject({
      status: 'active',
      createdByKind: 'admin',
      version: 1,
      revisionNo: 1,
      names: { 'en-AU': 'Pantry' },
    });
  });

  it.each([
    [
      'no default-locale name',
      { names: { 'fa-IR': 'x' } },
      'attribute-family.default-name-required',
    ],
    [
      'an invisible character in a name',
      { names: { 'en-AU': 'Pan​try' } },
      'attribute-family.text-invalid',
    ],
    ['a bad locale', { names: { 'en-AU': 'P', EN: 'x' } }, 'attribute-family.locale-invalid'],
    ['no groups', { groups: [] }, 'attribute-family.too-many'],
    [
      'a group without a default-locale name',
      { groups: [core(), { ...group('d', []), names: {} }] },
      'attribute-family.default-name-required',
    ],
    [
      'the Core group not first',
      { groups: [group('details', []), core()] },
      'attribute-family.core-invalid',
    ],
    [
      'a Core group missing the country',
      { groups: [group('core', [{ code: 'brand', level: 'required' }])] },
      'attribute-family.core-invalid',
    ],
    [
      'a Core group missing the manufacturer',
      {
        groups: [
          group('core', [
            { code: 'brand', level: 'required' },
            { code: 'country-of-origin', level: 'optional' },
          ]),
        ],
      },
      'attribute-family.core-invalid',
    ],
    [
      'a brand that is not required',
      {
        groups: [
          group('core', [
            { code: 'brand', level: 'recommended' },
            { code: 'country-of-origin', level: 'optional' },
            { code: 'manufacturer', level: 'optional' },
          ]),
        ],
      },
      'attribute-family.core-invalid',
    ],
    [
      'the retired description attribute',
      { groups: [core(), group('d', [{ code: 'description', level: 'optional' }])] },
      'attribute-family.attribute-retired',
    ],
    [
      'a code in two groups',
      { groups: [core(), group('d', [{ code: 'brand', level: 'optional' }])] },
      'attribute-family.attribute-repeated',
    ],
    [
      'a level that disagrees with the required flag',
      {
        groups: [
          core(),
          {
            ...group('d', []),
            attributes: [
              { code: 'x', level: 'optional' as const, required: true, isVariantOption: false },
            ],
          },
        ],
      },
      'attribute-family.level-invalid',
    ],
  ])('refuses %s', (_name, overrides, code) => {
    const result = make(content(overrides));
    expect(result.ok ? 'ok' : result.error.code).toBe(code);
  });

  it('revises into the next revision and refuses an archived family', () => {
    const created = make();
    if (!created.ok) throw new Error(created.error.code);
    const revised = created.value.revise({
      revisionId: 'fr2' as Id<'AttributeFamilyRevision'>,
      content: content({ names: { 'en-AU': 'Pantry goods' } }),
      defaultLocale: 'en-AU',
    });
    if (!revised.ok) throw new Error(revised.error.code);
    expect(revised.value.state).toMatchObject({ version: 2, revisionNo: 2, code: 'pantry' });
    expect(created.value.state.version).toBe(1);

    const archived = AttributeFamily.rehydrate({ ...created.value.state, status: 'archived' });
    const refused = archived.revise({
      revisionId: 'fr3' as Id<'AttributeFamilyRevision'>,
      content: content(),
      defaultLocale: 'en-AU',
    });
    expect(refused.ok ? 'ok' : refused.error.code).toBe('attribute-family.archived');
  });
});

describe('the locked Food facts group (diet and allergen plan, DA1)', () => {
  type Level = 'required' | 'recommended' | 'optional';
  const entry2 = (
    code: string,
  ): { code: string; level: Level; required: boolean; isVariantOption: boolean } => ({
    code,
    level: 'optional',
    required: false,
    isVariantOption: false,
  });
  const grp = (groupCode: string, codes: readonly string[]) => ({
    groupCode,
    names: { en: groupCode },
    attributes: codes.map(entry2),
  });
  const core = () => ({
    ...grp('core', ['brand', 'country-of-origin', 'manufacturer']),
    attributes: [
      { ...entry2('brand'), level: 'required' as const, required: true },
      entry2('country-of-origin'),
      entry2('manufacturer'),
    ],
  });
  const make = (groups: ReturnType<typeof grp>[]) =>
    AttributeFamily.createByAdmin({
      id: 'f1' as Id<'AttributeFamily'>,
      revisionId: 'fr1' as Id<'AttributeFamilyRevision'>,
      marketId: 'AU' as MarketId,
      code: 'food',
      content: { names: { en: 'Food' }, groups },
      defaultLocale: 'en',
      now: NOW,
    });
  const code = (result: ReturnType<typeof make>) => (result.ok ? null : result.error.code);

  it('is optional, and a set with it right after Core is a food set', () => {
    expect(code(make([core()]))).toBeNull();
    expect(
      code(
        make([core(), grp(FOOD_FACTS_GROUP, FOOD_FACTS_ATTRIBUTES), grp('details', ['pack-size'])]),
      ),
    ).toBeNull();
  });

  it('refuses the group when it is not second or not complete or holds another attribute', () => {
    expect(
      code(
        make([core(), grp('details', ['pack-size']), grp(FOOD_FACTS_GROUP, FOOD_FACTS_ATTRIBUTES)]),
      ),
    ).toBe('attribute-family.food-facts-invalid');
    expect(code(make([core(), grp(FOOD_FACTS_GROUP, FOOD_FACTS_ATTRIBUTES.slice(1))]))).toBe(
      'attribute-family.food-facts-invalid',
    );
    expect(
      code(make([core(), grp(FOOD_FACTS_GROUP, [...FOOD_FACTS_ATTRIBUTES, 'pack-size'])])),
    ).toBe('attribute-family.food-facts-invalid');
  });

  it('refuses a Food facts attribute placed in any other group', () => {
    expect(code(make([core(), grp('details', ['food-contains'])]))).toBe(
      'attribute-family.food-facts-invalid',
    );
    expect(
      code(
        make([core(), grp(FOOD_FACTS_GROUP, FOOD_FACTS_ATTRIBUTES), grp('extra', ['pack-size'])]),
      ),
    ).toBeNull();
  });

  it('brings a food group to the current members, in place, keeping levels and names', () => {
    const old = grp(FOOD_FACTS_GROUP, FOOD_FACTS_ATTRIBUTES.slice(0, 5)).attributes.map((e, i) =>
      i === 1 ? { ...e, level: 'required' as const, required: true } : e,
    );
    const groups = [
      core(),
      { groupCode: FOOD_FACTS_GROUP, names: { en: 'Food' }, attributes: old },
      grp('details', ['pack-size', 'food-sugars']),
    ];
    const upgraded = foodFactsUpgradeOf(groups)!;
    expect(upgraded.map((g) => g.groupCode)).toEqual(['core', FOOD_FACTS_GROUP, 'details']);
    const food = upgraded[1]!;
    expect(food.names).toEqual({ en: 'Food' });
    expect(food.attributes.map((e) => e.code)).toEqual(FOOD_FACTS_ATTRIBUTES);
    expect(food.attributes[1]).toMatchObject({ level: 'required', required: true });
    expect(food.attributes[10]).toMatchObject({ level: 'optional', required: false });
    expect(upgraded[2]!.attributes.map((e) => e.code)).toEqual(['pack-size']);
    expect(foodFactsUpgradeOf(upgraded)).toBeNull();
  });

  it('leaves a set with no food group alone', () => {
    expect(foodFactsUpgradeOf([core(), grp('details', ['pack-size'])])).toBeNull();
  });

  it('revises a family with an outdated food group once, and not when it is current', () => {
    const created = AttributeFamily.rehydrate({
      id: 'f1' as Id<'AttributeFamily'>,
      marketId: 'AU' as MarketId,
      code: 'food',
      status: 'active',
      createdByKind: 'admin',
      revisionId: 'fr1' as Id<'AttributeFamilyRevision'>,
      revisionNo: 1,
      names: { en: 'Food' },
      groups: [core(), grp(FOOD_FACTS_GROUP, FOOD_FACTS_ATTRIBUTES.slice(0, 5))],
      version: 1,
      createdAt: NOW,
    });
    const next = created.upgradeCore({ revisionId: 'fr2' as Id<'AttributeFamilyRevision'> });
    if (!next.ok || next.value === null) throw new Error('expected a revision');
    expect(next.value.state.revisionNo).toBe(2);
    expect(next.value.upgradeCore({ revisionId: 'fr3' as Id<'AttributeFamilyRevision'> })).toEqual({
      ok: true,
      value: null,
    });
    const skipped = created.upgradeCore({
      revisionId: 'fr2' as Id<'AttributeFamilyRevision'>,
      foodFactsReady: false,
    });
    expect(skipped).toEqual({ ok: true, value: null });
  });

  it('keeps the group through the Core upgrade', () => {
    const groups = [core(), grp(FOOD_FACTS_GROUP, FOOD_FACTS_ATTRIBUTES)];
    const upgraded = coreUpgradeOf(groups);
    expect(upgraded.ok && upgraded.value).toBeNull();
  });
});

describe('the Core upgrade (core group plan, phase 3)', () => {
  const legacy = (code: string, required = false) => ({ code, required, isVariantOption: false });
  const levelled = (code: string, level: 'required' | 'recommended' | 'optional') => ({
    code,
    level,
    required: level === 'required',
    isVariantOption: false,
  });
  // The seeded default family of AU as written in slice 3: no Core group, no levels, no names.
  const seeded = [
    { groupCode: 'general', attributes: [legacy('brand', true), legacy('description', true)] },
    {
      groupCode: 'details',
      attributes: [legacy('country-of-origin'), { ...legacy('pack-size'), isVariantOption: true }],
    },
  ];

  it('gives the seeded family a Core group first, moving brand and country, adding the manufacturer and retiring the description', () => {
    const result = coreUpgradeOf(seeded);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value).toEqual([
      {
        groupCode: 'core',
        attributes: [
          levelled('brand', 'required'),
          levelled('country-of-origin', 'recommended'),
          levelled('manufacturer', 'optional'),
        ],
      },
      // general held brand and the retired description only: it is dropped.
      { groupCode: 'details', attributes: [{ ...legacy('pack-size'), isVariantOption: true }] },
    ]);
  });

  it('takes the retired description out of a set whose Core is current already', () => {
    const groups = [
      {
        groupCode: 'core',
        attributes: [
          levelled('brand', 'required'),
          levelled('country-of-origin', 'recommended'),
          levelled('manufacturer', 'optional'),
        ],
      },
      {
        groupCode: 'details',
        names: { en: 'Details' },
        attributes: [levelled('description', 'required'), levelled('flavour', 'optional')],
      },
      {
        groupCode: 'text',
        names: { en: 'Text' },
        attributes: [levelled('description', 'optional')],
      },
    ];
    const result = coreUpgradeOf(groups);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value).toEqual([
      groups[0],
      {
        groupCode: 'details',
        names: { en: 'Details' },
        attributes: [levelled('flavour', 'optional')],
      },
    ]);
  });

  it('adds the manufacturer to an admin Core group, keeping its names and levels', () => {
    const groups = [
      {
        groupCode: 'core',
        names: { en: 'Core' },
        attributes: [levelled('country-of-origin', 'required'), levelled('brand', 'required')],
      },
      { groupCode: 'details', names: { en: 'Details' }, attributes: [] },
    ];
    const result = coreUpgradeOf(groups);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value).toEqual([
      {
        groupCode: 'core',
        names: { en: 'Core' },
        attributes: [
          levelled('brand', 'required'),
          levelled('country-of-origin', 'required'),
          levelled('manufacturer', 'optional'),
        ],
      },
      // A group that was empty already stays.
      { groupCode: 'details', names: { en: 'Details' }, attributes: [] },
    ]);
  });

  it('moves a manufacturer from another group into Core with its level, dropping the emptied group', () => {
    const groups = [
      {
        groupCode: 'core',
        names: { en: 'Core' },
        attributes: [levelled('brand', 'required'), levelled('country-of-origin', 'optional')],
      },
      {
        groupCode: 'maker',
        names: { en: 'Maker' },
        attributes: [levelled('manufacturer', 'recommended')],
      },
    ];
    const result = coreUpgradeOf(groups);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value).toEqual([
      {
        groupCode: 'core',
        names: { en: 'Core' },
        attributes: [
          levelled('brand', 'required'),
          levelled('country-of-origin', 'optional'),
          levelled('manufacturer', 'recommended'),
        ],
      },
    ]);
  });

  it('leaves a family that already has the current Core, in any order', () => {
    const groups = [
      {
        groupCode: 'core',
        attributes: [
          levelled('manufacturer', 'optional'),
          levelled('brand', 'required'),
          levelled('country-of-origin', 'recommended'),
        ],
      },
    ];
    expect(coreUpgradeOf(groups)).toEqual({ ok: true, value: null });
    // Upgrading the result of an upgrade changes nothing.
    const once = coreUpgradeOf(seeded);
    if (!once.ok || once.value === null) throw new Error('not upgraded');
    expect(coreUpgradeOf(once.value)).toEqual({ ok: true, value: null });
  });

  it('refuses a Core group that holds another attribute, and too many groups', () => {
    const stray = coreUpgradeOf([
      { groupCode: 'core', attributes: [levelled('brand', 'required'), levelled('x', 'optional')] },
    ]);
    expect(stray.ok ? null : stray.error).toEqual({
      code: 'core-upgrade.core-holds-other',
      attributeCode: 'x',
    });
    const full = coreUpgradeOf(
      Array.from({ length: 20 }, (_, n) => ({ groupCode: `g${n}`, attributes: [legacy(`a${n}`)] })),
    );
    expect(full.ok ? null : full.error.code).toBe('core-upgrade.too-many-groups');
  });

  it('writes the next revision with the same names, and none when current or archived', () => {
    const family = AttributeFamily.create(input({ groups: seeded }));
    if (!family.ok) throw new Error(family.error.code);
    const next = family.value.upgradeCore({ revisionId: 'fr2' as Id<'AttributeFamilyRevision'> });
    if (!next.ok || next.value === null) throw new Error('not upgraded');
    expect(next.value.state).toMatchObject({
      revisionId: 'fr2',
      revisionNo: 2,
      version: 2,
      names: {},
    });
    expect(next.value.state.groups[0]!.groupCode).toBe('core');
    const again = next.value.upgradeCore({ revisionId: 'fr3' as Id<'AttributeFamilyRevision'> });
    expect(again).toEqual({ ok: true, value: null });
    const archived = AttributeFamily.rehydrate({ ...family.value.state, status: 'archived' });
    const refused = archived.upgradeCore({ revisionId: 'fr4' as Id<'AttributeFamilyRevision'> });
    expect(refused.ok ? null : refused.error.code).toBe('attribute-family.archived');
  });
});
