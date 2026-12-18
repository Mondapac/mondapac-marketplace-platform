import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import {
  definitionRecord,
  featureSetRecord,
  MemoryAttributeAdminReader,
} from '../../../../../test/support/catalog-attribute-admin-fakes';
import {
  MemoryAttributeDefinitionStore,
  MemoryFeatureSetStore,
} from '../../../../../test/support/catalog-attribute-editor-fakes';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { AttributeDefinition } from '../../domain/attribute-definition';
import type { CheckClaimText, CheckedText } from '../claim-text/check-claim-text.service';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { AttributeFamily, type FamilyGroup } from '../../domain/attribute-family';
import { FOOD_FACTS_ATTRIBUTES, FOOD_FACTS_GROUP } from '../../domain/food-facts';
import { UpgradeCoreGroups } from './upgrade-core-groups.use-case';

// The Core upgrade (core group plan, phase 3) in memory for both Market fixtures: system only,
// nothing until every Core member is an active definition, every active family brought to the
// current Core as a system revision, an archived or current one left alone, a rerun a no-op and a
// lost race kept for the next run. The SQL is covered by test/db/catalog-core-upgrade.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-10T00:00:00Z');
const legacy = (code: string, required = false) => ({ code, required, isVariantOption: false });

describe.each(TEST_MARKETS)('UpgradeCoreGroups in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = () => testCallContext(market, 'system', 'upgrade-core-groups-0001');

  const locales =
    code === 'AU'
      ? { default: 'en', supported: ['en'] }
      : { default: 'ja', supported: ['ja', 'en'] };
  const ORIGIN_ID = '01990000-0000-7000-8000-00000000d0c0';

  function build(
    definitions: readonly string[] = ['brand', 'country-of-origin', 'manufacturer'],
    options: {
      readonly originText?: boolean;
      readonly originMaterial?: boolean;
      readonly claimWord?: string;
    } = {},
  ) {
    const reader = new MemoryAttributeAdminReader();
    const store = new MemoryFeatureSetStore();
    const attributeStore = new MemoryAttributeDefinitionStore();
    definitions.forEach((definition, n) =>
      reader.seedDefinition(
        code,
        definition === 'country-of-origin' && options.originText === true
          ? definitionRecord(ORIGIN_ID, definition)
          : definitionRecord(
              `01990000-0000-7000-8000-${String(n + 1).padStart(8, '0')}d000`,
              definition,
              definition === 'country-of-origin' ? { dataType: 'select' } : {},
            ),
      ),
    );
    if (options.originText === true) {
      const origin = AttributeDefinition.create({
        id: ORIGIN_ID as Id<'AttributeDefinition'>,
        revisionId: '01990000-0000-7000-8000-00000000d0c1' as Id<'AttributeDefinitionRevision'>,
        marketId: market.marketId,
        code: 'country-of-origin',
        dataType: 'text',
        localizable: false,
        material: options.originMaterial === true,
        isVariantOption: false,
        bounds: { maxLength: 80 },
        names: { [locales.default]: 'Country of origin' },
        options: [],
        createdByKind: 'seed',
        now: NOW,
      });
      if (!origin.ok) throw new Error(origin.error.code);
      attributeStore.rows.set(ORIGIN_ID, origin.value);
    }
    const checked: CheckedText[] = [];
    const check = {
      executeAsSystem: (_c: unknown, texts: readonly CheckedText[]) => {
        checked.push(...texts);
        return Promise.resolve({
          ok: true as const,
          value: texts.map((item) => ({
            field: item.field,
            ref: item.ref,
            locale: item.locale,
            code:
              options.claimWord !== undefined && item.text.includes(options.claimWord)
                ? ('claim-text.found' as const)
                : ('clean' as const),
          })),
        });
      },
    } as unknown as CheckClaimText;
    const policy = { locales: () => locales } as unknown as CatalogMarketPolicy;
    let sequence = 0;
    let units = 0;
    const unitOfWork = {
      run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
        units += 1;
        return work();
      },
    } as unknown as UnitOfWork;
    const useCase = new UpgradeCoreGroups(createUseCaseGate(markets, null), {
      unitOfWork,
      featureSetStore: store,
      attributeStore,
      attributeAdminReader: reader,
      check,
      policy,
      clock: new FixedClock(NOW),
      ids: {
        next: <T extends string>() =>
          `01990000-0000-7000-8000-${String(++sequence).padStart(12, '0')}` as Id<T>,
      },
    });
    const addFamily = (
      id: string,
      familyCode: string,
      groups: readonly FamilyGroup[],
      status = 'active',
    ) => {
      const family = AttributeFamily.create({
        id: id as Id<'AttributeFamily'>,
        revisionId: `${id.slice(0, -4)}ffff` as Id<'AttributeFamilyRevision'>,
        marketId: market.marketId,
        code: familyCode,
        groups,
        createdByKind: 'seed',
        now: NOW,
      });
      if (!family.ok) throw new Error(family.error.code);
      const stored =
        status === 'archived'
          ? AttributeFamily.rehydrate({ ...family.value.state, status: 'archived' })
          : family.value;
      store.rows.set(id, stored);
      reader.seedFeatureSet(code, featureSetRecord(id, familyCode, groups, status));
    };
    return { useCase, store, attributeStore, checked, addFamily, units: () => units };
  }

  const seeded: readonly FamilyGroup[] = [
    { groupCode: 'general', attributes: [legacy('brand', true), legacy('description', true)] },
    { groupCode: 'details', attributes: [legacy('country-of-origin')] },
  ];
  const DEFAULT = '01990000-0000-7000-8000-00000000f001';
  const PANTRY = '01990000-0000-7000-8000-00000000f002';
  const OLD = '01990000-0000-7000-8000-00000000f003';

  it('declares rule system under its own name and refuses anyone else', async () => {
    expect(UpgradeCoreGroups.access).toEqual({
      name: 'catalog.upgrade-core-groups',
      rule: { kind: 'system' },
    });
    const s = build();
    const anonymous = testCallContext(market, 'anonymous', 'upgrade-core-groups-0002');
    const answer = await s.useCase.execute(anonymous, {});
    expect(answer.ok).toBe(false);
  });

  describe('a food set (locked Food facts group)', () => {
    const CORE = ['brand', 'country-of-origin', 'manufacturer'];
    const coreGroup: FamilyGroup = {
      groupCode: 'core',
      attributes: CORE.map((c) => ({
        code: c,
        level: c === 'brand' ? ('required' as const) : ('optional' as const),
        required: c === 'brand',
        isVariantOption: false,
      })),
    };
    const shortFood: FamilyGroup = {
      groupCode: FOOD_FACTS_GROUP,
      attributes: FOOD_FACTS_ATTRIBUTES.slice(0, 3).map((c) => ({
        code: c,
        level: 'optional' as const,
        required: false,
        isVariantOption: false,
      })),
    };
    const foodCodes = (s: ReturnType<typeof build>) =>
      s.store.rows
        .get(PANTRY)!
        .state.groups.find((group) => group.groupCode === FOOD_FACTS_GROUP)!
        .attributes.map((entry) => entry.code);

    it('brings the group to every member once all Food facts definitions are active', async () => {
      const s = build([...CORE, ...FOOD_FACTS_ATTRIBUTES]);
      s.addFamily(PANTRY, 'pantry', [coreGroup, shortFood]);
      expect(await s.useCase.execute(system(), {})).toMatchObject({
        ok: true,
        value: { revised: 1 },
      });
      expect(foodCodes(s)).toEqual(FOOD_FACTS_ATTRIBUTES);
    });

    it('leaves the group alone while a Food facts definition is missing', async () => {
      const s = build([...CORE, ...FOOD_FACTS_ATTRIBUTES.slice(0, 5)]);
      s.addFamily(PANTRY, 'pantry', [coreGroup, shortFood]);
      expect(await s.useCase.execute(system(), {})).toMatchObject({
        ok: true,
        value: { revised: 0 },
      });
      expect(foodCodes(s)).toEqual(FOOD_FACTS_ATTRIBUTES.slice(0, 3));
    });
  });

  it('revises every active family to the current Core as the system, once', async () => {
    const s = build();
    s.addFamily(DEFAULT, 'default', seeded);
    s.addFamily(PANTRY, 'pantry', [
      {
        groupCode: 'core',
        names: { en: 'Core' },
        attributes: [
          { code: 'brand', level: 'required', required: true, isVariantOption: false },
          {
            code: 'country-of-origin',
            level: 'required',
            required: true,
            isVariantOption: false,
          },
        ],
      },
    ]);
    s.addFamily(OLD, 'old', seeded, 'archived');

    expect(await s.useCase.execute(system(), {})).toEqual({
      ok: true,
      value: { origin: 'current', revised: 2, refused: 0, missing: [], raced: false },
    });
    const codesOf = (id: string) =>
      s.store.rows
        .get(id)!
        .state.groups.map((group) => [
          group.groupCode,
          group.attributes.map((entry) => `${entry.code}:${entry.level ?? '-'}`),
        ]);
    expect(codesOf(DEFAULT)).toEqual([
      // The retired description leaves with the group it emptied.
      ['core', ['brand:required', 'country-of-origin:recommended', 'manufacturer:optional']],
    ]);
    // An admin's chosen level stays (Required in a food set).
    expect(codesOf(PANTRY)).toEqual([
      ['core', ['brand:required', 'country-of-origin:required', 'manufacturer:optional']],
    ]);
    expect(s.store.rows.get(DEFAULT)!.state).toMatchObject({
      revisionNo: 2,
      version: 2,
      names: {},
    });
    expect(s.store.rows.get(OLD)!.state.revisionNo).toBe(1);
    expect(s.store.authors.map((row) => row.author)).toEqual(['seed', 'seed']);
    // One read of the definitions for the country of origin, one unit for the families.
    expect(s.units()).toBe(2);

    // A second run finds nothing to do.
    s.addFamily(DEFAULT, 'default', s.store.rows.get(DEFAULT)!.state.groups);
    expect(await s.useCase.execute(system(), {})).toMatchObject({
      ok: true,
      value: { revised: 0 },
    });
  });

  it('writes nothing while a Core member has no active definition in the Market', async () => {
    const s = build(['brand', 'country-of-origin']);
    s.addFamily(DEFAULT, 'default', seeded);
    expect(await s.useCase.execute(system(), {})).toEqual({
      ok: true,
      value: { origin: 'current', revised: 0, refused: 0, missing: ['manufacturer'], raced: false },
    });
    expect(s.store.rows.get(DEFAULT)!.state.revisionNo).toBe(1);
  });

  it('counts a family it cannot upgrade and goes on with the others', async () => {
    const s = build();
    s.addFamily(PANTRY, 'pantry', [
      { groupCode: 'core', attributes: [legacy('brand', true), legacy('flavour')] },
    ]);
    s.addFamily(DEFAULT, 'default', seeded);
    expect(await s.useCase.execute(system(), {})).toMatchObject({
      ok: true,
      value: { revised: 1, refused: 1 },
    });
  });

  it('keeps nothing of a run that lost a race to an admin save, for the next run', async () => {
    const s = build();
    s.addFamily(DEFAULT, 'default', seeded);
    const save = s.store.saveSystemRevision.bind(s.store);
    s.store.saveSystemRevision = () =>
      Promise.reject(new StaleAggregateError('attribute-family', DEFAULT));
    expect(await s.useCase.execute(system(), {})).toEqual({
      ok: true,
      value: { origin: 'current', revised: 0, refused: 0, missing: [], raced: true },
    });
    s.store.saveSystemRevision = save;
    expect(await s.useCase.execute(system(), {})).toMatchObject({
      ok: true,
      value: { revised: 1 },
    });
  });

  it('turns a free-text country of origin into the country list as the system, once', async () => {
    const s = build(['brand', 'country-of-origin', 'manufacturer'], { originText: true });
    expect(await s.useCase.execute(system(), {})).toMatchObject({
      ok: true,
      value: { origin: 'converted' },
    });
    const converted = s.attributeStore.rows.get(ORIGIN_ID)!.state;
    expect(converted).toMatchObject({ dataType: 'select', revisionNo: 2, bounds: {} });
    expect(converted.options).toHaveLength(250);
    expect(converted.options.at(-1)).toMatchObject({ code: 'multiple', active: true });
    const australia = converted.options.find((option) => option.code === 'au')!;
    expect(Object.keys(australia.labels).sort()).toEqual([...locales.supported].sort());
    expect(s.attributeStore.authors).toEqual([
      { revisionId: converted.revisionId, author: 'seed' },
    ]);
    // Every label of every locale went through the claim-text check first.
    expect(s.checked).toHaveLength(250 * locales.supported.length);
  });

  it('refuses the run and converts nothing when a label meets a claim word', async () => {
    const s = build(['brand', 'country-of-origin', 'manufacturer'], {
      originText: true,
      claimWord: 'Multiple',
    });
    const answer = await s.useCase.execute(system(), {});
    expect(answer).toMatchObject({ ok: false, error: { code: 'seed.claim-text-refused' } });
    expect(s.attributeStore.rows.get(ORIGIN_ID)!.state.dataType).toBe('text');
  });

  it('upgrades the feature sets even when the country list is refused', async () => {
    const s = build(['brand', 'country-of-origin', 'manufacturer'], {
      originText: true,
      claimWord: 'Multiple',
    });
    s.addFamily(DEFAULT, 'default', seeded);
    const answer = await s.useCase.execute(system(), {});
    expect(answer.ok).toBe(false);
    expect(s.store.rows.get(DEFAULT)!.state.groups[0]!.groupCode).toBe('core');
  });

  it('tells a conversion it would refuse before sending any label to the claim check', async () => {
    const s = build(['brand', 'country-of-origin', 'manufacturer'], {
      originText: true,
      originMaterial: true,
    });
    expect(await s.useCase.execute(system(), {})).toMatchObject({
      ok: true,
      value: { origin: 'refused' },
    });
    expect(s.checked).toEqual([]);
    expect(s.attributeStore.rows.get(ORIGIN_ID)!.state.dataType).toBe('text');
  });
});
