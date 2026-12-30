import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { MailMessage } from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CommissionAnnouncement } from '../../commission-payouts';
import type { IdentityFacade } from '../../identity';
import { parseNoticeParams } from '../domain/in-app-notice';
import type { NoticeRecord } from '../domain/points-change-notice';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type {
  CommissionChangeNoticeKey,
  CommissionChangeNoticeRepository,
  CommissionMomentKey,
} from './ports/commission-change-notice.repository';
import type { InAppNoticeRepository, NewNotice } from './ports/in-app-notice.repository';
import {
  SendCommissionChangeNotices,
  type CommissionChangeNoticeDependencies,
} from './use-cases/send-commission-change-notices.use-case';

// What sellers are told about the Market's commission, on both Market fixtures, with the other modules
// and the table in memory: who is told, by which way, once, and never about something that no longer holds.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
type Seller = Id<'Seller'>;
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [ANNA, BEN, CARA] = [id<'Seller'>(1), id<'Seller'>(2), id<'Seller'>(3)];
const FAILED = err({ code: 'notifications.commission-change-notices-failed' });
const RATE: CommissionAnnouncement = {
  ...{ sellerId: null, later: null, currency: 'AUD' },
  versionId: id<'MarketCommissionVersion'>(0x91),
  setting: 'general-rate',
  moment: 'scheduled',
  before: { rateBps: 1500 },
  after: { rateBps: 1650 },
  startsAt: Temporal.Instant.from('2027-02-28T14:00:00Z'),
  timeZone: 'Australia/Brisbane',
  ...{ category: null, moved: null },
  byCategory: { before: false, after: false },
};
const RULE: CommissionAnnouncement = {
  ...RATE,
  versionId: id<'MarketCommissionVersion'>(0x92),
  setting: 'exclusive-customer',
  before: { reductionBps: 5000, floorBps: 300, months: 12 },
  after: { reductionBps: 5000, floorBps: 300, months: 1 },
};

class MemoryRecords implements CommissionChangeNoticeRepository {
  readonly rows = new Map<string, NoticeRecord & { readonly createdAt: Temporal.Instant }>();
  readonly #key = (key: CommissionChangeNoticeKey) =>
    [key.versionId, key.moment, key.sellerId].join('|');

  recordsOf(_market: unknown, { versionId, moment }: CommissionMomentKey, ids: readonly Seller[]) {
    return Promise.resolve(
      new Map(
        ids.flatMap((sellerId) => {
          const row = this.rows.get(this.#key({ versionId, moment, sellerId }));
          return row === undefined ? [] : [[sellerId, row] as const];
        }),
      ),
    );
  }
  take(
    _market: unknown,
    key: CommissionChangeNoticeKey,
    attempts: number,
    { now, nextTryAt }: { now: Temporal.Instant; nextTryAt: Temporal.Instant },
  ) {
    const row = this.rows.get(this.#key(key));
    if ((row?.attempts ?? 0) !== attempts) return Promise.resolve(false);
    const createdAt = row?.createdAt ?? now;
    this.rows.set(this.#key(key), { attempts: attempts + 1, nextTryAt, sentAt: null, createdAt });
    return Promise.resolve(true);
  }
  markSent(_market: unknown, key: CommissionChangeNoticeKey, sentAt: Temporal.Instant) {
    this.rows.set(this.#key(key), { ...this.rows.get(this.#key(key))!, sentAt });
    return Promise.resolve();
  }
  purgeCreatedBefore(_market: unknown, cutoff: Temporal.Instant, limit: number) {
    const old = [...this.rows]
      .filter(([, { createdAt }]) => Temporal.Instant.compare(createdAt, cutoff) < 0)
      .slice(0, limit);
    for (const [key] of old) this.rows.delete(key);
    return Promise.resolve(old.length);
  }
}

describe.each(TEST_MARKETS)('what sellers of market %s hear about the commission', (code) => {
  const market = testMarketContext(code, 'default');
  const context = testCallContext(market, 'system', 'commission-notices-ab');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let announced: CommissionAnnouncement[];
  let approved: Seller[];
  let ownRate: Seller[];
  let asked: string[];
  let records: MemoryRecords;
  let notices: NewNotice[];
  let mails: MailMessage[];
  let addresses: Map<Seller, string | null>;
  let deps: CommissionChangeNoticeDependencies;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    clock = new FixedClock(T0);
    announced = [RATE];
    approved = [ANNA, BEN, CARA];
    ownRate = [BEN];
    asked = [];
    records = new MemoryRecords();
    notices = [];
    mails = [];
    addresses = new Map([
      [ANNA, 'anna@example.com'],
      [BEN, 'ben@example.com'],
      [CARA, 'cara@example.com'],
    ]);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      commission: {
        dueAnnouncements: () => Promise.resolve(ok(announced)),
        untouchedSellers: (_context, change, ids) => {
          asked.push(change.setting);
          const forAll = ['exclusive-customer', 'dispute-lead-days'].includes(change.setting);
          const own = forAll ? [] : ownRate;
          return Promise.resolve(ok(new Set(ids.filter((seller) => own.includes(seller)))));
        },
      },
      sellers: {
        approvedSellers: (_context, { after, limit }) =>
          Promise.resolve(
            ok(approved.filter((seller) => after === null || seller > after).slice(0, limit)),
          ),
      },
      records,
      notices: {
        add: (_market: unknown, added: readonly NewNotice[]) => {
          notices.push(...added);
          return Promise.resolve();
        },
        trim: () => Promise.resolve(0),
      } as unknown as InAppNoticeRepository,
      identity: {
        contactEmailOf: (_context: unknown, { sellerId }: { sellerId: Seller }) =>
          Promise.resolve(ok(addresses.get(sellerId) ?? null)),
      } as unknown as IdentityFacade,
      transport: {
        send: (message) => {
          mails.push(message);
          return Promise.resolve();
        },
      },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      policy: new ConfigNotificationsPolicy(markets),
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });
  afterEach(() => jest.restoreAllMocks());

  const run = () => new SendCommissionChangeNotices(gate, deps).execute(context, {});
  const told = () =>
    notices.map(({ owner }) => (owner.audience === 'seller' ? owner.sellerId : ''));

  it('tells every seller on the general rate once, in the panel and by email, without the reason', async () => {
    expect(await run()).toEqual(
      ok({
        announcements: 1,
        outcomes: { sent: 2, 'panel-only': 0, 'no-address': 0, failed: 0 },
        purged: 0,
      }),
    );
    expect(told()).toEqual([ANNA, CARA]);
    expect(notices[0]).toMatchObject({
      kind: 'seller.commission-rate-changed',
      params: { moment: 'scheduled', fromBps: 1500, toBps: 1650, startsOn: 20270301 },
    });
    expect(parseNoticeParams(notices[0]!.kind, notices[0]!.params)).toEqual(notices[0]!.params);
    expect(mails.map(({ to }) => to)).toEqual(['anna@example.com', 'cara@example.com']);
    const text = mails[0]!.text.replaceAll('\u00a0', ' ');
    expect(text).toMatch(/goes from 15\s?% to 16[.,]5\s?%/);
    expect(text).toContain('00:00 Brisbane time');
    expect(await run()).toMatchObject({ ok: true, value: { outcomes: { sent: 0 } } });
    expect(notices).toHaveLength(2);
  });

  it('tells a seller approved meanwhile, and one whose own rate was cleared', async () => {
    approved = [ANNA];
    await run();
    approved = [ANNA, BEN, CARA];
    ownRate = [];
    await run();
    expect(told()).toEqual([ANNA, BEN, CARA]);
  });

  it('tells every seller about the rule for exclusive customers, whatever their rate', async () => {
    announced = [RULE];
    await run();
    expect(told()).toEqual([ANNA, BEN, CARA]);
    expect(notices[0]).toMatchObject({
      kind: 'seller.exclusive-commission-changed',
      params: { moment: 'scheduled', startsOn: 20270301 },
    });
    expect(mails[0]!.text).toContain('for 12 months');
    expect(mails[0]!.text).toContain('for 1 month\n');
  });

  it('tells of a cancellation only who was told of the change, also with an own rate by now', async () => {
    approved = [ANNA, BEN];
    ownRate = [];
    await run();
    approved = [ANNA, BEN, CARA];
    ownRate = [BEN];
    announced = [{ ...RATE, moment: 'cancelled' }];
    await run();
    expect(told()).toEqual([ANNA, BEN, ANNA, BEN]);
    expect(mails.at(-1)!.text).toContain("won't happen");
  });

  it('shows something better in the panel only, once it is in force', async () => {
    announced = [{ ...RATE, moment: 'started', after: { rateBps: 1400 } }];
    expect(await run()).toMatchObject({ value: { outcomes: { sent: 0, 'panel-only': 2 } } });
    expect(told()).toEqual([ANNA, CARA]);
    expect(mails).toEqual([]);
    await run();
    expect(notices).toHaveLength(2);
  });

  it.each([
    [3, 5, 'earlier'],
    [3, 1, 'later'],
  ])(
    'tells of the dispute deadline from %i to %i days in the panel only, never the days',
    async (from, to, change) => {
      announced = [
        {
          ...RATE,
          setting: 'dispute-lead-days',
          moment: 'started',
          before: { leadDays: from },
          after: { leadDays: to },
        },
      ];
      expect(await run()).toMatchObject({ value: { outcomes: { sent: 0, 'panel-only': 3 } } });
      expect(told()).toEqual([ANNA, BEN, CARA]);
      expect(notices[0]).toMatchObject({ kind: 'seller.dispute-deadline-changed' });
      expect(notices[0]!.params).toEqual({ change, startsOn: 20270301 });
      expect(parseNoticeParams(notices[0]!.kind, notices[0]!.params)).toEqual(notices[0]!.params);
      expect(mails).toEqual([]);
    },
  );

  it('names the category whose commission changes, in the panel by the end of a long name', async () => {
    const change = (path: string): CommissionAnnouncement => ({
      ...RATE,
      setting: 'category-difference',
      category: { id: id<'Category'>(0xc1), path },
    });
    announced = [change('Pantry > Dates')];
    await run();
    expect(told()).toEqual([ANNA, CARA]);
    expect(notices[0]).toMatchObject({
      kind: 'seller.category-commission-changed',
      params: {
        ...{ moment: 'scheduled', fromBps: 1500, toBps: 1650, startsOn: 20270301 },
        category: 'Pantry > Dates',
      },
    });
    const { subject, text } = mails[0]!;
    expect(subject).toMatch(/^Commission for Pantry > Dates changes on .*2027/);
    expect(text.replaceAll('\u00a0', ' ')).toMatch(
      /commission on your sales in Pantry > Dates goes from 15\s?% to 16[.,]5\s?%/,
    );

    records.rows.clear();
    notices.length = 0;
    // The mail takes any name, the notice the end of it.
    announced = [change(`${'خرما '.repeat(150)}> Dates`)];
    expect(await run()).toMatchObject({ value: { outcomes: { sent: 2 } } });
    const { kind, params } = notices[0]!;
    expect((params as { category: string }).category).toMatch(/^….*> Dates$/);
    expect(parseNoticeParams(kind, params)).toEqual(params);
    expect(Buffer.byteLength(JSON.stringify(params))).toBeLessThan(1024);
  });

  it('tells one seller of products that were moved, in the panel and by mail', async () => {
    const moved = { from: 'Pantry > Dates', to: 'Pantry > Sweets', products: 3 };
    announced = [{ ...RATE, setting: 'category-move', sellerId: ANNA, moved }];
    await run();
    expect(told()).toEqual([ANNA]);
    const [notice] = notices;
    expect(notice).toMatchObject({
      kind: 'seller.moved-products-commission-changed',
      params: {
        ...{ moment: 'scheduled', fromBps: 1500, toBps: 1650, startsOn: 20270301 },
        ...{ products: 3, category: 'Pantry > Sweets' },
      },
    });
    expect(parseNoticeParams(notice!.kind, notice!.params)).toEqual(notice!.params);
    expect(mails[0]!.subject).toMatch(/^Commission for some of your products changes on /);
    expect(mails[0]!.text.replaceAll('\u00a0', ' ')).toMatch(
      /We moved 3 of your products from Pantry > Dates to Pantry > Sweets\. .* goes from 15\s?% to 16[.,]5\s?%/,
    );

    announced = [{ ...announced[0]!, moment: 'cancelled' }];
    await run();
    expect(mails).toHaveLength(2);
    expect(mails[1]!.text.replaceAll('\u00a0', ' ')).toMatch(
      /commission on 3 of your products in Pantry > Dates does not change on .* It stays 15\s?%/,
    );
  });

  it('says that a general rate is another one in some categories', async () => {
    announced = [{ ...RATE, byCategory: { before: true, after: true } }];
    await run();
    expect(mails[0]!.text.replaceAll('\u00a0', ' ')).toMatch(
      /from 15\s?% \(different in some categories\) to 16[.,]5\s?% \(different in some categories\)/,
    );
  });

  it('stops as soon as the change is cancelled in the middle of a run', async () => {
    deps = {
      ...deps,
      transport: {
        send: (message) => {
          mails.push(message);
          announced = [];
          return Promise.resolve();
        },
      },
    };
    await run();
    expect(told()).toEqual([ANNA]);
  });

  it('sends a mail that did not leave again later, without a second notice in the panel', async () => {
    addresses.set(ANNA, null);
    const send = jest.fn().mockRejectedValueOnce(new Error('refused')).mockResolvedValue(undefined);
    deps = { ...deps, transport: { send } };
    const warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);
    expect(await run()).toMatchObject({
      ok: true,
      value: { outcomes: { 'no-address': 1, failed: 1 } },
    });
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ cause: 'mail.none-sent' }));
    warn.mockRestore();
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    addresses.set(ANNA, 'anna@example.com');
    clock.set(T0.add({ hours: 1 }));
    expect(await run()).toMatchObject({ value: { outcomes: { sent: 2 } } });
    expect(notices).toHaveLength(2);
  });

  it('ends the run when the provider refuses everything, or another module cannot answer', async () => {
    approved = Array.from({ length: 9 }, (_, n) => id<'Seller'>(0x100 + n));
    addresses = new Map(approved.map((seller) => [seller, 'all@example.com']));
    const send = jest.fn().mockRejectedValue(new Error('down'));
    deps = { ...deps, transport: { send } };
    expect(await run()).toEqual(FAILED);
    expect(send).toHaveBeenCalledTimes(5);
    const unavailable = () => Promise.resolve(err({ code: 'sellers.unavailable' as const }));
    deps = { ...deps, sellers: { approvedSellers: unavailable } };
    expect(await run()).toEqual(FAILED);
  });

  it('forgets who was told after 500 days', async () => {
    await run();
    announced = [];
    clock.set(T0.add({ hours: 500 * 24 }));
    expect(await run()).toMatchObject({ value: { purged: 0 } });
    clock.set(T0.add({ hours: 500 * 24, seconds: 1 }));
    expect(await run()).toMatchObject({ value: { purged: 2 } });
  });

  describe('about the payout terms', () => {
    const HOLD: CommissionAnnouncement = {
      ...RATE,
      ...{ versionId: id<'MarketCommissionVersion'>(0x93), setting: 'payout-hold-carrier' },
      ...{ before: { number: 7 }, after: { number: 14 } },
    };
    const textOf = (index: number) => mails[index]!.text.replaceAll('\u00a0', ' ');
    const locale = new ConfigNotificationsPolicy(markets).formatLocale(market);
    const dayOf = (day: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
        Date.parse(day),
      );
    const weekdayOf = (day: string) =>
      new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(Date.parse(day));

    it('tells every seller the Market reaches what changes and which orders it is for', async () => {
      announced = [HOLD];
      expect(await run()).toMatchObject({ ok: true, value: { outcomes: { sent: 2 } } });
      expect(told()).toEqual([ANNA, CARA]);
      expect(notices[0]).toMatchObject({
        kind: 'seller.payout-setting-changed',
        params: { setting: HOLD.setting, moment: 'scheduled', from: 7, to: 14, startsOn: 20270301 },
      });
      expect(parseNoticeParams(notices[0]!.kind, notices[0]!.params)).toEqual(notices[0]!.params);
      expect(mails[0]!.subject).toBe(`Your payout terms change on ${dayOf('2027-03-01')}`);
      expect(textOf(0)).toContain('Days we hold your money after a courier delivery');
      expect(textOf(0)).toContain('Orders placed from that moment');
      expect(textOf(0)).not.toContain('After that');
    });

    it('tells one seller of its own terms, also while it is not approved, and nobody else', async () => {
      approved = [ANNA];
      const later = {
        ...{ value: { number: 30 }, startsAt: Temporal.Instant.from('2027-04-30T14:00:00Z') },
      };
      announced = [{ ...HOLD, sellerId: BEN, later }];
      await run();
      expect(told()).toEqual([BEN]);
      expect(asked).toEqual([]);
      expect(textOf(0)).toContain(`30 days from ${dayOf('2027-05-01')}`);
      announced = [{ ...HOLD, sellerId: BEN, moment: 'cancelled' }];
      await run();
      expect(mails.at(-1)!.subject).toBe(
        `The payout change on ${dayOf('2027-03-01')} is cancelled`,
      );
      expect(textOf(1)).toContain('7 days');
      announced = [{ ...HOLD, sellerId: CARA, moment: 'cancelled' }];
      await run();
      // It never heard of the change, so not of its cancellation either.
      expect(told()).toEqual([BEN, BEN]);
    });

    it('writes days, times, amounts and approval as a seller reads them', async () => {
      const change = (setting: CommissionAnnouncement['setting'], from: number, to: number) => ({
        ...{ ...HOLD, sellerId: ANNA, setting, before: { number: from }, after: { number: to } },
        versionId: id<'MarketCommissionVersion'>(0x100 + mails.length),
      });
      const texts: string[] = [];
      for (const [setting, from, to] of [
        ['payout-days', 0b10010, 0b10],
        ['payout-time', 600, 905],
        ['payout-minimum', 5000, 12_550],
        ['payout-approval', 0, 1],
      ] as const) {
        announced = [change(setting, from, to)];
        await run();
        texts.push(textOf(mails.length - 1));
      }
      // 2 and 5 March 2027 are a Tuesday and a Friday.
      const names = [weekdayOf('2027-03-02'), weekdayOf('2027-03-05')];
      expect(texts[0]).toContain(`Now: ${new Intl.ListFormat(locale).format(names)}`);
      expect(texts[0]).toContain(`New: ${names[0]}`);
      expect(texts[1]).toContain('15:05, your local time');
      expect(texts[2]).toContain('125.50');
      expect(texts[2]).toContain('Payouts made from that moment');
      expect(texts[3]).toContain('We approve each payout');
    });
  });
});
