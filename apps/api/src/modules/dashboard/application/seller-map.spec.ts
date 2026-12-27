import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKET_MAP_DIRS,
  TEST_SERVICE_AREA_CONFIG_DIRS,
} from '../../../../test/support/test-config';
import type { PermissionKey } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter, type SheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketMapFiles } from '../../../platform/market-config/market-map-files';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { loadServiceAreas } from '../../../platform/market-config/service-area-config';
import { FixedServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import { resolvePeriodRequest } from '../../reporting/domain/period';
import type { MapStanding, SellerMapSeller } from '../../sellers';
import { MarketSellerMapSource } from '../infrastructure/market-seller-map-source';
import {
  mapPostcodeListBody,
  sellerMapCoverageBody,
} from '../presentation/seller-map-coverage.dto';
import { sellerMapPostcodeBody, sellerMapTotalsBody } from '../presentation/seller-map.dto';
import type { MapPostcodeSelection } from './map-postcode-list';
import type { MapPostcodeFilter } from '../domain/map-postcodes';
import type { SellerMapDependencies } from './seller-map-flow';
import { ExportMapPostcodes } from './use-cases/export-map-postcodes.use-case';
import { ExportMapSellers } from './use-cases/export-map-sellers.use-case';
import { ListMapPostcodes } from './use-cases/list-map-postcodes.use-case';
import { ListMapSellers, type MapSellerFilter } from './use-cases/list-map-sellers.use-case';
import { OpenMapPostcode } from './use-cases/open-seller-map-postcode.use-case';
import { ViewMapFilters } from './use-cases/view-map-filters.use-case';
import { ViewSellerMapCoverage } from './use-cases/view-seller-map-coverage.use-case';
import { ViewSellerMapTotals } from './use-cases/view-seller-map-totals.use-case';
import { ViewStreetMap } from './use-cases/view-street-map.use-case';

// The use cases behind the seller map and its filters in the Sellers list (PRs 2 and 4, ADR-0074) on the real configuration, map
// files and service areas of both Market fixtures. Both have councils; `withoutCouncils` is a Market
// whose council boundaries are not in.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const files = new MarketMapFiles(TEST_MARKET_MAP_DIRS);
const areas = new FixedServiceAreaReader(
  loadServiceAreas(TEST_SERVICE_AREA_CONFIG_DIRS, TEST_MARKET_IDS),
);
const withoutCouncils = new MarketSellerMapSource(
  markets,
  {
    of: (market: Parameters<typeof files.of>[0]) => ({ ...files.of(market)!, councils: new Map() }),
  } as unknown as MarketMapFiles,
  areas,
);
const STREET_MAP = { state: 'panel', token: 'pk.x', lightStyle: 'l', darkStyle: 'd' } as const;
const SELLERS = 'sellers.seller.view' as PermissionKey;
const ACCESS = 'identity.seller-access.view' as PermissionKey;
const ORDERS = 'ordering.order.view' as PermissionKey;
const MONEY = 'commission-payouts.settlement.view' as PermissionKey;
const DETAILS = 'sellers.business-details.view' as PermissionKey;
const PRODUCTS = 'catalog.product.view' as PermissionKey;
const PAGE = [SELLERS, ACCESS] as const;
const ALL = [...PAGE, ORDERS, MONEY, DETAILS, PRODUCTS] as const;
const SINCE = Temporal.Instant.from('2026-12-01T00:00:00Z');
const NOW = Temporal.Instant.from('2026-12-20T01:00:00Z');
const BREAK_END = Temporal.Instant.from('2026-12-27T14:00:00Z');
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const COUNTRY = { region: null, area: null };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

interface Place {
  /** Two postcodes of one service area, one of the region outside every area, one of another region. */
  readonly inArea: readonly [string, string];
  readonly outside: string;
  readonly otherRegion: string;
  /** In the area by its number, without a shape. */
  readonly poBox: string | null;
  readonly region: string;
  readonly area: string;
  readonly councilLabel: string;
  /** Of the first postcode of the area. */
  readonly council: { readonly code: string; readonly name: string };
}
const PLACES: Record<string, Place> = {
  AU: {
    inArea: ['4113', '4000'],
    outside: '4217',
    otherRegion: '2000',
    poBox: '4001',
    region: 'QLD',
    area: 'greater-brisbane',
    councilLabel: 'Council area',
    council: { code: 'lgaf711db11e308', name: 'Brisbane City' },
  },
  ZZ: {
    inArea: ['1000001', '1000002'],
    outside: '3000001',
    otherRegion: '5000001',
    poBox: null,
    region: 'ZA',
    area: 'zz-central',
    councilLabel: 'District',
    council: { code: 'z-1', name: 'West Zed' },
  },
};

describe.each(TEST_MARKET_IDS)('the seller map in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const place = PLACES[code]!;
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id(0xa1),
      sessionId: id(0xa2),
      sellerId: null,
    }),
  );
  let sellers: SellerMapSeller[];
  let orders: Map<string, number>;
  let sales: Map<string, { goodsAmount: bigint; sold: boolean }>;
  let marketHasSold: boolean;
  let asked: string[];
  let broken: Set<string>;
  let hang: boolean;
  /** By seller; a seller that is not named has one active Offer, and no break. */
  let offers: Map<string, number>;
  let breaks: Map<string, object>;
  let limits: { sellerIds: readonly string[]; postcode: string | null; list: unknown }[];

  beforeEach(() => {
    sellers = [];
    orders = new Map();
    sales = new Map();
    marketHasSold = true;
    asked = [];
    broken = new Set();
    hang = false;
    offers = new Map();
    breaks = new Map();
    limits = [];
  });

  /** `count` sellers of one postcode, each with one order of `amount` when it is above zero. */
  function add(
    postcode: string | null,
    count: number,
    amount = 0n,
    standing: MapStanding = 'approved',
  ) {
    for (let n = 0; n < count; n += 1) {
      const sellerId = id<'Seller'>(0x1000 + sellers.length);
      sellers.push({ sellerId, standing, since: SINCE, postcode, inActivity: true });
      if (amount > 0n) {
        orders.set(sellerId, 1);
        sales.set(sellerId, { goodsAmount: amount, sold: true });
      }
    }
  }

  function setUp(keys: readonly PermissionKey[], source?: SellerMapDependencies['source']) {
    const gate = createUseCaseGate(markets, {
      check: (_context, { rule }) =>
        Promise.resolve(
          rule.kind === 'permissions' && rule.allOf.every((key) => keys.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    });
    const currency = CURRENCIES[code]!;
    const range = resolvePeriodRequest('30d', '2026-12-20' as never);
    if (!range.ok) throw new Error('bad period');
    const frame = { generatedAt: SINCE, currency, period: range.value } as never as object;
    const part = <T>(name: string, highlight: T) => {
      asked.push(name);
      if (hang) return new Promise(() => {});
      return broken.has(name)
        ? Promise.reject(new Error('down'))
        : Promise.resolve(ok({ ...frame, highlight }));
    };
    const areaNames = [{ code: place.area, name: 'The area' }];
    const deps = {
      viewer: {
        describe: () =>
          Promise.resolve(
            ok({
              population: 'admin',
              sellerId: null,
              sellerAccessState: null,
              permissionKeys: keys,
            }),
          ),
      },
      source: source ?? new MarketSellerMapSource(markets, files, areas),
      sellers: {
        sellerMapSellers: () => {
          asked.push('sellers');
          return Promise.resolve(
            broken.has('sellers')
              ? err({ code: 'sellers.unavailable' })
              : ok({ sellers, areas: areaNames }),
          );
        },
        openSellerMapPostcode: (_context: CallContext, input: { postcode: string }) => {
          asked.push('names');
          if (broken.has('names')) return Promise.resolve(err({ code: 'sellers.unavailable' }));
          const here = sellers.filter(({ postcode }) => postcode === input.postcode);
          const rows = here.map((one) => ({
            ...one,
            storeName: `Shop ${one.sellerId.slice(-2)}`,
            mainActivityId: null,
          }));
          return Promise.resolve(ok({ sellers: here, rows, areas: areaNames }));
        },
        mapSellerList: (_context: CallContext, input: (typeof limits)[number]) => {
          limits.push(input);
          return Promise.resolve(
            broken.has('list')
              ? err({ code: 'search.too-broad' })
              : ok({ total: input.sellerIds.length }),
          );
        },
        mapSellerExport: (_context: CallContext, input: (typeof limits)[number]) => {
          limits.push(input);
          return Promise.resolve(ok({ filename: 'sellers.csv' }));
        },
        storeBreaksOf: (_context: CallContext, ids: readonly string[]) => {
          asked.push('breaks');
          return Promise.resolve(
            broken.has('breaks')
              ? err({ code: 'sellers.unavailable' })
              : ok(new Map(ids.map((one) => [one, breaks.get(one) ?? { kind: 'none' }]))),
          );
        },
      },
      catalog: {
        activeOfferCounts: (_context: CallContext, ids: readonly string[]) => {
          asked.push('offers');
          return broken.has('offers')
            ? Promise.reject(new Error('down'))
            : Promise.resolve(ok(new Map(ids.map((one) => [one, offers.get(one) ?? 1]))));
        },
      },
      streetMap: { of: () => STREET_MAP },
      clock: { now: () => NOW },
      reporting: {
        resolvePeriod: () => ok(range.value),
        marketplaceSellerOrders: () => part('orders', { ordersPaid: orders, marketHasSold }),
        marketplaceSellerSales: () => part('sales', sales),
      },
      sheetWriter: new ExceljsSheetWriter(),
      timeoutMs: 40,
    } as unknown as SellerMapDependencies & { sheetWriter: SheetWriter };
    return {
      totals: new ViewSellerMapTotals(gate, deps),
      open: new OpenMapPostcode(gate, deps),
      filters: new ViewMapFilters(gate, deps),
      streetMap: new ViewStreetMap(gate, deps),
      list: new ListMapSellers(gate, deps),
      file: new ExportMapSellers(gate, deps),
      coverage: new ViewSellerMapCoverage(gate, deps),
      postcodes: new ListMapPostcodes(gate, deps),
      postcodeFile: new ExportMapPostcodes(gate, deps),
    };
  }

  const view = async (
    keys: readonly PermissionKey[],
    scope: object = COUNTRY,
    source?: SellerMapDependencies['source'],
  ) => {
    const out = await setUp(keys, source).totals.execute(admin, {
      period: '30d',
      scope: { ...COUNTRY, ...scope },
      activityId: null,
    });
    if (!out.ok) throw new Error(out.error.code);
    return sellerMapTotalsBody(out.value);
  };
  const open = async (keys: readonly PermissionKey[], postcode = place.inArea[0]) => {
    const out = await setUp(keys).open.execute(admin, {
      period: '30d',
      at: { postcode },
      activityId: null,
      page: 1,
    });
    if (!out.ok) throw new Error(out.error.code);
    return sellerMapPostcodeBody(out.value);
  };
  const minor = (body: { gmvWithTax: { amountMinor: string } | null } | null) =>
    body?.gmvWithTax?.amountMinor ?? null;
  const row = (body: Awaited<ReturnType<typeof view>>, name: string | null) =>
    body.rows.find((one) => one.code === name)!;

  it('counts the country by region, with the names of the Market', async () => {
    add(place.inArea[0], 2, 1_000n);
    add(place.outside, 1);
    add(place.otherRegion, 1, 500n, 'suspended');
    add(place.inArea[1], 1, 0n, 'waiting');
    add(null, 1);
    const body = await view(ALL);
    expect(body.scope).toEqual({
      level: 'country',
      region: null,
      area: null,
      name: code === 'AU' ? 'Australia' : 'Zedland',
      box: expect.any(Array) as number[],
    });
    expect(body.selling).toBe('known');
    expect(body.rowKind).toBe('region');
    expect(body.rows).toHaveLength(code === 'AU' ? 8 : 2);
    expect(body.total.counts).toEqual({
      approved: 4,
      selling: 2,
      notSelling: 2,
      waiting: 1,
      suspended: 1,
      orders: 2,
      sellingRateBp: null,
    });
    expect(row(body, place.region)).toMatchObject({
      kind: 'region',
      name: code === 'AU' ? 'Queensland' : 'Zed Alpha',
      counts: { approved: 3, selling: 2, waiting: 1, suspended: 0 },
    });
    expect(body.notOnMap.counts).toMatchObject({ approved: 1, waiting: 0 });
    // The suspended seller's sales are in the money, not among the selling ones.
    expect(minor(body.total.money)).toBe('2500');
    expect(body.withoutCircle).toBe(1);
  });

  it('shows the areas of a region, those outside every area, and the remainder', async () => {
    add(place.inArea[0], 2);
    add(place.outside, 3);
    const body = await view(ALL, { region: place.region });
    expect(body.rowKind).toBe('area');
    expect(row(body, place.area)).toMatchObject({ name: 'The area', counts: { approved: 2 } });
    expect(body.rows.at(-1)).toMatchObject({
      kind: 'outside',
      code: null,
      counts: { approved: 3 },
    });
    // Only the circles outside every area; those inside are the area's.
    expect(body.postcodes!.map(({ postcode }) => postcode)).toEqual([place.outside]);
  });

  it('answers an area without councils while none is known, and by council where they are', async () => {
    add(place.inArea[0], 2, 700n);
    add(place.inArea[1], 3);
    if (place.poBox !== null) add(place.poBox, 1, 300n);
    const scope = { region: place.region, area: place.area };
    const body = await view(ALL, scope);
    expect(body.scope).toMatchObject({ level: 'area', name: 'The area' });
    const [west, south, east, north] = body.scope.box!;
    for (const { centre } of body.postcodes!) {
      const [lng, lat] = centre!;
      expect(lng >= west && lng <= east && lat >= south && lat <= north).toBe(true);
    }
    expect(body.postcodes!.map((one) => [one.postcode, one.counts.approved])).toEqual(
      [...place.inArea].sort().map((postcode) => [postcode, postcode === place.inArea[0] ? 2 : 3]),
    );
    // Both postcodes of the area lie in one council in Australia, in two in the other Market.
    expect(body.settings.councilLabel).toBe(place.councilLabel);
    expect(body.rowKind).toBe('council');
    expect(row(body, place.council.code)).toMatchObject({
      name: place.council.name,
      counts: { approved: code === 'AU' ? 5 : 2 },
    });
    if (code === 'ZZ') {
      expect(row(body, 'z-2')).toMatchObject({ name: 'East Zed', counts: { approved: 3 } });
    }
    expect(body.postcodesWithSeller).toBe(2);

    // Councils unknown: no label, no rows, and the totals and circles are the same without them.
    const bare = await view(ALL, scope, withoutCouncils);
    expect(bare.settings.councilLabel).toBeNull();
    expect(bare.rowKind).toBeNull();
    expect(bare.rows).toEqual([]);
    const gone = place.poBox === null ? 0 : 1;
    expect(bare.total.counts.approved).toBe(5 + gone);
    expect(bare.notOnMap.counts.approved).toBe(gone);
    expect(bare.withoutCircle).toBe(gone);
    expect(minor(bare.total.money)).toBe(code === 'AU' ? '1700' : '1400');
    expect(bare.total).toEqual(body.total);
  });

  describe('what each key adds', () => {
    beforeEach(() => {
      add(place.inArea[0], 6, 1_000n);
      add(place.outside, 2, 77_777n);
    });

    it('answers a viewer of the page alone the counts, and reads no order and no sale', async () => {
      const body = await view(PAGE, { region: place.region });
      expect(body.selling).toBe('hidden');
      expect(body.money).toBeNull();
      expect(body.postcodes).toBeNull();
      expect(body.otherAreas).toBeNull();
      expect(body.total).toEqual({
        counts: {
          approved: 8,
          selling: null,
          notSelling: null,
          waiting: 0,
          suspended: 0,
          orders: null,
          sellingRateBp: null,
        },
        money: null,
      });
      expect(body.rows.every((one) => one.money === null)).toBe(true);
      expect(asked).toEqual(['sellers']);
      expect(JSON.stringify(body)).not.toContain(place.inArea[0]);
      expect(JSON.stringify(body)).not.toContain('77777');
    });

    it('without the orders key: no selling, not selling, orders or rate', async () => {
      const body = await view([...PAGE, MONEY, DETAILS], { region: place.region });
      expect(body.selling).toBe('hidden');
      expect(body.total.counts).toMatchObject({ approved: 8, selling: null, orders: null });
      expect(minor(body.total.money)).toBe('161554');
      expect(asked).not.toContain('orders');
    });

    it('without the money key: no money anywhere', async () => {
      const body = await view([...PAGE, ORDERS, DETAILS], { region: place.region });
      expect(body.money).toBeNull();
      expect(body.otherAreas).toBeNull();
      expect(JSON.stringify(body)).not.toContain('gmvWithTax');
      expect(asked).not.toContain('sales');
    });

    it('without business details: no postcode, and no money of a group under five', async () => {
      const body = await view([...PAGE, ORDERS, MONEY], { region: place.region });
      expect(body.postcodes).toBeNull();
      // Two shops outside every area: their sum could be told by subtraction, so both are merged.
      expect(row(body, place.area).money).toEqual({ status: 'merged', gmvWithTax: null });
      expect(body.rows.at(-1)!.money).toEqual({ status: 'merged', gmvWithTax: null });
      expect(body.otherAreas).toMatchObject({ amountMinor: '161554' });
      const text = JSON.stringify(body);
      expect(text).not.toContain('155554');
      expect(text).not.toContain('"6000"');
      expect(text).not.toContain(place.outside);
      // Opening the merged area says no more than its row did.
      const area = await view([...PAGE, ORDERS, MONEY], { region: place.region, area: place.area });
      expect(area.total.money).toEqual({ status: 'withheld', gmvWithTax: null });
    });

    it.each([
      ['sellers.seller.view', SELLERS],
      ['identity.seller-access.view', ACCESS],
    ])('refuses the page without %s and reads nothing', async (_name, missing) => {
      const keys = ALL.filter((key) => key !== missing);
      const { totals, open: openOne } = setUp(keys);
      const denied = { ok: false, error: { code: 'access.denied' } };
      await expect(
        totals.execute(admin, { period: '30d', scope: COUNTRY, activityId: null }),
      ).resolves.toEqual(denied);
      await expect(
        openOne.execute(admin, {
          period: '30d',
          at: { postcode: place.inArea[0] },
          activityId: null,
          page: 1,
        }),
      ).resolves.toEqual(denied);
      expect(asked).toEqual([]);
    });

    it('refuses a postcode without business details, unread and unaudited', async () => {
      const { open: openOne } = setUp([...PAGE, ORDERS, MONEY]);
      await expect(
        openOne.execute(admin, {
          period: '30d',
          at: { postcode: place.inArea[0] },
          activityId: null,
          page: 1,
        }),
      ).resolves.toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(asked).toEqual([]);
    });
  });

  /** Six sellers of one postcode that do not sell: one of each reason, one unreadable, and two at once. */
  function addReasons() {
    const from = sellers.length;
    add(place.inArea[0], 6);
    const [noProduct, paused, recent, , unreadable, two] = sellers.slice(from);
    offers.set(noProduct!.sellerId, 0);
    const onBreak = { kind: 'break', zone: 'Australia/Brisbane', break: { until: BREAK_END } };
    breaks.set(paused!.sellerId, onBreak);
    breaks.set(two!.sellerId, onBreak);
    breaks.set(unreadable!.sellerId, { kind: 'unreadable' });
    const yesterday = NOW.subtract({ hours: 24 });
    sellers = sellers.map((one) =>
      one === recent || one === two ? { ...one, since: yesterday } : one,
    );
  }

  describe('why sellers are not selling', () => {
    it('gives each seller one reason, and they add up to the figure', async () => {
      add(place.inArea[0], 2, 100n);
      add(place.inArea[1], 1, 0n, 'suspended');
      addReasons();
      const body = await view(ALL);
      expect(body.total.counts.notSelling).toBe(6);
      expect(body.whyNotSelling).toEqual({
        status: 'ok',
        noProduct: 1,
        noOrder: 1,
        paused: 2,
        recent: 1,
        unknown: 1,
      });
    });

    it('follows the activity filter and the scope, as the figure does', async () => {
      addReasons();
      add(place.outside, 2);
      sellers = sellers.map((one, at) => ({ ...one, inActivity: at === 0 || at >= 6 }));
      const why = { status: 'ok', noProduct: 1, noOrder: 0, paused: 0, recent: 0, unknown: 0 };
      const body = await view(ALL, { region: place.region, area: place.area });
      expect(body.total.counts.notSelling).toBe(1);
      expect(body.whyNotSelling).toEqual(why);
      expect((await view(ALL)).whyNotSelling).toEqual({ ...why, noOrder: 2 });
    });

    it('says nothing about products without their key, and does not ask', async () => {
      addReasons();
      const body = await view(ALL.filter((key) => key !== PRODUCTS));
      expect(body.whyNotSelling).toEqual({
        status: 'ok',
        noProduct: null,
        noOrder: null,
        paused: 2,
        recent: 1,
        unknown: 3,
      });
      expect(asked).not.toContain('offers');
    });

    it.each(['offers', 'breaks'])('guesses no reason when the %s cannot be read', async (part) => {
      addReasons();
      broken = new Set([part]);
      const body = await view(ALL);
      expect(body.total.counts.notSelling).toBe(6);
      expect(body.whyNotSelling).toMatchObject({ status: 'error', noProduct: null, noOrder: null });
      const opened = await open(ALL);
      expect(opened.reasonsRead).toBe(false);
      expect(opened.sellers.every(({ reason }) => reason === null)).toBe(true);
    });

    it('is not asked while nobody can be called not selling', async () => {
      addReasons();
      expect((await view([...PAGE, PRODUCTS])).whyNotSelling).toBeNull();
      marketHasSold = false;
      expect((await view(ALL)).whyNotSelling).toBeNull();
      expect(asked).not.toContain('offers');
      expect(asked).not.toContain('breaks');
    });

    it('names the reason of each seller of an opened postcode', async () => {
      add(place.inArea[0], 1, 100n);
      addReasons();
      const body = await open(ALL);
      expect(body.reasonsRead).toBe(true);
      expect(body.sellers.map(({ reason }) => reason)).toEqual([
        null,
        'no-product',
        'paused',
        'recent',
        'no-order',
        null,
        'paused',
      ]);
      expect(body.sellers[2]).toMatchObject({
        pausedUntil: '2026-12-27T14:00:00Z',
        pausedZone: 'Australia/Brisbane',
      });
      expect(body.sellers[1]).toMatchObject({ pausedUntil: null, pausedZone: null });
    });
  });

  // An acting-as session cannot be minted here; `isPlatformAdminActor`'s own spec covers it.
  it.each(['seller', 'customer'] as const)(
    'refuses a session of %s on both reads, and reads nothing',
    async (who) => {
      const context = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: who,
          accountId: id(0xb1),
          sessionId: id(0xb2),
          sellerId: who === 'seller' ? id(0xb3) : null,
        }),
      );
      const { totals, open: openOne } = setUp(ALL);
      const denied = { ok: false, error: { code: 'access.denied' } };
      await expect(
        totals.execute(context, { period: '30d', scope: COUNTRY, activityId: null }),
      ).resolves.toEqual(denied);
      await expect(
        openOne.execute(context, {
          period: '30d',
          at: { postcode: place.inArea[0] },
          activityId: null,
          page: 1,
        }),
      ).resolves.toEqual(denied);
      expect(asked).toEqual([]);
    },
  );

  if (code === 'AU') {
    it('talks of no "Other areas" where an area has no councils to list', async () => {
      add(place.inArea[0], 8, 100n);
      add(place.poBox, 1, 900n);
      const body = await view(
        [...PAGE, ORDERS, MONEY],
        { region: 'QLD', area: place.area },
        withoutCouncils,
      );
      expect(body).toMatchObject({ rowKind: null, rows: [], otherAreas: null });
      expect(minor(body.total.money)).toBe('1700');
      expect(body.notOnMap.money).toEqual({ status: 'withheld', gmvWithTax: null });
    });
  }

  it('never follows the activity filter with the money', async () => {
    add(place.inArea[0], 5, 1_000n);
    sellers = sellers.map((one, n) => ({ ...one, inActivity: n === 0 }));
    const body = await view(ALL);
    expect(body.total.counts).toMatchObject({ approved: 1, selling: 1 });
    expect(minor(body.total.money)).toBe('5000');
  });

  it('keeps the sales of a seller that is gone from the map in the remainder', async () => {
    add(place.inArea[0], 1, 1_000n);
    sales.set(id(0xdead), { goodsAmount: 250n, sold: true });
    const body = await view(ALL);
    expect(minor(body.total.money)).toBe('1250');
    expect(minor(body.notOnMap.money)).toBe('250');
    expect(body.notOnMap.counts.approved).toBe(0);
  });

  it('calls nobody "not selling" before the first order of the Market', async () => {
    add(place.inArea[0], 3);
    marketHasSold = false;
    const body = await view(ALL);
    expect(body.selling).toBe('before-first-order');
    expect(body.total.counts).toMatchObject({ approved: 3, selling: null, notSelling: null });
    expect((await open(ALL)).sellers.map(({ status }) => status)).toEqual(
      Array.from({ length: 3 }, () => 'approved'),
    );
  });

  it('keeps the counts when the orders or the sales fail or take too long', async () => {
    add(place.inArea[0], 3, 100n);
    broken = new Set(['orders']);
    const noOrders = await view(ALL);
    expect(noOrders).toMatchObject({ selling: 'error', money: { status: 'ok' } });
    expect(noOrders.total.counts).toMatchObject({ approved: 3, selling: null });
    broken = new Set(['sales']);
    const noSales = await view(ALL);
    expect(noSales).toMatchObject({
      selling: 'known',
      money: { status: 'error', currency: null },
      total: { money: null, counts: { selling: 3 } },
    });
    broken = new Set();
    hang = true;
    expect(await view(ALL)).toMatchObject({ selling: 'error', money: { status: 'error' } });
  });

  it('is unavailable without the sellers: a map of nobody would be a lie', async () => {
    broken = new Set(['sellers', 'names']);
    await expect(view(ALL)).rejects.toThrow('access.unavailable');
    await expect(open(ALL)).rejects.toThrow('access.unavailable');
  });

  it('refuses a scope the Market does not have, before any read', async () => {
    const { totals } = setUp(ALL);
    const ask = (scope: { region: string | null; area: string | null }) =>
      totals.execute(admin, { period: '30d', scope, activityId: null });
    const refused = (path: string) => ({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: 'unknown' }] },
    });
    await expect(ask({ region: 'XX', area: null })).resolves.toEqual(refused('region'));
    await expect(ask({ region: place.region, area: 'atlantis' })).resolves.toEqual(refused('area'));
    await expect(ask({ region: null, area: place.area })).resolves.toEqual(refused('area'));
    expect(asked).toEqual([]);
  });

  it('says a Market has no map, before any read', async () => {
    const { totals } = setUp(ALL, { of: () => Promise.resolve(null) });
    await expect(
      totals.execute(admin, { period: '30d', scope: COUNTRY, activityId: null }),
    ).resolves.toEqual({ ok: false, error: { code: 'seller-map.not-available' } });
    expect(asked).toEqual([]);
  });

  describe('an opened postcode', () => {
    it('names its sellers with their orders and its place', async () => {
      add(place.inArea[0], 1, 1_234n);
      add(place.inArea[0], 1);
      const body = await open(ALL);
      expect(body).toMatchObject({
        postcode: place.inArea[0],
        hasShape: true,
        region: { code: place.region },
        area: { code: place.area, name: 'The area' },
        council: place.council,
        selling: 'known',
        sellerCount: 2,
        page: 1,
        pageSize: 50,
      });
      expect(minor(body.total.money)).toBe('1234');
      expect(body.sellers).toEqual([
        expect.objectContaining({ storeName: 'Shop 00', status: 'selling', orders: 1 }),
        expect.objectContaining({ storeName: 'Shop 01', status: 'not-selling', orders: 0 }),
      ]);
      // The orders and sales come first, so that the audit row belongs to an answer that goes out.
      expect(asked.slice(0, 3)).toEqual(['orders', 'sales', 'names']);
    });

    it('opens the postcode of a seller, and says when it has none', async () => {
      add(place.inArea[1], 2);
      add(null, 1);
      const find = (sellerId: string) =>
        setUp(ALL).open.execute(admin, {
          period: '30d',
          at: { sellerId },
          activityId: null,
          page: 1,
        });
      const found = await find(sellers[0]!.sellerId);
      if (!found.ok) throw new Error(found.error.code);
      expect(found.value).toMatchObject({ postcode: place.inArea[1], sellerCount: 2 });
      asked = [];
      const missing = {
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'sellerId', code: 'not-on-map' }] },
      };
      expect(await find(sellers[2]!.sellerId)).toEqual(missing);
      expect(await find(id(0xdead))).toEqual(missing);
      expect(asked).toEqual(['sellers', 'sellers']);
    });

    it('leaves out orders and money without their keys', async () => {
      add(place.inArea[0], 1, 1_234n);
      const body = await open([...PAGE, DETAILS]);
      expect(body).toMatchObject({ selling: 'hidden', money: null, total: { money: null } });
      expect(body.sellers).toEqual([expect.objectContaining({ status: 'approved', orders: null })]);
      expect(asked).toEqual(['names']);
      expect(JSON.stringify(body)).not.toContain('1234"');
    });

    it('opens a postcode without a shape', async () => {
      const postcode = place.poBox ?? 'ZZ19AA';
      add(postcode, 1);
      expect(await open(ALL, postcode)).toMatchObject({
        hasShape: false,
        centre: null,
        council: null,
        sellerCount: 1,
      });
    });
  });

  describe('the Sellers list by the filters of the map', () => {
    const NONE: MapSellerFilter = {
      status: null,
      reason: null,
      region: null,
      area: null,
      selection: null,
      postcode: null,
    };
    const input = (filter: Partial<MapSellerFilter>) => ({
      filter: { ...NONE, ...filter },
      period: '30d' as const,
      list: { q: 'sho' },
    });
    const ask = (keys: readonly PermissionKey[], filter: Partial<MapSellerFilter>) =>
      setUp(keys).list.execute(admin, input(filter));
    /** How many sellers the list opens, by the filter behind a figure. */
    const count = async (
      filter: Partial<MapSellerFilter>,
      keys: readonly PermissionKey[] = ALL,
    ): Promise<number> => {
      const out = await ask(keys, filter);
      if (!out.ok) throw new Error(out.error.code);
      return limits.at(-1)!.sellerIds.length;
    };
    const DENIED = { ok: false, error: { code: 'access.denied' } };

    /** Sellers of every standing in every kind of place. */
    function addEverywhere() {
      const places = [...place.inArea, place.outside, place.otherRegion, place.poBox, 'ZZ19AA'];
      [...places, null].forEach((postcode, n) => {
        add(postcode, 1 + (n % 3), 100n);
        add(postcode, 1 + (n % 2));
        add(postcode, 1, 0n, 'waiting');
        add(postcode, 1, 50n, 'suspended');
      });
    }

    it('opens exactly as many sellers as each figure of the map says', async () => {
      addEverywhere();
      const { region, area } = place;
      for (const scope of [COUNTRY, { region, area: null }, { region, area }]) {
        const body = await view(ALL, scope);
        const { counts } = body.total;
        expect(counts.selling).toBeGreaterThan(0);
        expect(counts.notSelling).toBeGreaterThan(0);
        expect(await count({ ...scope, status: 'approved' })).toBe(counts.approved);
        expect(await count({ ...scope, status: 'selling' })).toBe(counts.selling);
        expect(await count({ ...scope, status: 'not-selling' })).toBe(counts.notSelling);
        expect(await count({ ...scope, status: 'waiting' })).toBe(counts.waiting);
        expect(await count({ ...scope, status: 'suspended' })).toBe(counts.suspended);
        expect(await count(scope)).toBe(counts.approved + counts.waiting + counts.suspended);
        expect(await count({ ...scope, selection: 'not-on-map' })).toBe(body.withoutCircle);
        for (const circle of body.postcodes ?? []) {
          expect(await count({ ...scope, postcode: circle.postcode, status: 'approved' })).toBe(
            circle.counts.approved,
          );
        }
      }
      const everyRegion = await view(ALL);
      for (const { code: name, counts } of everyRegion.rows) {
        expect(await count({ region: name, status: 'approved' })).toBe(counts.approved);
      }
      const areasOf = await view(ALL, { region });
      const outside = areasOf.rows.find(({ kind }) => kind === 'outside')!;
      expect(await count({ region, selection: 'outside-areas', status: 'approved' })).toBe(
        outside.counts.approved,
      );
    });

    it('opens exactly the sellers of each reason, in every scope', async () => {
      addEverywhere();
      addReasons();
      const { region, area } = place;
      for (const scope of [COUNTRY, { region, area: null }, { region, area }]) {
        const why = (await view(ALL, scope)).whyNotSelling!;
        const status = 'not-selling' as const;
        expect(why.noProduct).toBe(1);
        expect(await count({ ...scope, status, reason: 'no-product' })).toBe(why.noProduct);
        expect(await count({ ...scope, status, reason: 'no-order' })).toBe(why.noOrder);
        expect(await count({ ...scope, status, reason: 'paused' })).toBe(why.paused);
        expect(await count({ ...scope, status, reason: 'recent' })).toBe(why.recent);
      }
      const paused = { status: 'not-selling', reason: 'paused' } as const;
      expect(await count(paused, [...PAGE, ORDERS])).toBeGreaterThan(0);
      broken = new Set(['breaks']);
      expect(await ask(ALL, paused)).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    });

    it('passes the list on, and the postcode to audit', async () => {
      add(place.inArea[0], 2);
      const out = await ask(ALL, { postcode: place.inArea[0], status: 'approved' });
      expect(out).toEqual({ ok: true, value: { page: { total: 2 }, selling: null } });
      const file = await setUp(ALL).file.execute(admin, input({ postcode: place.inArea[0] }));
      expect(file).toEqual({ ok: true, value: { filename: 'sellers.csv' } });
      const limit = {
        sellerIds: sellers.map(({ sellerId }) => sellerId),
        postcode: place.inArea[0],
        list: { q: 'sho' },
      };
      expect(limits).toEqual([limit, limit]);
      // Who sells was not asked, so no order is read.
      expect(asked).toEqual(['sellers', 'sellers']);
      broken = new Set(['list']);
      expect(await ask(ALL, {})).toEqual({ ok: false, error: { code: 'search.too-broad' } });
    });

    it('needs the key of each filter, and refuses before any read', async () => {
      add(place.inArea[0], 1, 100n);
      const cases: [readonly PermissionKey[], Partial<MapSellerFilter>][] = [
        [ALL.filter((key) => key !== SELLERS), {}],
        [ALL.filter((key) => key !== ACCESS), {}],
        [ALL.filter((key) => key !== ORDERS), { status: 'selling' }],
        [ALL.filter((key) => key !== ORDERS), { status: 'not-selling' }],
        [ALL.filter((key) => key !== DETAILS), { postcode: place.inArea[0] }],
        [ALL.filter((key) => key !== PRODUCTS), { status: 'not-selling', reason: 'no-product' }],
        [ALL.filter((key) => key !== PRODUCTS), { status: 'not-selling', reason: 'no-order' }],
      ];
      for (const [keys, filter] of cases) {
        await expect(ask(keys, filter)).resolves.toEqual(DENIED);
        await expect(setUp(keys).file.execute(admin, input(filter))).resolves.toEqual(DENIED);
      }
      expect(asked).toEqual([]);
      expect(limits).toEqual([]);
      expect(await count({ status: 'approved', region: place.region }, PAGE)).toBe(1);
    });

    it('lists nobody as selling or not selling before the first order, and says so', async () => {
      add(place.inArea[0], 2);
      marketHasSold = false;
      for (const status of ['selling', 'not-selling'] as const) {
        expect(await ask(ALL, { status })).toEqual({
          ok: true,
          value: { page: { total: 0 }, selling: 'before-first-order' },
        });
      }
      expect(await count({ status: 'approved' })).toBe(2);
    });

    it('is unavailable, and never a guess, when the orders or the sellers cannot be read', async () => {
      add(place.inArea[0], 2, 100n);
      const down = { ok: false, error: { code: 'access.unavailable' } };
      broken = new Set(['orders']);
      expect(await ask(ALL, { status: 'not-selling' })).toEqual(down);
      expect(await count({ status: 'approved' })).toBe(2);
      broken = new Set(['sellers']);
      expect(await ask(ALL, {})).toEqual(down);
      broken = new Set();
      hang = true;
      expect(await ask(ALL, { status: 'selling' })).toEqual(down);
      expect(limits).toHaveLength(1);
    });

    it('offers the filters the viewer may use, in the words of the Market', async () => {
      const offered = async (keys: readonly PermissionKey[]) => {
        const out = await setUp(keys).filters.execute(admin, {});
        return out.ok ? out.value : out.error;
      };
      const every = await offered(ALL);
      expect(every).toMatchObject({
        regionLabel: expect.any(String) as string,
        postcodeLabel: expect.any(String) as string,
        statuses: ['selling', 'not-selling', 'approved', 'waiting', 'suspended'],
        reasons: ['no-product', 'no-order', 'paused', 'recent'],
        mapboxEnabled: expect.any(Boolean) as boolean,
        coverage: {
          unit: expect.stringMatching(/^(km|mi)$/) as string,
          near: expect.any(Number) as number,
          far: expect.any(Number) as number,
        },
      });
      expect((await offered(PAGE)) as object).toMatchObject({ councilLabel: null });
      expect((every as { regions: readonly object[] }).regions).toContainEqual({
        code: place.region,
        name: code === 'AU' ? 'Queensland' : 'Zed Alpha',
      });
      expect(await offered(PAGE)).toMatchObject({
        postcodeLabel: null,
        statuses: ['approved', 'waiting', 'suspended'],
        reasons: [],
      });
      expect(await offered([...PAGE, ORDERS])).toMatchObject({ reasons: ['paused', 'recent'] });
      expect(await offered([SELLERS])).toEqual({ code: 'access.denied' });
      expect(asked).toEqual([]);
      const none = setUp(ALL, { of: () => Promise.resolve(null) });
      const missing = { ok: false, error: { code: 'seller-map.not-available' } };
      expect(await none.filters.execute(admin, {})).toEqual(missing);
      expect(await none.list.execute(admin, input({}))).toEqual(missing);
      expect(await none.streetMap.execute(admin, {})).toEqual(missing);
    });

    it('gives the street map only with the keys of the page and the switch of the Market', async () => {
      const own = await new MarketSellerMapSource(markets, files, areas).of(admin.market);
      const withSwitch = (mapboxEnabled: boolean) => ({
        of: () => Promise.resolve({ ...own!, settings: { ...own!.settings, mapboxEnabled } }),
      });
      const ask = (keys: readonly PermissionKey[], on: boolean) =>
        setUp(keys, withSwitch(on)).streetMap.execute(admin, {});
      expect(await ask(PAGE, true)).toEqual({ ok: true, value: STREET_MAP });
      expect(await ask(PAGE, false)).toEqual({ ok: true, value: { state: 'off' } });
      expect(await ask([ACCESS], true)).toMatchObject({ error: { code: 'access.denied' } });
    });
  });

  describe('Coverage and the postcodes behind "Show all"', () => {
    const DENIED = { ok: false, error: { code: 'access.denied' } };
    const DOWN = { ok: false, error: { code: 'access.unavailable' } };
    const COVERAGE = [...PAGE, DETAILS, PRODUCTS] as const;
    const without = (key: PermissionKey) => ALL.filter((one) => one !== key);
    const scope = { region: place.region, area: place.area };
    const [near, other] = place.inArea;
    const cover = (keys: readonly PermissionKey[], at: object = scope) =>
      setUp(keys).coverage.execute(admin, { scope: { ...COUNTRY, ...at }, activityId: null });
    const coverage = async () => {
      const out = await cover(COVERAGE);
      if (!out.ok) throw new Error(out.error.code);
      return sellerMapCoverageBody(out.value);
    };
    const selection = (
      filter: Partial<MapPostcodeFilter> = {},
      over: Partial<MapPostcodeSelection> = {},
    ): MapPostcodeSelection => ({
      scope,
      period: '30d',
      filter: { view: 'all', activityId: null, band: null, council: null, q: null, ...filter },
      sort: 'postcode',
      direction: 'asc',
      ...over,
    });
    const list = (keys: readonly PermissionKey[], asks: MapPostcodeSelection, page = 1) =>
      setUp(keys).postcodes.execute(admin, {
        ...asks,
        query: {
          sort: asks.sort,
          direction: asks.direction,
          page,
          pageSize: 100,
          paging: 'pages',
        },
      });
    const listed = async (keys: readonly PermissionKey[], asks = selection()) => {
      const out = await list(keys, asks);
      if (!out.ok) throw new Error(out.error.code);
      return mapPostcodeListBody(out.value);
    };

    it('says how far every postcode of the area is, and the bands add up', async () => {
      add(near, 2);
      const { postcodes, bands, from, distances } = await coverage();
      expect(distances).toEqual(
        code === 'AU' ? { unit: 'km', near: 5, far: 10 } : { unit: 'mi', near: 3, far: 8 },
      );
      expect(bands.near + bands.between + bands.far).toBe(postcodes.length);
      const totals = await view(ALL, scope);
      expect(postcodes.length).toBe(totals.postcodesInScope);
      // What the Sales view colours is every postcode of the area too, and of no level above it.
      expect(totals.areaPostcodes).toEqual(postcodes.map(({ postcode }) => postcode));
      expect((await view(ALL, { region: scope.region, area: null })).areaPostcodes).toBeNull();
      expect((await view(PAGE, scope)).areaPostcodes).toBeNull();
      const at = (postcode: string) => postcodes.find((one) => one.postcode === postcode)!;
      expect(at(near)).toMatchObject({ distance: 0, band: 'near' });
      expect(at(other).distance).toBeCloseTo(code === 'AU' ? 13 : 68, -1);
      expect(at(other).band).toBe('far');
      expect(at(near).council).toBe(place.council.name);
      expect(from.map(({ postcode }) => postcode)).toEqual([near]);
      expect(JSON.stringify(postcodes)).not.toContain('Shop');
    });

    it('counts only approved sellers of the activity with an active product and a place', async () => {
      add(near, 1, 0n, 'waiting');
      add(near, 1, 0n, 'suspended');
      add(near, 1);
      offers.set(sellers.at(-1)!.sellerId, 0);
      add(near, 1);
      sellers.push({ ...sellers.pop()!, inActivity: false });
      add(null, 1);
      add(place.poBox, 1);
      const { postcodes, bands, from } = await coverage();
      expect(from).toEqual([]);
      expect(bands).toEqual({ near: 0, between: 0, far: postcodes.length });
      expect(new Set(postcodes.map(({ distance }) => distance))).toEqual(new Set([null]));
    });

    it('measures to a seller outside the area too, and names its postcode only when close', async () => {
      add(place.outside, 1);
      const { postcodes, from } = await coverage();
      expect(postcodes.every(({ distance }) => (distance ?? 0) > 0)).toBe(true);
      const reached = postcodes.some(({ band }) => band !== 'far');
      expect(from.map(({ postcode }) => postcode)).toEqual(reached ? [place.outside] : []);
    });

    it('is a view of one known area', async () => {
      const refused = (fault: string) => ({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'area', code: fault }] },
      });
      expect(await cover(COVERAGE, COUNTRY)).toEqual(refused('required'));
      expect(await cover(COVERAGE, { area: null })).toEqual(refused('required'));
      expect(await cover(COVERAGE, { ...scope, area: 'nowhere' })).toEqual(refused('unknown'));
      expect(await list(ALL, selection({}, { scope: COUNTRY }))).toEqual(refused('required'));
      expect(asked).toEqual([]);
    });

    it('needs every key, and asks nothing before', async () => {
      add(near, 1, 100n);
      for (const key of COVERAGE) {
        expect(await cover(without(key))).toEqual(DENIED);
        const file = { ...selection(), format: 'csv', postcodes: null } as const;
        expect(await setUp(without(key)).postcodeFile.execute(admin, file)).toEqual(DENIED);
      }
      for (const key of [SELLERS, ACCESS, DETAILS]) {
        expect(await list(without(key), selection())).toEqual(DENIED);
      }
      for (const asks of [
        selection({ view: 'far' }),
        selection({ band: 'near' }),
        selection({ activityId: id(0xac) }),
        selection({}, { sort: 'distance' }),
      ]) {
        expect(await list(without(PRODUCTS), asks)).toEqual(DENIED);
      }
      for (const asks of [selection({ view: 'sales' }), selection({}, { sort: 'gmv' })]) {
        expect(await list(without(MONEY), asks)).toEqual(DENIED);
      }
      expect(asked).toEqual([]);
    });

    it('is never a guess when the sellers or their products cannot be read', async () => {
      add(near, 1);
      for (const part of ['sellers', 'offers']) {
        broken = new Set([part]);
        expect(await cover(COVERAGE)).toEqual(DOWN);
        expect(await list(ALL, selection())).toEqual(DOWN);
      }
      broken = new Set(['sales']);
      expect(await list(ALL, selection({ view: 'sales' }))).toEqual(DOWN);
      const body = await listed(ALL);
      expect(body.money).toEqual({ status: 'error', currency: null });
      expect(body.items.every(({ gmvWithTax }) => gmvWithTax === null)).toBe(true);
    });

    it('lists every postcode with its distance and sales, each column by its key', async () => {
      add(near, 2, 700n);
      add(other, 1);
      add(other, 1, 50n, 'suspended');
      const body = await listed(ALL);
      expect(body.total).toBe((await view(ALL, scope)).postcodesInScope);
      const at = (rows: typeof body, postcode: string) =>
        rows.items.concat().find((one) => one.postcode === postcode);
      const first = await listed(ALL, selection({ q: near }));
      expect(first.items).toEqual([
        {
          postcode: near,
          council: place.council.name,
          distance: 0,
          band: 'near',
          selling: 2,
          gmvWithTax: { amountMinor: '1400', currency: CURRENCIES[code] },
        },
      ]);
      expect(body.areaName).toBe('The area');
      // By name, and only those that hold a postcode of the area.
      expect(body.councils).toContainEqual(place.council);
      const names = body.councils.map(({ name }) => name);
      expect(names).toEqual([...names].sort());
      if (code === 'ZZ') expect(names).toEqual(['East Zed', 'West Zed']);
      else expect(names).not.toContain('Gold Coast City');
      // Sales of a seller suspended later stay in the sum, as on the Sales page.
      const sold = await listed(
        ALL,
        selection({ view: 'sales' }, { sort: 'gmv', direction: 'desc' }),
      );
      expect(sold.items.map((one) => [one.postcode, one.gmvWithTax!.amountMinor])).toEqual([
        [near, '1400'],
        [other, '50'],
      ]);
      const bare = await listed([...PAGE, DETAILS], selection({ q: near }));
      expect(at(bare, near)).toMatchObject({
        distance: null,
        band: null,
        selling: null,
        gmvWithTax: null,
      });
      expect(bare.money).toBeNull();
    });

    it('never lets the sales follow the business activity', async () => {
      add(near, 1, 700n);
      sellers = sellers.map((seller) => ({ ...seller, inActivity: false }));
      const body = await listed(ALL, selection({ activityId: id(0xac), q: near }));
      expect(body.items[0]).toMatchObject({
        distance: null,
        band: 'far',
        selling: 1,
        gmvWithTax: { amountMinor: '700' },
      });
    });

    it('filters, sorts and pages without losing a row', async () => {
      add(near, 1);
      const far = await listed(
        ALL,
        selection({ view: 'far' }, { sort: 'distance', direction: 'desc' }),
      );
      const { bands } = await coverage();
      expect(far.total).toBe(bands.far);
      const distances = far.items.map(({ distance }) => distance!);
      expect(distances).toEqual([...distances].sort((a, b) => b - a));
      expect((await listed(ALL, selection({ band: 'near' }))).total).toBe(bands.near);
      expect((await listed(ALL, selection({ view: 'far', band: 'near' }))).total).toBe(0);
      const inCouncil = await listed(ALL, selection({ council: place.council.code }));
      expect(inCouncil.items.map(({ postcode }) => postcode)).toContain(near);
      expect(new Set(inCouncil.items.map(({ council }) => council))).toEqual(
        new Set([place.council.name]),
      );
      expect(inCouncil.total).toBeLessThan((await listed(ALL)).total!);
      const seen: string[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const out = await list(ALL, selection({}, { sort: 'council' }), page);
        if (out.ok) seen.push(...out.value.page.items.map(({ postcode }) => postcode));
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).toHaveLength((await listed(ALL)).total!);
    });

    it('writes the postcode, the council and the distance, and nothing else, to the file', async () => {
      add(near, 2, 700n);
      const file = async (postcodes: readonly string[] | null) => {
        const out = await setUp(ALL).postcodeFile.execute(admin, {
          ...selection({ view: 'all' }, { sort: 'gmv', direction: 'desc' }),
          format: 'csv',
          postcodes,
        });
        if (!out.ok) throw new Error(out.error.code);
        expect(out.value.filename).toBe('postcode-coverage-2026-12-20.csv');
        let text = '';
        for await (const chunk of out.value.chunks) text += String(chunk);
        return text.replace('\uFEFF', '').trim().split('\r\n');
      };
      const [header, ...rows] = await file(null);
      expect(header).toBe(
        code === 'AU'
          ? 'Postcode,Council area,Distance to the nearest seller (km)'
          : 'ZIP code,District,Distance to the nearest seller (mi)',
      );
      expect(rows).toHaveLength((await listed(ALL)).total!);
      // Not in the order of the sales, which would tell their ranking.
      const written = rows.map((row) => row.split(',')[0]!);
      expect(written).toEqual([...written].sort());
      expect(await file([near])).toEqual([header, `${near},${place.council.name},0`]);
    });
  });
});
