import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { inMemoryStoreHours } from '../../../../../test/support/store-hours-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { MAX_BULK_SELLER_IDS } from '../../contracts/sellers.facade';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { MarketHours } from '../ports/market-hours';
import { NO_STORE_HOURS, type StoredStoreHours } from '../ports/store-hours.repository';
import { StoreBreaks } from './store-breaks.use-case';

// `storeBreaksOf` (seller map PR 3) on both Market fixtures, in memory. PostgreSQL is in
// test/db/seller-store-hours.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const EVERY_EVENING = [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
  startDay,
  startMinute: 1080,
  lengthMinutes: 480,
}));

describe.each(TEST_MARKET_IDS)('StoreBreaks in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const zone = markets.get(market.marketId).timezone;
  // One hour past midnight in the store's zone: an evening that ends at 02:00 still runs.
  const now = Temporal.PlainDateTime.from('2027-01-05T01:00').toZonedDateTime(zone).toInstant();
  const today = Temporal.PlainDate.from('2027-01-05');
  const clock = new FixedClock(now);
  const ids = new SequenceIdGenerator(clock);
  let zones: Map<string, string>;
  let rows: Map<string, StoredStoreHours>;
  let marketHours: MarketHours | null;
  let broken: boolean;
  let damaged: Set<string>;
  let zoneReads: number[];
  let hoursReads: number[];

  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  const useCase = (authorisation = admitAll) => {
    const storeHours = inMemoryStoreHours(
      () => rows,
      () => broken,
      () => [],
      damaged,
    );
    return new StoreBreaks(createUseCaseGate(markets, authorisation), {
      unitOfWork: { run: (_market, work) => work(), runOnce: () => Promise.reject(new Error()) },
      storeHours: {
        ...storeHours,
        findMany: (target, asked, from) => {
          hoursReads.push(asked.length);
          return storeHours.findMany(target, asked, from);
        },
      },
      marketHours: { read: () => Promise.resolve(marketHours) },
      revisions: {
        approvedZones: (_market: unknown, asked: readonly Id<'Seller'>[]) => {
          zoneReads.push(asked.length);
          return Promise.resolve(
            new Map(
              asked.flatMap((id) =>
                zones.has(id) ? [[id, { operatingTimezone: zones.get(id)! }] as const] : [],
              ),
            ),
          );
        },
      } as unknown as BusinessFileRevisionRepository,
      clock,
    });
  };
  const seller = (stored: Partial<StoredStoreHours> = {}, inZone = zone): Id<'Seller'> => {
    const id = ids.next<'Seller'>();
    zones.set(id, inZone);
    rows.set(id, { ...NO_STORE_HOURS, ...stored });
    return id;
  };
  const paused = (startsAt: Temporal.Instant, until: Temporal.Instant) => ({
    shortStatus: {
      id: ids.next<'StoreStatusPeriod'>(),
      kind: 'paused' as const,
      startsAt,
      until,
      reason: 'other' as const,
    },
  });
  const closed = (first: number, last: number) => ({
    closedDays: {
      id: ids.next<'StoreStatusPeriod'>(),
      firstDate: today.add({ days: first }),
      lastDate: today.add({ days: last }),
      startsAt: null,
      message: 'Family matter',
    },
  });
  const [before, after] = [now.subtract({ hours: 2 }), now.add({ hours: 2 })];

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    zones = new Map();
    rows = new Map();
    marketHours = { enabled: true, week: EVERY_EVENING, acceptanceMinutes: 480 };
    broken = false;
    damaged = new Set();
    zoneReads = [];
    hoursReads = [];
  });
  afterEach(() => jest.restoreAllMocks());

  it('gives every id its own answer, without the reason or the message of the store', async () => {
    const onPause = seller(paused(before, after));
    const passed = seller(paused(before, now));
    const planned = seller(closed(1, 3));
    const away = seller({ ...closed(-1, 2), week: [] });
    const plain = seller();
    const unapproved = ids.next<'Seller'>();
    rows.set(unapproved, { ...NO_STORE_HOURS, ...paused(before, after), ...closed(-1, 2) });
    const badZone = seller(closed(-1, 2), 'Mars/Olympus');
    const torn = seller(closed(-1, 2));
    damaged.add(torn);

    const answer = await useCase().execute(admin(), {
      sellerIds: [onPause, passed, planned, away, plain, unapproved, badZone, torn, onPause],
    });

    const midnight = today.add({ days: 3 }).toZonedDateTime(zone).toInstant();
    expect(answer).toEqual(
      ok(
        new Map<string, unknown>([
          [onPause, { kind: 'break', break: { kind: 'paused', until: after }, zone }],
          [passed, { kind: 'none' }],
          [planned, { kind: 'none' }],
          [
            away,
            {
              kind: 'break',
              break: { kind: 'closed', lastDate: today.add({ days: 2 }), until: midnight },
              zone,
            },
          ],
          [plain, { kind: 'none' }],
          [unapproved, { kind: 'no-approved-seller' }],
          [badZone, { kind: 'unreadable' }],
          [torn, { kind: 'unreadable' }],
        ]),
      ),
    );
  });

  it("lets the evening before a planned closing run to its end, on the store's own or the Market's week", async () => {
    const own = seller({ ...closed(0, 2), week: EVERY_EVENING });
    const follows = seller(closed(0, 2));
    const dayTime = seller({
      ...closed(0, 2),
      week: [{ startDay: 1, startMinute: 540, lengthMinutes: 60 }],
    });
    const answer = await useCase().execute(admin(), { sellerIds: [own, follows, dayTime] });
    expect(answer.ok && [...answer.value.values()].map(({ kind }) => kind)).toEqual([
      'none',
      'none',
      'break',
    ]);
  });

  it("knows no break while the Market's switch is off", async () => {
    marketHours = { ...marketHours!, enabled: false };
    const [onPause, unapproved] = [seller(paused(before, after)), ids.next<'Seller'>()];
    expect(await useCase().execute(admin(), { sellerIds: [onPause, unapproved] })).toEqual(
      ok(
        new Map([
          [onPause, { kind: 'none' }],
          [unapproved, { kind: 'no-approved-seller' }],
        ] as const),
      ),
    );
  });

  it('reads 100 sellers at a time, and hours only while an evening before may run', async () => {
    const madeToday = {
      closedDays: { ...closed(0, 2).closedDays, startsAt: now.subtract({ minutes: 30 }) },
    };
    const others = [closed(-200, -190), closed(-5, 5), closed(20, 30), madeToday];
    const many = Array.from({ length: 230 }, (_, i) =>
      seller(i === 150 ? closed(-1, 2) : (others[i] ?? {})),
    );
    const answer = await useCase().execute(admin(), { sellerIds: many });
    expect(answer.ok && [...answer.value.keys()]).toEqual(many);
    expect(zoneReads).toEqual([100, 100, 30]);
    expect(hoursReads).toEqual([1]);
    expect(answer.ok && many.slice(0, 5).map((id) => answer.value.get(id)?.kind)).toEqual([
      'none',
      'break',
      'none',
      'break',
      'none',
    ]);
  });

  it('refuses a caller without sellers.seller.view, too many ids and a malformed one', async () => {
    const denied = useCase({
      check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
    });
    const id = seller();
    expect(await denied.execute(admin(), { sellerIds: [id] })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    const refused = (issue: string) => ({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'sellerIds', code: issue }] },
    });
    const tooMany = Array.from({ length: MAX_BULK_SELLER_IDS + 1 }, () => id);
    expect(await useCase().execute(admin(), { sellerIds: tooMany })).toEqual(refused('length'));
    expect(await useCase().execute(admin(), { sellerIds: ['nope'] })).toEqual(refused('format'));
    expect(zoneReads).toEqual([]);
    expect(await useCase().execute(admin(), { sellerIds: [] })).toEqual(ok(new Map()));
  });

  it('is unavailable as a whole when the Market or a read fails', async () => {
    const id = seller();
    const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };
    broken = true;
    expect(await useCase().execute(admin(), { sellerIds: [id] })).toEqual(unavailable);
    broken = false;
    marketHours = null;
    expect(await useCase().execute(admin(), { sellerIds: [id] })).toEqual(unavailable);
  });
});
