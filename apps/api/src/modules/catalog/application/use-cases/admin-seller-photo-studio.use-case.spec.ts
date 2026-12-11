import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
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
import type { MarketDayCalendar } from '../ports/description-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  DEFAULT_STUDIO_SETTINGS,
  type PhotoStudioRepository,
} from '../ports/photo-studio.repository';
import type {
  SellerPhotoStudioCounts,
  SellerPhotoStudioReader,
} from '../ports/seller-photo-studio.reader';
import { AdminSellerPhotoStudioRead } from './admin-seller-photo-studio.use-case';

// One seller's photo studio numbers (photo studio 3i) in memory, on both Market fixtures. The counts
// SQL is test/db/catalog-photo-studio.db-spec.ts.

const NOW = Temporal.Instant.from('2026-12-20T03:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const COUNTS: SellerPhotoStudioCounts = {
  photos: 12,
  original: 2,
  originalForced: 1,
  studio: 6,
  processing: 1,
  failed: 1,
  waiting: 2,
};

function setUp(settings: { enabled: boolean; cutoutMode: 'off' | 'local-cpu' } | null) {
  const clock = new FixedClock(NOW);
  const ids = new SequenceIdGenerator(clock);
  const asked: { sellerId: string; month: string }[] = [];
  const studio = {
    currentSettings: () =>
      Promise.resolve(settings === null ? null : { ...DEFAULT_STUDIO_SETTINGS, ...settings }),
    sellerCutoutsInMonth: (_m: unknown, sellerId: string, month: Temporal.PlainDate) => {
      asked.push({ sellerId, month: month.toString() });
      return Promise.resolve(7);
    },
  } as unknown as PhotoStudioRepository;
  const counts: SellerPhotoStudioReader = { counts: () => Promise.resolve(COUNTS) };
  const authorisation: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const unitOfWork: UnitOfWork = {
    run: ((_market: unknown, work: () => Promise<unknown>) => work()) as UnitOfWork['run'],
    runOnce: noRunOnce,
  };
  const read = new AdminSellerPhotoStudioRead(createUseCaseGate(markets, authorisation), {
    unitOfWork,
    photoStudio: studio,
    sellerPhotoStudio: counts,
    calendar: { dayOf: () => '2026-12-20' } as unknown as MarketDayCalendar,
    clock,
  });
  return { ids, read, asked };
}

const contextOf = (
  ids: SequenceIdGenerator,
  code: string,
  population: 'admin' | 'seller',
): CallContext => {
  const market = testMarketContext(code, 'default');
  return testCallContext(
    market,
    testAuthenticatedActor(market, {
      population,
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: population === 'seller' ? ids.next<'Seller'>() : null,
    }),
  );
};

describe.each(TEST_MARKET_IDS)('admin seller photo studio (photo studio 3i) in %s', (code) => {
  it('answers the switches, this month’s count, the reset day and the photo counts', async () => {
    const t = setUp({ enabled: true, cutoutMode: 'local-cpu' });
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.read.execute(contextOf(t.ids, code, 'admin'), { sellerId });
    expect(result).toEqual(
      ok({
        studioEnabled: true,
        cutoutAvailable: true,
        used: 7,
        resetsOn: '2027-01-01',
        photos: COUNTS,
      }),
    );
    expect(t.asked).toEqual([{ sellerId, month: '2026-12-01' }]);
  });

  it('studio on with the cutout off: no cutout available', async () => {
    const t = setUp({ enabled: true, cutoutMode: 'off' });
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.read.execute(contextOf(t.ids, code, 'admin'), { sellerId });
    expect(result.ok && [result.value.studioEnabled, result.value.cutoutAvailable]).toEqual([
      true,
      false,
    ]);
  });

  it('no settings ever saved: both switches off', async () => {
    const t = setUp(null);
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.read.execute(contextOf(t.ids, code, 'admin'), { sellerId });
    expect(result.ok && [result.value.studioEnabled, result.value.cutoutAvailable]).toEqual([
      false,
      false,
    ]);
  });

  it('refuses a seller or customer caller (admin population only)', async () => {
    const t = setUp({ enabled: true, cutoutMode: 'off' });
    const sellerId = t.ids.next<'Seller'>();
    expect(await t.read.execute(contextOf(t.ids, code, 'seller'), { sellerId })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });

  it('refuses a seller id that is not an id', async () => {
    const t = setUp({ enabled: true, cutoutMode: 'off' });
    const result = await t.read.execute(contextOf(t.ids, code, 'admin'), { sellerId: 'x' });
    expect(result).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] },
    });
  });
});
