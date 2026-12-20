import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { ServiceAreaStore } from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { addressToJson, parseAddress } from '../../domain/address';
import type { Sealed } from '../../domain/sealed';
import { MarketConfigSellerFormats } from '../../infrastructure/market-config-seller-formats';
import type {
  SellerAreaStamp,
  SellerAreaStamps,
  UnfilledPostcode,
} from '../ports/seller-area-stamps';
import type { SellerFileCipher } from '../ports/seller-file-cipher';
import type { ServiceAreas } from '../ports/seller-market-formats';
import { FILL_PAGE_SIZE, FillOperatingPostcodes } from './fill-operating-postcodes.use-case';

// The fill of the clear operating postcode (ADR-0060 decision 7, phase 4) in memory, on both
// Market fixtures. The column, its CHECK and the adapter are covered by
// test/db/seller-area-stamps.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const formats = new MarketConfigSellerFormats(markets);

/** Per Market: an address in the area "inside", and the postcode of one in no area. */
const FIXTURES = {
  AU: {
    address: { line1: '1 George St', suburb: 'Brisbane', state: 'QLD', postcode: '4000' },
    postcodeField: 'postcode',
    outside: '4999',
  },
  ZZ: {
    address: { street: '1 Main', district: 'Central', prefecture: 'ZB', postalCode: '1000001' },
    postcodeField: 'postalCode',
    outside: '1999999',
  },
} as const;

interface MemoryFile {
  address: Sealed<'address'> | null;
  operatingPostcode: string | null;
  serviceAreaCode: string | null;
}

class MemoryStamps implements SellerAreaStamps {
  readonly files = new Map<string, MemoryFile>();
  /** Runs once before the first write: a save that lands between the read and the write. */
  beforeFill: (() => void) | null = null;

  unfilled(
    _market: MarketContext,
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly UnfilledPostcode[]> {
    const rows = [...this.files.entries()]
      .filter(([, file]) => file.address !== null && file.operatingPostcode === null)
      .filter(([id]) => after === null || id > after)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, limit)
      .map(([id, file]) => ({ sellerId: id as Id<'Seller'>, address: file.address! }));
    return Promise.resolve(rows);
  }

  stampsOf(): Promise<readonly SellerAreaStamp[]> {
    return Promise.reject(new Error('the fill never lists stamps'));
  }

  restamp(): Promise<number> {
    return Promise.reject(new Error('the fill never moves sellers'));
  }

  fill(
    _market: MarketContext,
    sellerId: Id<'Seller'>,
    write: {
      address: Sealed<'address'>;
      operatingPostcode: string;
      serviceAreaCode: string | null;
    },
  ): Promise<{ written: boolean; codeBefore: string | null }> {
    const hook = this.beforeFill;
    this.beforeFill = null;
    hook?.();
    const file = this.files.get(sellerId);
    if (file === undefined || file.address !== write.address || file.operatingPostcode !== null) {
      return Promise.resolve({ written: false, codeBefore: null });
    }
    const codeBefore = file.serviceAreaCode;
    file.operatingPostcode = write.operatingPostcode;
    file.serviceAreaCode = write.serviceAreaCode;
    return Promise.resolve({ written: true, codeBefore });
  }
}

function setUp(code: (typeof TEST_MARKET_IDS)[number]) {
  const market = testMarketContext(code, 'default');
  const fixture = FIXTURES[code as keyof typeof FIXTURES];
  const format = formats.formatOf(market)!;
  const stamps = new MemoryStamps();
  const locks: string[] = [];
  const units: string[] = [];
  const destroyed = new Set<string>();
  let areaCount = 1;
  const sealedOf = (postcode: string) => {
    const parsed = parseAddress(
      { ...fixture.address, [fixture.postcodeField]: postcode },
      format,
      'address',
    );
    if (!parsed.ok) throw new Error('fixture address');
    return `v1.${Buffer.from(addressToJson(parsed.value)).toString('base64url')}` as Sealed<'address'>;
  };
  const cipher: SellerFileCipher = {
    seal: () => Promise.reject(new Error('the fill never seals')),
    open: (_m, sellerId, _field, sealed) => {
      if (destroyed.has(sellerId)) return Promise.resolve(err({ code: 'subject-key.destroyed' }));
      if (sealed === 'v1.garbage') return Promise.reject(new Error('integrity check failed'));
      return Promise.resolve(
        ok(Buffer.from(sealed.slice('v1.'.length), 'base64url').toString('utf8')),
      );
    },
  };
  const inside = fixture.address[fixture.postcodeField as keyof typeof fixture.address];
  const areas: ServiceAreas = {
    areaFor: (_m, postcode) =>
      Promise.resolve(
        postcode === inside ? { code: 'inside', sellerOnboardingEnabled: true } : null,
      ),
    lookup: () => Promise.reject(new Error('not used')),
  };
  const unitOfWork: UnitOfWork = {
    run: (_m, work, options) => {
      units.push(options?.readOnly === true ? 'read' : 'write');
      return work();
    },
    runOnce: noRunOnce,
  };
  const store = {
    countAreas: () => Promise.resolve(areaCount),
  } as unknown as ServiceAreaStore;
  const authorisation: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const fill = new FillOperatingPostcodes(createUseCaseGate(markets, authorisation), {
    unitOfWork,
    areaStamps: stamps,
    cipher,
    addressFormats: formats,
    areas,
    serviceAreaLock: {
      lock: (_m, mode) => {
        locks.push(mode);
        return Promise.resolve();
      },
    },
    serviceAreaStore: store,
  });
  return {
    market,
    fixture,
    inside,
    stamps,
    locks,
    units,
    destroyed,
    sealedOf,
    fill,
    noAreas: () => {
      areaCount = 0;
    },
    system: testCallContext(market, 'system'),
  };
}

describe.each(TEST_MARKET_IDS)('sellers.fill-operating-postcodes in market %s', (code) => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it('stores the postcode and the area it falls in, under the shared lock, correcting a stale code', async () => {
    const t = setUp(code as keyof typeof FIXTURES);
    t.stamps.files.set('s1', {
      address: t.sealedOf(t.inside),
      operatingPostcode: null,
      serviceAreaCode: 'inside',
    });
    t.stamps.files.set('s2', {
      address: t.sealedOf(t.fixture.outside),
      operatingPostcode: null,
      serviceAreaCode: 'inside',
    });
    t.stamps.files.set('s3', { address: null, operatingPostcode: null, serviceAreaCode: null });
    t.stamps.files.set('s4', {
      address: t.sealedOf(t.inside),
      operatingPostcode: t.inside,
      serviceAreaCode: 'inside',
    });

    const done = await t.fill.execute(t.system, {});

    expect(done).toEqual({ ok: true, value: { filled: 2, moved: 1, unreadable: 0 } });
    expect(t.stamps.files.get('s1')).toMatchObject({
      operatingPostcode: t.inside,
      serviceAreaCode: 'inside',
    });
    expect(t.stamps.files.get('s2')).toMatchObject({
      operatingPostcode: t.fixture.outside,
      serviceAreaCode: null,
    });
    expect(t.stamps.files.get('s3')).toMatchObject({ operatingPostcode: null });
    expect(t.units).toEqual(['read', 'write']);
    expect(t.locks).toEqual(['shared']);
  });

  it('leaves a file whose address cannot be read with its code, and goes on with the rest', async () => {
    const t = setUp(code as keyof typeof FIXTURES);
    t.stamps.files.set('s1', {
      address: t.sealedOf(t.inside),
      operatingPostcode: null,
      serviceAreaCode: 'kept',
    });
    t.stamps.files.set('s2', {
      address: 'v1.garbage' as Sealed<'address'>,
      operatingPostcode: null,
      serviceAreaCode: 'kept',
    });
    t.stamps.files.set('s3', {
      address: t.sealedOf(t.inside),
      operatingPostcode: null,
      serviceAreaCode: null,
    });
    t.destroyed.add('s1');

    const done = await t.fill.execute(t.system, {});

    expect(done).toEqual({ ok: true, value: { filled: 1, moved: 1, unreadable: 2 } });
    expect(t.stamps.files.get('s1')).toEqual({
      address: t.sealedOf(t.inside),
      operatingPostcode: null,
      serviceAreaCode: 'kept',
    });
    expect(t.stamps.files.get('s2')?.serviceAreaCode).toBe('kept');
    expect(t.stamps.files.get('s3')?.serviceAreaCode).toBe('inside');
  });

  it('never overwrites an address the seller saved between the read and the write', async () => {
    const t = setUp(code as keyof typeof FIXTURES);
    t.stamps.files.set('s1', {
      address: t.sealedOf(t.inside),
      operatingPostcode: null,
      serviceAreaCode: 'inside',
    });
    t.stamps.beforeFill = () => {
      t.stamps.files.set('s1', {
        address: t.sealedOf(t.fixture.outside),
        operatingPostcode: t.fixture.outside,
        serviceAreaCode: null,
      });
    };

    const done = await t.fill.execute(t.system, {});

    expect(done).toEqual({ ok: true, value: { filled: 0, moved: 0, unreadable: 0 } });
    expect(t.stamps.files.get('s1')).toMatchObject({
      operatingPostcode: t.fixture.outside,
      serviceAreaCode: null,
    });
  });

  it('writes nothing while the Market has no area yet (the seed comes first)', async () => {
    const t = setUp(code as keyof typeof FIXTURES);
    t.noAreas();
    t.stamps.files.set('s1', {
      address: t.sealedOf(t.fixture.outside),
      operatingPostcode: null,
      serviceAreaCode: 'inside',
    });

    const done = await t.fill.execute(t.system, {});

    expect(done).toEqual({ ok: true, value: { filled: 0, moved: 0, unreadable: 0 } });
    expect(t.stamps.files.get('s1')).toMatchObject({
      operatingPostcode: null,
      serviceAreaCode: 'inside',
    });
  });

  it('walks every page in seller id order', async () => {
    const t = setUp(code as keyof typeof FIXTURES);
    for (let i = 0; i < FILL_PAGE_SIZE + 5; i += 1) {
      const id = `s${String(i).padStart(4, '0')}`;
      t.stamps.files.set(id, {
        address: t.sealedOf(t.inside),
        operatingPostcode: null,
        serviceAreaCode: null,
      });
    }

    const done = await t.fill.execute(t.system, {});

    expect(done).toEqual({
      ok: true,
      value: { filled: FILL_PAGE_SIZE + 5, moved: FILL_PAGE_SIZE + 5, unreadable: 0 },
    });
    expect(t.units).toEqual(['read', 'write', 'read', 'write']);
  });

  it('refuses any actor but the system', async () => {
    const t = setUp(code as keyof typeof FIXTURES);
    const ids = new SequenceIdGenerator(
      new FixedClock(Temporal.Instant.from('2026-12-20T03:00:00Z')),
    );
    const admin = testCallContext(
      t.market,
      testAuthenticatedActor(t.market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    const done = await t.fill.execute(admin, {});
    expect(done.ok).toBe(false);
    expect(t.units).toEqual([]);
  });
});
