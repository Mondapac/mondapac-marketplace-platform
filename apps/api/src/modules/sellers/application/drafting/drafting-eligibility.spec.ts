import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  changeTrailOf,
  FakeChangeActors,
  InMemoryAuditTrail,
} from '../../../../../test/support/change-trail-fakes';
import { FakeDrafting } from '../../../../../test/support/drafting-fakes';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { InMemoryCounters } from '../../../../../test/support/sellers-submit-fakes';
import {
  configStoreHoursLimits,
  inMemoryStoreHours,
} from '../../../../../test/support/store-hours-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { weekOfBusinessHours } from '../../domain/store-schedule';
import { HmacRateCounterKeys } from '../../infrastructure/hmac-rate-counter-keys';
import { MarketConfigStoreProfileLocales } from '../../infrastructure/market-config-store-profile-locales';
import { SharpStoreImageProcessor } from '../../infrastructure/sharp-store-image-processor';
import type { StoredStoreHours } from '../ports/store-hours.repository';
import {
  FakeClaimCheck,
  FakeContentSealer,
  InMemoryStoreContent,
  InMemoryStoreImages,
  MapObjectStore,
} from '../testing/in-memory-store-profile';
import { InMemoryStoreProfiles } from '../testing/in-memory-store-profiles';
import { DraftingEligibilityOwn } from '../use-cases/drafting-eligibility.use-case';
import { StoreHoursRead } from '../use-cases/store-hours-read.use-case';
import { StoreHoursSave } from '../use-cases/store-hours-save.use-case';
import { StoreImageReadOwn } from '../use-cases/store-image-read-own.use-case';
import { StoreImageSave } from '../use-cases/store-image-save.use-case';
import { StoreProfileRead } from '../use-cases/store-profile-read.use-case';
import { StoreProfileSave } from '../use-cases/store-profile-save.use-case';
import { StoreSchedules } from '../use-cases/store-schedules.use-case';

// Drafting before approval (ADR-0071 decision 2) in memory, in both Market fixtures: the contract's
// answers, and sellers' use cases of the second checked-in list in each state of the seller. HTTP and
// PostgreSQL, with the real gate, are in test/db/sellers-store-profile-http.db-spec.ts.

const DRAFTING_USE_CASES = JSON.parse(
  readFileSync(
    path.resolve(__dirname, '../../../../../test/contracts/drafting-use-cases.json'),
    'utf8',
  ),
) as { readonly asksTheContract: readonly string[] };
/** This module's own; another module runs its use cases of the list in its own spec. */
const SELLERS_USE_CASES = DRAFTING_USE_CASES.asksTheContract.filter((name) =>
  name.startsWith('sellers.'),
);
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const WEEK = weekOfBusinessHours({ days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' })!;
const notApproved = (state: 'pending' | 'rejected') => ({
  ok: false,
  error: { code: 'access.seller-not-approved', details: { state } },
});
const denied = { ok: false, error: { code: 'access.denied' } };
const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };

let logo: string;
let banner: string;
const picture = async (width: number, height: number) =>
  (
    await sharp({ create: { width, height, channels: 3, background: '#1a7a5a' } })
      .png()
      .toBuffer()
  ).toString('base64');

beforeAll(async () => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
  logo = await picture(200, 200);
  banner = await picture(1200, 300);
});
afterAll(() => jest.restoreAllMocks());

describe.each(TEST_MARKETS)('drafting before approval in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const zone = markets.get(market.marketId).timezone;
  // A zone that is no fixture's own, so a test sees which zone was taken.
  const SUBMITTED_ZONE = 'Pacific/Auckland';
  let drafting: FakeDrafting;
  let hours: Map<string, StoredStoreHours>;
  let profiles: InMemoryStoreProfiles;
  let content: InMemoryStoreContent;
  let audit: InMemoryAuditTrail;
  let counters: InMemoryCounters;
  let me: Id<'Seller'>;
  let mine: CallContext;
  let runners: Record<string, () => Promise<Result<unknown, unknown>>>;
  let saveHours: StoreHoursSave;
  let saveProfile: StoreProfileSave;
  let saveImage: StoreImageSave;
  let schedules: StoreSchedules;

  /** A seller that waits: its application was sent and nothing is approved. */
  const waiting = (status: 'pending' | 'withdrawn' | 'rejected' = 'pending') => {
    drafting.access = 'pending';
    drafting.approvedZone = null;
    drafting.latest = { kind: 'onboarding', status, operatingTimezone: SUBMITTED_ZONE };
    profiles.put(market, me, { approved: false });
  };

  beforeEach(() => {
    const clock = new FixedClock(Temporal.Instant.from('2027-01-05T02:00:00Z'));
    const ids = new SequenceIdGenerator(clock);
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const unitOfWork: UnitOfWork = { run: (_market, work) => work(), runOnce: noRunOnce };
    drafting = new FakeDrafting();
    drafting.approvedZone = zone;
    hours = new Map();
    profiles = new InMemoryStoreProfiles();
    content = new InMemoryStoreContent();
    audit = new InMemoryAuditTrail(clock);
    counters = new InMemoryCounters();
    me = ids.next<'Seller'>();
    profiles.put(market, me, { approved: true });
    content.addProfile(market, me);
    mine = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: me,
      }),
    );
    const storeImages = new InMemoryStoreImages();
    const objectStore = new MapObjectStore();
    const contentSealer = new FakeContentSealer();
    const localesPolicy = new MarketConfigStoreProfileLocales(markets);
    const deps = {
      ...drafting.ports,
      unitOfWork,
      storeHours: inMemoryStoreHours(() => hours),
      storeHoursLimits: configStoreHoursLimits(markets),
      marketHours: {
        read: () => Promise.resolve({ enabled: true, week: WEEK, acceptanceMinutes: 480 }),
      },
      storeProfiles: profiles,
      storeContent: content,
      storeImages,
      contentSealer,
      localesPolicy,
      trail: changeTrailOf(unitOfWork, audit, new FakeChangeActors()),
      audit,
      outbox: { append: () => Promise.resolve() },
      counters,
      counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
      claimCheck: new FakeClaimCheck(),
      contentFilter: new ContentFilter(markets),
      imageProcessor: new SharpStoreImageProcessor(),
      objectStore,
      ids,
      clock,
    };
    const { defaultLocale } = localesPolicy.locales(market);
    const readProfile = new StoreProfileRead(gate, deps);
    const readHours = new StoreHoursRead(gate, deps);
    const readImage = new StoreImageReadOwn(gate, deps);
    const eligibility = new DraftingEligibilityOwn(gate, deps);
    saveHours = new StoreHoursSave(gate, deps);
    saveProfile = new StoreProfileSave(gate, deps);
    saveImage = new StoreImageSave(gate, deps);
    schedules = new StoreSchedules(gate, deps);
    runners = {
      'sellers.drafting-eligibility': () => eligibility.execute(mine, {}),
      'sellers.store-hours-read': () => readHours.execute(mine, {}),
      'sellers.store-hours-save': () =>
        saveHours.execute(mine, { expectedVersion: 0, week: WEEK, specialDays: [] }),
      'sellers.store-image-save': () => saveImage.execute(mine, { kind: 'logo', data: logo }),
      'sellers.store-image-read-own': () => {
        const [current] = storeImages.current.values();
        return readImage.execute(mine, { imageId: current?.id ?? ids.next(), size: 'small' });
      },
      'sellers.store-profile-read': () => readProfile.execute(mine, {}),
      'sellers.store-profile-save': () =>
        saveProfile.execute(mine, {
          expectedVersion: 0,
          about: { [defaultLocale]: 'Family bakery.' },
          logo: { data: logo },
        }),
    };
  });

  const eligibility = async () => {
    const answer = await runners['sellers.drafting-eligibility']!();
    if (!answer.ok) throw new Error('refused');
    return answer.value;
  };
  /** Every use case the contract opens, the contract's own question left out. */
  const opened = SELLERS_USE_CASES.filter((name) => name !== 'sellers.drafting-eligibility');

  it('runs every sellers use case of the checked-in list below', () => {
    expect(Object.keys(runners).sort()).toEqual([...SELLERS_USE_CASES].sort());
  });

  it('answers approved for an approved seller, whatever the switch says', async () => {
    drafting.on = false;
    expect(await eligibility()).toBe('approved');
  });

  it.each(['pending', 'withdrawn', 'rejected'] as const)(
    'answers drafting while identity says pending and the last application is %s',
    async (status) => {
      waiting(status);
      expect(await eligibility()).toBe('drafting');
    },
  );

  // Each row is one way to be closed, and what the use cases then say.
  const CLOSED: readonly [string, () => void, object][] = [
    ['never submitted', () => (drafting.latest = null), notApproved('pending')],
    ['switched off', () => (drafting.on = false), notApproved('pending')],
    ['approved in the file', () => (drafting.approvedZone = zone), notApproved('pending')],
    ['rejected', () => (drafting.access = 'rejected'), notApproved('rejected')],
    ['suspended', () => (drafting.access = 'suspended'), denied],
    ['unknown to identity', () => (drafting.access = null), denied],
    ['refused by identity', () => (drafting.fault = 'refused'), denied],
    ['unreadable in identity', () => (drafting.fault = 'down'), unavailable],
    ['unreadable in the file', () => (drafting.revisionsDown = true), unavailable],
  ];

  it.each(CLOSED)('is closed for a waiting seller that is %s', async (_name, change, refusal) => {
    waiting();
    change();
    expect(await eligibility()).toBe('closed');
    for (const name of opened) {
      expect([name, await runners[name]!()]).toEqual([name, refusal]);
    }
    expect(audit.entries).toEqual([]);
    expect(hours.size).toBe(0);
  });

  it('opens every use case of the list to a waiting seller', async () => {
    waiting();
    // The save of a logo comes first: the own read then has a picture to answer.
    const saveFirst = [...opened].sort(
      (a, b) => Number(!a.endsWith('-save')) - Number(!b.endsWith('-save')),
    );
    for (const name of saveFirst) {
      expect([name, await runners[name]!()]).toMatchObject([name, { ok: true }]);
    }
  });

  it('keeps the hours in the zone of the application sent, and shows them to nobody', async () => {
    waiting();
    const saved = await runners['sellers.store-hours-save']!();
    expect(saved).toMatchObject({ ok: true, value: { version: 1, zone: SUBMITTED_ZONE } });
    expect(await schedules.execute(mine, { sellerIds: [me] })).toEqual(
      ok(new Map([[me, { kind: 'no-approved-seller' }]])),
    );
  });

  it('refuses the banner before approval, alone and inside the save, and writes nothing', async () => {
    waiting();
    expect(await saveImage.execute(mine, { kind: 'banner', data: banner })).toEqual(
      notApproved('pending'),
    );
    for (const change of [{ data: banner }, null]) {
      expect(
        await saveProfile.execute(mine, { expectedVersion: 0, about: {}, banner: change }),
      ).toEqual(notApproved('pending'));
    }
    expect(audit.entries).toEqual([]);

    drafting.access = 'approved';
    profiles.put(market, me, { approved: true });
    expect(await saveImage.execute(mine, { kind: 'banner', data: banner })).toMatchObject({
      ok: true,
    });
  });

  it('keeps today’s check for a seller identity approved before its file', async () => {
    waiting();
    drafting.access = 'approved';
    expect(await runners['sellers.store-profile-read']!()).toEqual(denied);
    expect(await runners['sellers.store-hours-read']!()).toEqual(unavailable);
  });

  it('lets a save that is running finish when the approval of the same file lands', async () => {
    waiting();
    const findLatest = drafting.ports.revisions.findLatest.bind(drafting.ports.revisions);
    let reads = 0;
    drafting.ports.revisions.findLatest = async (...args) => {
      const latest = await findLatest(...args);
      // After the contract and the first zone read, before the write unit looks again.
      if (++reads === 2) drafting.approvedZone = SUBMITTED_ZONE;
      return latest;
    };
    expect(await runners['sellers.store-hours-save']!()).toMatchObject({ ok: true });

    // Another zone approved meanwhile makes the dates other dates.
    reads = 0;
    hours.clear();
    waiting();
    drafting.ports.revisions.findLatest = async (...args) => {
      const latest = await findLatest(...args);
      if (++reads === 2) drafting.approvedZone = 'Asia/Tokyo';
      return latest;
    };
    expect(await runners['sellers.store-hours-save']!()).toEqual({
      ok: false,
      error: { code: 'conflict.stale' },
    });
  });
});
