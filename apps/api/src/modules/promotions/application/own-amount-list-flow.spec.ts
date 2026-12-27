import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  FakeBatchCodeCrypto,
  FakeFlashSales,
  FakeFreeDeliveryTargets,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeProductNames,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeSellerCommission,
  FakeStepUp,
  MemoryBatchCodes,
  MemoryFirstOrder,
  MemoryFreeShipping,
  MemoryOptIns,
  MemoryPromotions,
  MemoryPromotionsSetting,
  MemoryReviewQueue,
  MemoryThresholds,
  phase3Fakes,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import { MAX_BULK_AMOUNTS, type OwnAmountDependencies } from './own-amount-list-flow';
import { ChangeOwnAmounts } from './use-cases/change-own-amounts.use-case';
import { CountOwnAmounts } from './use-cases/count-own-amounts.use-case';
import { ExportOwnAmounts } from './use-cases/export-own-amounts.use-case';
import { ListOwnAmounts } from './use-cases/list-own-amounts.use-case';
import { SetPromotionsStatus } from './use-cases/set-promotions-status.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// "Free delivery by area" and "by seller" in memory on both Market fixtures: the tabs, the search,
// the filters and the file read the same rows, and a bulk change is one version, all or nothing.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SHOP = id<'Seller'>(0x5e1);
const BAKERY = id<'Seller'>(0x5e2);
const DRAFT = id<'Seller'>(0x5e3);
const GONE = id<'Seller'>(0x5e4);

const area = (code: string, en: string, region: string | null, deliveryEnabled = true) => ({
  code,
  names: { en, fa: `fa-${code}` },
  region,
  deliveryEnabled,
});

describe.each([['AU'], ['ZZ']] as const)('own free-delivery amounts in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const { currency, freeShippingThresholdMinor: base } = policy.settings(market)!;
  const gate = createUseCaseGate(markets, {
    check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
  });
  let targets: FakeFreeDeliveryTargets;
  let thresholds: MemoryThresholds;
  let freeShipping: MemoryFreeShipping;
  let stepUp: FakeStepUp;
  let audit: AuditEntry[];
  let deps: OwnAmountDependencies;

  const as = (population: 'admin' | 'seller' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x62),
        sellerId: population === 'seller' ? SHOP : null,
      }),
    );
  const admin = as('admin');
  const actingAs = {
    ...admin,
    actor: { ...admin.actor, actingAs: { adminAccountId: id<'Account'>(0xad) } },
  } as unknown as CallContext;

  const zone = (zoneCode: string, thresholdMinor: bigint) =>
    thresholds.rows.set(zoneCode, {
      id: id(0x700 + thresholds.rows.size),
      zoneCode,
      thresholdMinor,
    });
  const own = (sellerId: Id<'Seller'>, thresholdMinor: bigint) =>
    freeShipping.sellers.set(sellerId, {
      id: id(0x800 + freeShipping.sellers.size),
      sellerId,
      thresholdMinor,
    });

  beforeEach(async () => {
    const clock = new FixedClock(Temporal.Instant.from('2026-12-25T10:00:00Z'));
    targets = new FakeFreeDeliveryTargets();
    thresholds = new MemoryThresholds();
    freeShipping = new MemoryFreeShipping();
    stepUp = new FakeStepUp(() => clock.now());
    audit = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      promotions: new MemoryPromotions(),
      optIns: new MemoryOptIns(),
      reviews: new MemoryReviewQueue(),
      settings: new MemoryPromotionsSetting(),
      firstOrder: new MemoryFirstOrder(),
      thresholds,
      freeShipping,
      policy,
      batchCodes: new MemoryBatchCodes(),
      codeCrypto: new FakeBatchCodeCrypto(),
      flashSales: new FakeFlashSales(),
      sellerActivity: new FakeSellerActivity(),
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3Fakes(),
      stepUp,
      audit: {
        record: (_context, entry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      freeDeliveryTargets: targets,
      sheetWriter: new ExceljsSheetWriter(),
    };
    await new SetPromotionsStatus(gate, deps).execute(admin, { status: 'active' });
    audit.length = 0;
    targets.areas = [
      area('metro', 'Metro', 'North'),
      area('cafe-hill', 'Café Hill', 'South'),
      area('zone-10', 'Zone 10', 'North', false),
      area('zone-2', 'Zone 2', null),
    ];
    zone('metro', base + 500n);
    zone('zone-2', base);
    zone('old-town', base + 900n);
    targets.approved.set(SHOP, 'Shop one').set(BAKERY, 'bakery two');
    targets.otherNames.set(DRAFT, 'Draft store');
    own(BAKERY, base + 10n);
    own(DRAFT, base + 20n);
    own(GONE, base + 30n);
  });

  const page = async (kind: 'areas' | 'sellers', query: Record<string, string> = {}) => {
    const read = await new ListOwnAmounts(gate, deps).execute(admin, { kind, query });
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    return read.value;
  };
  const ids = async (kind: 'areas' | 'sellers', query: Record<string, string> = {}) =>
    (await page(kind, query)).items.map((row) => row.id);
  const change = (input: Record<string, unknown>, context = admin) =>
    new ChangeOwnAmounts(gate, deps).execute(context, {
      kind: 'areas',
      expectedVersion: freeShipping.row?.version ?? 0,
      ...input,
    });
  /** What a dry run of the change answers as its rows. */
  const rowsOf = async (input: Record<string, unknown>) => {
    const seen = await change({ ...input, dryRun: true });
    return seen.ok ? seen.value.rowsKey : undefined;
  };
  const outdated = { ok: false, error: { code: 'promotions.free-delivery-changed' } };
  const invalidAt = (path: string) => ({
    ok: false,
    error: { code: 'validation.failed', fields: [{ path }] },
  });

  describe('the list', () => {
    it('shows every area with what applies, and unknown codes in their own tab', async () => {
      const read = await page('areas');
      expect(read.items).toEqual([
        {
          id: 'cafe-hill',
          name: 'Café Hill',
          region: 'South',
          delivers: true,
          known: true,
          ownMinor: null,
          amountMinor: base,
        },
        expect.objectContaining({ id: 'metro', ownMinor: base + 500n, amountMinor: base + 500n }),
        expect.objectContaining({ id: 'zone-2' }),
        expect.objectContaining({ id: 'zone-10', delivers: false }),
      ]);
      expect(read).toMatchObject({
        total: 4,
        regions: ['North', 'South'],
        settings: { enabled: false, mode: 'WHOLE_CART', currency, defaultMinor: base, version: 0 },
      });
      // An amount of its own that equals the default is still an amount of its own.
      expect(await ids('areas', { view: 'own' })).toEqual(['metro', 'zone-2']);
      expect(await ids('areas', { view: 'default' })).toEqual(['cafe-hill', 'zone-10']);
      expect((await page('areas', { view: 'unknown' })).items).toEqual([
        {
          id: 'old-town',
          name: null,
          region: null,
          delivers: null,
          known: false,
          ownMinor: base + 900n,
          amountMinor: base + 900n,
        },
      ]);
    });

    it('shows the approved sellers, and any other only while it has an amount', async () => {
      const read = await page('sellers');
      // The one whose name nobody knows comes last.
      expect(read.items.map((row) => row.name)).toEqual([
        'bakery two',
        'Draft store',
        'Shop one',
        null,
      ]);
      expect(await ids('sellers', { view: 'default' })).toEqual([SHOP]);
      expect((await page('sellers', { direction: 'desc' })).items.at(-1)?.id).toBe(GONE);
      freeShipping.sellers.delete(DRAFT);
      expect(await ids('sellers')).not.toContain(DRAFT);
    });

    it('searches names in every language, codes and full postcodes', async () => {
      targets.postcodes.set('4000', 'metro');
      expect(await ids('areas', { q: ' CAFE ' })).toEqual(['cafe-hill']);
      expect(await ids('areas', { q: 'zone-1' })).toEqual(['zone-10']);
      expect(await ids('areas', { q: 'fa-metro' })).toEqual(['metro']);
      expect(await ids('areas', { q: '4000' })).toEqual(['metro']);
      expect(await ids('areas', { q: '400' })).toEqual([]);
      expect(await ids('sellers', { q: 'SHOP' })).toEqual([SHOP]);
      expect(await ids('sellers', { q: GONE })).toEqual([GONE]);
    });

    it('filters on state, delivery and the amount that applies, and counts the same', async () => {
      expect(await ids('areas', { region: 'North,South' })).toHaveLength(3);
      expect(await ids('areas', { region: 'North', delivers: 'no' })).toEqual(['zone-10']);
      const atDefault = { amountFrom: String(base), amountTo: String(base) };
      expect(await ids('areas', atDefault)).toEqual(['cafe-hill', 'zone-2', 'zone-10']);
      const count = async (kind: 'areas' | 'sellers', query = {}) =>
        new CountOwnAmounts(gate, deps).execute(admin, { kind, query });
      expect(await count('areas')).toEqual({
        ok: true,
        value: { all: 4, own: 2, default: 2, unknown: 1 },
      });
      expect(await count('areas', atDefault)).toEqual({
        ok: true,
        value: { all: 3, own: 1, default: 2, unknown: 0 },
      });
      expect(await count('sellers')).toEqual({ ok: true, value: { all: 4, own: 3, default: 1 } });
    });

    it('sorts by amount and state, and pages both ways', async () => {
      expect(await ids('areas', { sort: 'amount', direction: 'desc' })).toEqual([
        'metro',
        'zone-10',
        'zone-2',
        'cafe-hill',
      ]);
      expect(await ids('areas', { sort: 'region' })).toEqual([
        'metro',
        'zone-10',
        'cafe-hill',
        'zone-2',
      ]);
      const second = { pageSize: '3', page: '2' };
      expect(await page('areas', second)).toMatchObject({ total: 4, hasNext: false });
      expect(await page('areas', { ...second, paging: 'prev-next', page: '1' })).toMatchObject({
        items: { length: 3 },
        total: null,
        hasNext: true,
      });
    });

    it('refuses what it does not know, and the area words for the sellers', async () => {
      const list = (kind: 'areas' | 'sellers', query: Record<string, string>) =>
        new ListOwnAmounts(gate, deps).execute(admin, { kind, query });
      for (const [kind, query, path] of [
        ['areas', { view: 'soon' }, 'view'],
        ['areas', { sort: 'code' }, 'sort'],
        ['areas', { region: 'a;b' }, 'region'],
        ['areas', { amountFrom: '1.5' }, 'amountFrom'],
        ['areas', { amountFrom: '9', amountTo: '8' }, 'amountTo'],
        ['areas', { zone: 'x' }, 'zone'],
        ['sellers', { view: 'unknown' }, 'view'],
        ['sellers', { region: 'North' }, 'region'],
        ['sellers', { sort: 'region' }, 'sort'],
      ] as const) {
        expect(await list(kind, query)).toMatchObject(invalidAt(path));
      }
    });

    it('is never shown shorter than it is when the names cannot be read', async () => {
      targets.sellersFail = true;
      const refused = { ok: false, error: { code: 'promotions.unavailable' } };
      expect(await new ListOwnAmounts(gate, deps).execute(admin, { kind: 'sellers' })).toEqual(
        refused,
      );
      expect(
        await change({ kind: 'sellers', action: 'set', thresholdMinor: '1', ids: [SHOP] }),
      ).toEqual(refused);
    });

    it('is refused, read and change, to everybody but an admin, and while acting as a seller', async () => {
      const denied = { ok: false, error: { code: 'access.denied' } };
      for (const context of [as('seller'), as('customer'), actingAs]) {
        for (const read of [ListOwnAmounts, CountOwnAmounts, ExportOwnAmounts]) {
          expect(await new read(gate, deps).execute(context, { kind: 'areas' })).toMatchObject(
            denied,
          );
        }
        expect(await change({ action: 'default', ids: ['metro'] }, context)).toMatchObject(denied);
      }
    });
  });

  describe('the file', () => {
    const file = async (kind: 'areas' | 'sellers', query: Record<string, string>) => {
      const made = await new ExportOwnAmounts(gate, deps).execute(admin, { kind, query });
      if (!made.ok) return made.error;
      const chunks: Buffer[] = [];
      for await (const chunk of made.value.chunks) chunks.push(Buffer.from(chunk));
      return { name: made.value.filename, text: Buffer.concat(chunks).toString('utf8') };
    };

    it('holds the rows of the tab and filters, or the chosen ones', async () => {
      const all = await file('areas', { region: 'North', columns: 'region,delivers,source' });
      expect(all).toMatchObject({ name: 'free-delivery-areas-2026-12-25.csv' });
      expect((all as { text: string }).text.replace(/^\uFEFF/, '').split(/\r?\n/)).toEqual([
        'Area code,Area,State,We deliver here,Own amount or default',
        'metro,Metro,North,Yes,Own amount',
        'zone-10,Zone 10,North,No,Default',
        '',
      ]);
      const chosen = await file('areas', { ids: 'old-town,metro', columns: 'amount' });
      expect((chosen as { text: string }).text).toContain('old-town,Not in Service areas,');
      expect(await file('areas', { ids: 'metro,nowhere' })).toEqual({
        code: 'promotions.not-found',
      });
      expect(await file('sellers', { format: 'xlsx' })).toMatchObject({
        name: 'free-delivery-sellers-2026-12-25.xlsx',
      });
      const nameless = (await file('sellers', { ids: GONE })) as { text: string };
      expect(nameless.text).toContain(`${GONE},Store 000005E4`);
      expect(await file('sellers', { columns: 'region' })).toMatchObject({
        code: 'validation.failed',
      });
    });
  });

  describe('the bulk change', () => {
    const low = String(base - 1n);
    const high = String(base + 9000n);

    it('gives the chosen areas one amount in one version, audited one by one', async () => {
      const result = await change({
        action: 'set',
        thresholdMinor: high,
        ids: ['metro', 'cafe-hill'],
      });
      expect(result).toEqual({ ok: true, value: { matched: 2, changed: 2, version: 1 } });
      expect(thresholds.rows.get('cafe-hill')?.thresholdMinor).toBe(base + 9000n);
      expect(thresholds.rows.get('metro')).toEqual({
        id: id(0x700),
        zoneCode: 'metro',
        thresholdMinor: base + 9000n,
      });
      expect(audit.map((entry) => entry.action)).toEqual([
        'promotions.free-shipping-mode.changed',
        'promotions.free-shipping-threshold.changed',
        'promotions.free-shipping-threshold.changed',
      ]);
      const batches = audit
        .slice(1)
        .map((entry) => (entry.after as { batchId?: string } | null)?.batchId);
      expect(batches[0]).toEqual(expect.any(String));
      expect(batches[1]).toBe(batches[0]);
      expect(stepUp.spent).toEqual([]);
    });

    it('needs one code for the whole change when any amount ends lower', async () => {
      const input = { action: 'set', thresholdMinor: low, ids: ['metro', 'cafe-hill'] };
      expect(await change(input)).toMatchObject({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'promotions.free-delivery.change' },
      });
      expect(thresholds.rows.has('cafe-hill')).toBe(false);
      stepUp.fresh = true;
      expect((await change(input)).ok).toBe(true);
      expect(stepUp.subjects).toEqual(['free-delivery-0']);
      // Back to the default is lower for an amount above it, and higher for one below it.
      expect((await change({ action: 'default', ids: ['metro', 'cafe-hill'] })).ok).toBe(true);
      expect(await change({ action: 'default', ids: ['zone-2'] })).toMatchObject({ ok: true });
      zone('metro', base + 5n);
      expect(await change({ action: 'default', ids: ['metro'] })).toMatchObject({
        ok: false,
        error: { code: 'second-factor.required' },
      });
    });

    it('works out "everything that matches" itself, and refuses other rows', async () => {
      const matching = { view: 'default', region: 'North,South' };
      const all = { action: 'set', thresholdMinor: high, matching };
      const expectedRows = await rowsOf(all);
      expect(await change({ ...all, dryRun: true })).toEqual({
        ok: true,
        value: { matched: 2, changed: 2, version: 0, rowsKey: expectedRows },
      });
      expect(await change(all)).toMatchObject(invalidAt('expectedRows'));
      // As many rows as before, but one is another: a region changed for one and for another.
      const { areas } = targets;
      targets.areas = areas!.map((one) =>
        one.code === 'cafe-hill' ? { ...one, region: 'West' } : one,
      );
      targets.areas = [...targets.areas, area('new-town', 'New Town', 'South')];
      expect(await change({ ...all, dryRun: true })).toMatchObject({ value: { matched: 2 } });
      expect(await change({ ...all, expectedRows })).toEqual(outdated);
      expect(freeShipping.row).toBeNull();
      targets.areas = areas;
      expect(await change({ ...all, expectedRows })).toMatchObject({ value: { changed: 2 } });
      expect(await ids('areas', { view: 'default' })).toEqual([]);
    });

    it('refuses a change made on settings or rows that are not what was seen', async () => {
      const set = { action: 'set', thresholdMinor: high };
      expect((await change({ ...set, ids: ['metro'] })).ok).toBe(true);
      expect(await change({ ...set, ids: ['zone-2'], expectedVersion: 0 })).toEqual(outdated);
      // Archived meanwhile: no amount for a code that is no area, and nothing for the others.
      expect(await change({ ...set, ids: ['zone-2', 'old-town'] })).toEqual(outdated);
      expect(await change({ ...set, ids: ['zone-2', 'nowhere'] })).toEqual(outdated);
      expect(await change({ action: 'default', ids: ['old-town'] })).toEqual(outdated);
      expect(await change({ action: 'remove', ids: ['metro'] })).toEqual(outdated);
      expect(thresholds.rows.get('zone-2')?.thresholdMinor).toBe(base);
      freeShipping.contended = true;
      expect(await change({ ...set, ids: ['zone-2'] })).toMatchObject({
        error: { code: 'promotions.invalid-state' },
      });
    });

    it('refuses when another change is saved between its reading and its lock', async () => {
      const read = freeShipping.findForUpdate.bind(freeShipping);
      freeShipping.findForUpdate = async () => ({ ...(await read())!, version: 7 });
      expect(await change({ action: 'set', thresholdMinor: high, ids: ['zone-2'] })).toEqual(
        outdated,
      );
      expect(audit).toEqual([]);
    });

    it('gives no amount to an area that is archived between its reading and its lock', async () => {
      const read = freeShipping.findForUpdate.bind(freeShipping);
      freeShipping.findForUpdate = () => {
        targets.areas = targets.areas!.filter((one) => one.code !== 'zone-2');
        return read();
      };
      const set = { action: 'set', thresholdMinor: high, ids: ['metro', 'zone-2'] };
      expect(await change(set)).toEqual(outdated);
      expect(audit).toEqual([]);
    });

    it('removes the amounts of unknown areas only', async () => {
      stepUp.fresh = true;
      const unknown = { action: 'remove', matching: { view: 'unknown' } };
      const remove = { ...unknown, expectedRows: await rowsOf(unknown) };
      expect(await change(remove)).toMatchObject({ value: { changed: 1 } });
      expect([...thresholds.rows.keys()]).toEqual(['metro', 'zone-2']);
      expect(await change({ ...remove, matching: {} })).toMatchObject(invalidAt('matching.view'));
      expect(
        await change({ ...remove, action: 'default', matching: { view: 'unknown' } }),
      ).toMatchObject(invalidAt('matching.view'));
    });

    it('changes sellers the same way, against the default of the sellers', async () => {
      const sellers = { kind: 'sellers', expectedVersion: 0 };
      const made = await change({
        ...sellers,
        action: 'set',
        thresholdMinor: high,
        ids: [SHOP, DRAFT],
      });
      expect(made).toMatchObject({ value: { changed: 2, version: 1 } });
      expect(freeShipping.sellers.get(SHOP)?.thresholdMinor).toBe(base + 9000n);
      expect(audit.at(-1)).toMatchObject({
        action: 'promotions.seller-free-shipping-threshold.changed',
        after: { sellerId: expect.any(String) as string, batchId: expect.any(String) as string },
      });
      stepUp.fresh = true;
      const clear = { kind: 'sellers', action: 'default', matching: { view: 'own' } };
      const expectedRows = await rowsOf(clear);
      expect(await change({ ...clear, expectedRows })).toMatchObject({ value: { changed: 4 } });
      expect(freeShipping.sellers.size).toBe(0);
      expect(await change({ kind: 'sellers', action: 'remove', ids: [SHOP] })).toMatchObject(
        invalidAt('action'),
      );
    });

    it('writes nothing, and asks nothing, when the rows are already so', async () => {
      const same = { action: 'set', thresholdMinor: String(base), ids: ['zone-2'] };
      expect(await change(same)).toEqual({
        ok: true,
        value: { matched: 1, changed: 0, version: 0 },
      });
      expect(audit).toEqual([]);
      expect(freeShipping.row).toBeNull();
    });

    it('takes a bounded, well-formed request only', async () => {
      const set = { action: 'set', thresholdMinor: high };
      const KEY = '0'.repeat(64);
      const many = Array.from({ length: MAX_BULK_AMOUNTS + 1 }, (_, n) => `area-${n}`);
      for (const [input, path] of [
        [{ action: 'delete', ids: ['metro'] }, 'action'],
        [{ action: 'set', ids: ['metro'] }, 'thresholdMinor'],
        [{ ...set, thresholdMinor: '0', ids: ['metro'] }, 'thresholdMinor'],
        [{ action: 'default', thresholdMinor: '5', ids: ['metro'] }, 'thresholdMinor'],
        [{ ...set, expectedVersion: '0', ids: ['metro'] }, 'expectedVersion'],
        [set, 'ids'],
        [{ ...set, ids: ['metro'], matching: {}, expectedRows: undefined }, 'ids'],
        [{ ...set, ids: [] }, 'ids'],
        [{ ...set, ids: many }, 'ids'],
        [{ ...set, ids: ['bad code'] }, 'ids.0'],
        [{ ...set, ids: ['metro'], expectedRows: KEY }, 'expectedRows'],
        [{ ...set, matching: {}, expectedRows: 'x' }, 'expectedRows'],
        [{ ...set, matching: { sort: 'name' }, expectedRows: KEY }, 'matching.sort'],
        [{ ...set, ids: ['metro'], dryRun: 'yes' }, 'dryRun'],
      ] as const) {
        expect(await change(input)).toMatchObject(invalidAt(path));
      }
      targets.areas = many.map((one) => area(one, one, null));
      expect(await change({ ...set, matching: { view: 'default' }, expectedRows: KEY })).toEqual({
        ok: false,
        error: { code: 'batch.too-large', max: MAX_BULK_AMOUNTS, total: many.length },
      });
    });
  });
});
