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
import { MemoryFeatureSetStore } from '../../../../../test/support/catalog-attribute-editor-fakes';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { AttributeFamily, type FamilyGroup } from '../../domain/attribute-family';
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

  function build(definitions: readonly string[] = ['brand', 'country-of-origin', 'manufacturer']) {
    const reader = new MemoryAttributeAdminReader();
    const store = new MemoryFeatureSetStore();
    definitions.forEach((definition, n) =>
      reader.seedDefinition(
        code,
        definitionRecord(
          `01990000-0000-7000-8000-${String(n + 1).padStart(8, '0')}d000`,
          definition,
        ),
      ),
    );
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
      attributeAdminReader: reader,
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
    return { useCase, store, addFamily, units: () => units };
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
      value: { revised: 2, refused: 0, missing: [], raced: false },
    });
    const codesOf = (id: string) =>
      s.store.rows
        .get(id)!
        .state.groups.map((group) => [
          group.groupCode,
          group.attributes.map((entry) => `${entry.code}:${entry.level ?? '-'}`),
        ]);
    expect(codesOf(DEFAULT)).toEqual([
      ['core', ['brand:required', 'country-of-origin:recommended', 'manufacturer:optional']],
      ['general', ['description:-']],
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
    expect(s.units()).toBe(1);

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
      value: { revised: 0, refused: 0, missing: ['manufacturer'], raced: false },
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
      value: { revised: 0, refused: 0, missing: [], raced: true },
    });
    s.store.saveSystemRevision = save;
    expect(await s.useCase.execute(system(), {})).toMatchObject({
      ok: true,
      value: { revised: 1 },
    });
  });
});
