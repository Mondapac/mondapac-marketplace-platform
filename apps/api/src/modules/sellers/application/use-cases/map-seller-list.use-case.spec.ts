import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingAudit } from '../../../../../test/support/certification-review-fakes';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { ModelSellerListRepository } from '../../../../../test/support/seller-list-model';
import { FakeAccess, FakeDirectory } from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter, LIST_EXPORT_MAX_ROWS } from '../../../../platform/list-export';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_VIEW } from '../../../identity';
import {
  SELLERS_BUSINESS_DETAILS_VIEW,
  SELLERS_SELLER_VIEW,
  SELLERS_TAX_REGISTRATION_VIEW,
} from '../../contracts/permissions';
import { MarketConfigSellerFormats } from '../../infrastructure/market-config-seller-formats';
import type { SellerHealthStore } from '../ports/seller-health.store';
import { BusinessDetailsViewProbe } from './business-details-view-probe.use-case';
import { MapSellerExport } from './map-seller-export.use-case';
import {
  MapSellerList,
  type MapSellerListDependencies,
  type MapSellerListInput,
} from './map-seller-list.use-case';
import type { OpenTaxCheck } from '../../domain/tax-check';
import type { TaxCheckReader } from '../ports/tax-check.reader';
import { TaxCheckViewProbe } from './tax-check-view-probe.use-case';
import { SellerStatusViewProbe } from './seller-status-view-probe.use-case';

// The Sellers list limited to the sellers the seller map's filters left (seller map PR 4, ADR-0074), on
// both Market fixtures: nobody outside the limit is ever listed, and a postcode is audited before a
// name leaves. The list's own rules are in seller-list-super-list.use-cases.spec.ts.

const START = Temporal.Instant.from('2026-12-20T00:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const POSTCODES: Record<string, string> = { AU: '4113', ZZ: '1000001' };
const LIST = [SELLERS_SELLER_VIEW.key, SELLER_ACCESS_VIEW.key] as const;
const ALL = [...LIST, SELLERS_BUSINESS_DETAILS_VIEW.key];
const DENIED = { ok: false, error: { code: 'access.denied' } };

const logged: string[] = [];
beforeAll(() => {
  for (const level of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      logged.push(JSON.stringify(args));
    });
  }
});
afterAll(() => jest.restoreAllMocks());

describe.each(TEST_MARKET_IDS)('the Sellers list by the seller map in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const postcode = POSTCODES[code]!;

  function setUp(keys: readonly string[] = ALL) {
    const clock = new FixedClock(START);
    const ids = new SequenceIdGenerator(clock);
    const repository = new ModelSellerListRepository();
    const access = new FakeAccess();
    const audit = new RecordingAudit();
    const state = { auditFails: false, checks: [] as OpenTaxCheck[] };
    const units: string[] = [];
    const ownRates = new Map<Id<'Seller'>, number>();
    const unitOfWork: UnitOfWork = {
      run: (_market, work, options) => {
        units.push(options?.readOnly === true ? 'read-only' : 'writes');
        return work();
      },
      runOnce: noRunOnce,
    };
    const gate = createUseCaseGate(markets, {
      check: (_context, { rule }) =>
        Promise.resolve(
          rule.kind === 'permissions' && rule.allOf.every((key) => keys.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    });
    const deps: MapSellerListDependencies = {
      unitOfWork,
      list: repository,
      directory: new FakeDirectory(access),
      onboardingAreas: {
        openCodes: () => Promise.resolve(['open-area']),
        nameOf: () => Promise.resolve('Open Area'),
        namesOf: () => Promise.resolve(new Map([['open-area', 'Open Area']])),
        all: () => Promise.resolve([{ code: 'open-area', name: 'Open Area' }]),
        configured: () => Promise.resolve([]),
      },
      healthStore: {
        latest: () => Promise.resolve(new Map()),
      } as unknown as SellerHealthStore,
      clock,
      areaNames: { edited: () => Promise.resolve(new Map()), forget: () => {} },
      statusProbe: new SellerStatusViewProbe(gate),
      ownRates: { of: () => Promise.resolve(ok(new Map(ownRates))) },
      sheetWriter: new ExceljsSheetWriter(),
      detailsProbe: new BusinessDetailsViewProbe(gate),
      taxCheckProbe: new TaxCheckViewProbe(gate),
      taxChecks: {
        openChecks: (...[, , among]: Parameters<TaxCheckReader['openChecks']>) =>
          Promise.resolve(state.checks.filter(({ sellerId }) => among?.includes(sellerId) ?? true)),
      } as unknown as TaxCheckReader,
      addressFormats: new MarketConfigSellerFormats(markets),
      audit: {
        record: (...args) =>
          state.auditFails ? Promise.reject(new Error('audit down')) : audit.record(...args),
      },
    };
    let second = 0;
    const add = (storeName: string): Id<'Seller'> => {
      second += 1;
      const at = START.add({ seconds: second });
      const { sellerId } = repository.add(market, {
        sellerId: ids.next<'Seller'>(),
        origin: 'self',
        storeName,
        heldSlug: null,
        draftSlug: null,
        serviceAreaCode: 'open-area',
        operatingTimezone: 'Australia/Brisbane',
        draftComplete: true,
        hasApprovedRevision: true,
        changesRequested: false,
        hasAddress: true,
        createdAt: at,
        lastChangedAt: at,
        pending: null,
      });
      access.set(sellerId, 'approved');
      return sellerId;
    };
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    const input = (over: Partial<MapSellerListInput>): MapSellerListInput => ({
      sellerIds: [],
      postcode: null,
      list: {},
      ...over,
    });
    const list = new MapSellerList(gate, deps);
    const file = new MapSellerExport(gate, deps);
    return {
      add,
      state,
      ownRates,
      units,
      audit,
      list: (over: Partial<MapSellerListInput>) => list.execute(admin, input(over)),
      file: (over: Partial<MapSellerListInput>) => file.execute(admin, input(over)),
      opened: () => audit.entries.map((entry) => [entry.action, entry.targetId, entry.after]),
    };
  }
  const record = (sellerCount: number) => [
    'sellers.seller-map.postcode-opened',
    'seller-map',
    { postcode, sellerCount },
  ];
  type Answer = Awaited<ReturnType<ReturnType<typeof setUp>['list']>>;
  const namesOf = (answer: Answer) => {
    if (!answer.ok) throw new Error(answer.error.code);
    return answer.value.items.map(({ storeName }) => storeName);
  };
  async function fileText(answer: Awaited<ReturnType<ReturnType<typeof setUp>['file']>>) {
    if (!answer.ok) throw new Error(answer.error.code);
    let out = '';
    for await (const chunk of answer.value.chunks) out += String(chunk);
    return out;
  }

  it('lists the sellers of the limit alone, with its own total, search and sort', async () => {
    const t = setUp();
    const [, bakery, butcher] = [t.add('Bean'), t.add('Bakery'), t.add('Butcher')];
    const sellerIds = [bakery, butcher];

    const page = await t.list({ sellerIds });
    expect(namesOf(page)).toEqual(['Butcher', 'Bakery']);
    expect(page).toMatchObject({ value: { total: 2, tab: 'all', counts: { all: 3 } } });
    expect(namesOf(await t.list({ sellerIds, list: { sort: 'name' } }))).toEqual([
      'Bakery',
      'Butcher',
    ]);
    // "be" is the start of a seller outside the limit only.
    expect(namesOf(await t.list({ sellerIds, list: { q: 'be' } }))).toEqual([]);
    expect(namesOf(await t.list({ sellerIds: [] }))).toEqual([]);
    expect(t.opened()).toEqual([]);
    expect(new Set(t.units)).toEqual(new Set(['read-only']));
  });

  it('keeps both limits and the record of a postcode with the own rate filter', async () => {
    const t = setUp();
    const [inside, plain, outside] = [t.add('Inside'), t.add('Plain'), t.add('Outside')];
    t.ownRates.set(inside, 1200).set(outside, 900);
    const asked = { sellerIds: [inside, plain], postcode, list: { ownRate: true } };
    expect(namesOf(await t.list(asked))).toEqual(['Inside']);
    expect(t.opened()).toEqual([record(1)]);
  });

  it('keeps the tax check behind its own key, and inside the limit', async () => {
    const withCheck = (keys: readonly string[]) => {
      const t = setUp(keys);
      const [inside, plain, outside] = [t.add('Inside'), t.add('Plain'), t.add('Outside')];
      t.state.checks = [inside, outside].map((sellerId) => ({
        sellerId,
        problem: 'differs',
        registered: true,
        registerSays: false,
        since: START,
        settleBy: START.add({ hours: 24 }),
      }));
      return { ...t, sellerIds: [inside, plain] };
    };
    const allowed = withCheck([...ALL, SELLERS_TAX_REGISTRATION_VIEW.key]);
    const list = { taxCheck: 'open', sort: 'tax-due' };
    expect(namesOf(await allowed.list({ sellerIds: allowed.sellerIds, list }))).toEqual(['Inside']);

    const without = withCheck(ALL);
    const { sellerIds } = without;
    expect(await without.list({ sellerIds, list })).toEqual(DENIED);
    expect(await without.file({ sellerIds, list: { ...list, format: 'csv' } })).toEqual(DENIED);
    const page = await without.list({ sellerIds });
    if (!page.ok) throw new Error(page.error.code);
    expect(page.value.items.map((row) => row.taxCheck)).toEqual([null, null]);
  });

  it('never answers a named seller outside the limit, in the list or the file', async () => {
    const t = setUp();
    const [inside, outside] = [t.add('Inside'), t.add('Outside')];
    const named = { sellerIds: [inside], postcode, list: { ids: `${inside},${outside}` } };
    expect(namesOf(await t.list(named))).toEqual(['Inside']);
    await expect(t.file(named)).resolves.toEqual({
      ok: false,
      error: { code: 'file.not-found' },
    });
    // The list showed one name; the refused file none, and that it was asked is recorded.
    expect(t.opened()).toEqual([record(1), record(0)]);
  });

  it('writes one audit row per answer by postcode, with the names of that answer', async () => {
    const t = setUp();
    const sellerIds = Array.from({ length: 27 }, (_, n) => t.add(`Shop ${n}`));
    expect(namesOf(await t.list({ sellerIds, postcode }))).toHaveLength(25);
    expect(namesOf(await t.list({ sellerIds, postcode, list: { page: 2 } }))).toHaveLength(2);
    // The row that only tells "more follow" was not answered.
    const next = await t.list({ sellerIds, postcode, list: { paging: 'prev-next' } });
    expect(namesOf(next)).toHaveLength(25);
    // An empty answer is a question about the postcode too.
    await t.list({ sellerIds: [], postcode });
    const text = await fileText(await t.file({ sellerIds, postcode, list: { format: 'csv' } }));
    expect(text).toContain('Shop 26');
    expect(text).not.toContain(postcode);
    expect(t.opened()).toEqual([25, 2, 25, 0, 27].map(record));
    // In the unit that reads the names, so that a rolled back row takes the answer with it.
    expect(t.units).toContain('writes');
  });

  it('answers nothing when the audit row cannot be written', async () => {
    const t = setUp();
    const input = { sellerIds: [t.add('Shop')], postcode };
    t.state.auditFails = true;
    const down = { ok: false, error: { code: 'sellers.unavailable' } };
    await expect(t.list(input)).resolves.toEqual(down);
    await expect(t.file({ ...input, list: { format: 'csv' } })).resolves.toEqual(down);
    await expect(
      t.file({ ...input, list: { format: 'csv', ids: input.sellerIds[0]! } }),
    ).resolves.toEqual(down);
    expect(logged.join()).not.toContain(`"${postcode}"`);
  });

  it.each([SELLERS_SELLER_VIEW.key, SELLER_ACCESS_VIEW.key])(
    'refuses the list and the file without %s',
    async (missing) => {
      const t = setUp(ALL.filter((key) => key !== missing));
      const input = { sellerIds: [t.add('Shop')] };
      await expect(t.list(input)).resolves.toEqual(DENIED);
      await expect(t.file(input)).resolves.toEqual(DENIED);
      expect(t.units).toEqual([]);
    },
  );

  it('refuses a postcode without business details, unread and unaudited', async () => {
    const t = setUp(LIST);
    const input = { sellerIds: [t.add('Shop')] };
    await expect(t.list({ ...input, postcode })).resolves.toEqual(DENIED);
    await expect(t.file({ ...input, postcode })).resolves.toEqual(DENIED);
    expect(t.units).toEqual([]);
    expect(t.opened()).toEqual([]);
    expect(namesOf(await t.list(input))).toEqual(['Shop']);
  });

  it('refuses another tab, a postcode the Market cannot have and too many sellers', async () => {
    const t = setUp();
    const sellerIds = [t.add('Shop')];
    const invalid = (path: string) => ({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path }] },
    });
    for (const view of ['incomplete', 'approved']) {
      expect(await t.list({ sellerIds, list: { view } })).toMatchObject(invalid('view'));
      expect(await t.file({ sellerIds, list: { view, format: 'csv' } })).toMatchObject(
        invalid('view'),
      );
    }
    expect(await t.list({ sellerIds, postcode: '12' })).toMatchObject(invalid('postcode'));
    const many = Array.from({ length: LIST_EXPORT_MAX_ROWS + 1 }, () => sellerIds[0]!);
    expect(await t.list({ sellerIds: many })).toEqual({
      ok: false,
      error: { code: 'search.too-broad' },
    });
    expect(t.opened()).toEqual([]);
  });
});
