import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeAccess,
  InMemoryFiles,
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { MailMessage } from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { RemindersSent } from '../domain/application-reminder';
import { SellerFile, type SellerFileDraft } from '../domain/seller-file';
import { ConfigSellerMailPolicy } from '../infrastructure/ai-access-notice-adapters';
import { HmacReminderStopTokens } from '../infrastructure/application-reminder-adapters';
import type { ApplicationReminderStore, ReminderCandidate } from './ports/application-reminders';
import type { SellerMarketPolicy } from './ports/seller-market-policy';
import {
  REMINDER_PAGE_SIZE,
  RemindUnfinishedApplications,
} from './use-cases/remind-unfinished-applications.use-case';
import { SendApplicationReminderMail } from './use-cases/send-application-reminder-mail.use-case';
import { SendApplicationReminder } from './use-cases/send-application-reminder.use-case';
import { StopApplicationReminders } from './use-cases/stop-application-reminders.use-case';

// The reminders of an unfinished application (seller sign-up journey PR 4.1) on both Market fixtures, in
// memory: who gets one and when, what the mail says and to whom, the admin's own reminder, and the stop.
// The store on PostgreSQL: test/db/sellers-application-reminders.db-spec.ts.

const START = Temporal.Instant.from('2026-12-01T00:00:00Z');
const OWNER = 'owner.canary@example.test';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const denyAll: AuthorisationCheck = {
  check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
};
const tokens = new HmacReminderStopTokens(new Uint8Array(32).fill(7));
const SEALED = { sealed: true } as never;

/** The rows as the table holds them; a unit that fails puts them back. */
class MemoryReminders implements ApplicationReminderStore {
  readonly rows = new Map<string, RemindersSent>();
  readonly submitted = new Set<string>();
  /** Runs once between the read and the count, as another run or the seller would. */
  meanwhile: (() => void) | null = null;

  constructor(private readonly files: InMemoryFiles) {}

  snapshot() {
    const kept = new Map(this.rows);
    return () => {
      this.rows.clear();
      kept.forEach((row, key) => this.rows.set(key, row));
    };
  }
  candidates(
    market: MarketContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly ReminderCandidate[]> {
    return Promise.resolve(
      [...this.files.stored.values()]
        .filter(
          (file) =>
            file.marketId === market.marketId &&
            !this.submitted.has(file.sellerId) &&
            file.lastChangedAt.epochMilliseconds >= span.from.epochMilliseconds &&
            file.lastChangedAt.epochMilliseconds <= span.to.epochMilliseconds &&
            (after === null || file.sellerId > after),
        )
        .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
        .slice(0, limit)
        .map((file) => ({
          sellerId: file.sellerId,
          lastWorkAt: file.lastChangedAt,
          sent: this.rows.get(file.sellerId) ?? null,
        })),
    );
  }
  sentOf(_market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.rows.get(sellerId) ?? null);
  }
  everSubmitted(_market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.submitted.has(sellerId));
  }
  count(
    _market: MarketContext,
    sellerId: Id<'Seller'>,
    sent: RemindersSent | null,
    now: Temporal.Instant,
  ) {
    this.meanwhile?.();
    this.meanwhile = null;
    const row = this.rows.get(sellerId) ?? null;
    if ((row?.sentCount ?? 0) !== (sent?.sentCount ?? 0) || (row?.stoppedAt ?? null) !== null) {
      return Promise.resolve(false);
    }
    this.rows.set(sellerId, {
      sentCount: (sent?.sentCount ?? 0) + 1,
      lastSentAt: now,
      stoppedAt: null,
    });
    return Promise.resolve(true);
  }
  stop(_market: MarketContext, sellerId: Id<'Seller'>, now: Temporal.Instant) {
    const row = this.rows.get(sellerId);
    if (row === undefined || row.stoppedAt !== null) return Promise.resolve(false);
    this.rows.set(sellerId, { ...row, stoppedAt: now });
    return Promise.resolve(true);
  }
}

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'] as const)('reminders of unfinished applications in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const signIn = markets.get(market.marketId).identity.links.targets.seller!['sign-in'];

  function setUp() {
    const clock = new FixedClock(START);
    const ids = new SequenceIdGenerator(clock);
    const files = new InMemoryFiles();
    const access = new FakeAccess();
    const outbox = new RecordingOutbox();
    const reminders = new MemoryReminders(files);
    const audited: { action: string; targetId: string | null; after?: unknown }[] = [];
    const switches = { automatic: true, signUpOpen: true, open: ['area-1'] };
    const sent: MailMessage[] = [];
    const mail: { failing: boolean; address: string | null } = { failing: false, address: OWNER };
    const seen = new Set<string>();
    const store = new TransactionalUnitOfWork([files, outbox, reminders]);
    const read = {
      unitOfWork: Object.assign(Object.create(store) as typeof store, {
        runOnce: async (
          _market: MarketContext,
          delivery: { eventId: string },
          work: () => Promise<unknown>,
        ) => {
          if (seen.has(delivery.eventId)) return ok({ handled: false });
          seen.add(delivery.eventId);
          await work();
          return ok({ handled: true, value: undefined });
        },
      }),
      files,
      reminders,
      policy: {
        businessIdentifier: () => ({ required: true, scheme: code === 'AU' ? 'abn' : 'zzbn' }),
      } as unknown as SellerMarketPolicy,
      onboardingAreas: { openCodes: () => Promise.resolve(switches.open) },
      accessReader: access,
      reminderPolicy: {
        automatic: () => Promise.resolve(switches.automatic),
        signUpOpen: () => Promise.resolve(switches.signUpOpen),
      },
      outbox,
      clock,
    };
    const gate = createUseCaseGate(markets, admitAll);
    const add = (state: Parameters<FakeAccess['set']>[1] = 'pending') => {
      const sellerId = ids.next<'Seller'>();
      files.add(
        SellerFile.create({
          sellerId,
          marketId: market.marketId,
          origin: 'self',
          approvalRequiredAtRegistration: true,
          now: clock.now(),
        }),
      );
      access.set(sellerId, state);
      return sellerId;
    };
    const draft = (sellerId: Id<'Seller'>, values: Partial<SellerFileDraft>) => {
      const key = files.key(market, sellerId);
      const state = files.stored.get(key)!;
      files.stored.set(key, { ...state, draft: { ...state.draft, ...values } });
    };
    const job = new RemindUnfinishedApplications(gate, read);
    const byHand = (check = admitAll) =>
      new SendApplicationReminder(createUseCaseGate(markets, check), {
        ...read,
        audit: {
          record: (_context: CallContext, entry: unknown) => {
            audited.push(entry as never);
            return Promise.resolve();
          },
        },
      });
    const mailer = new SendApplicationReminderMail(gate, {
      ...read,
      stopTokens: tokens,
      contacts: { emailOf: () => Promise.resolve(mail.address) },
      transport: {
        send: (message) => {
          if (mail.failing) return Promise.reject(new Error('mail is down'));
          sent.push(message);
          return Promise.resolve();
        },
      },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      mailPolicy: new ConfigSellerMailPolicy(markets),
    });
    const stop = new StopApplicationReminders(gate, {
      unitOfWork: read.unitOfWork,
      reminders,
      stopTokens: tokens,
      clock,
    });
    const run = () => job.execute(testCallContext(market, 'system'), undefined);
    const deliver = (sellerId: string, eventId = ids.next<'event'>(), automatic = true) =>
      mailer.execute(testCallContext(market, 'system'), {
        delivery: { eventId, subscriber: 'sellers.application-reminder-mail', attempt: 1 },
        sellerId,
        automatic,
      });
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
    return {
      ...{ clock, files, access, outbox, reminders, audited, switches, sent, mail },
      ...{ add, draft, run, deliver, byHand, stop, admin, mailer },
    };
  }
  type SetUp = ReturnType<typeof setUp>;
  const ran = (reminded: number, failed = 0) => ok({ reminded, failed });
  const days = (t: SetUp, count: number) =>
    t.clock.advance(Temporal.Duration.from({ hours: count * 24 }));

  describe('the hourly job', () => {
    it('counts a reminder on day 1, 3 and 7, each with one event, and none after', async () => {
      const t = setUp();
      const sellerId = t.add();
      const counted: number[] = [];
      for (let day = 1; day <= 12; day += 1) {
        days(t, 1);
        for (let run = 0; run < 2; run += 1) {
          const result = await t.run();
          if (result.ok && result.value.reminded === 1) counted.push(day);
        }
      }
      expect(counted).toEqual([1, 3, 7]);
      expect(t.reminders.rows.get(sellerId)).toMatchObject({ sentCount: 3 });
      expect(t.outbox.events.map((event) => [event.type, event.payload])).toEqual(
        Array.from({ length: 3 }, () => [
          'sellers.application-reminder-due.v1',
          { sellerId, automatic: true },
        ]),
      );
    });

    it.each<[string, (t: SetUp, sellerId: Id<'Seller'>) => void]>([
      ['the switch is off', (t) => (t.switches.automatic = false)],
      ['sellers cannot sign up now', (t) => (t.switches.signUpOpen = false)],
      ['the application was submitted once', (t, id) => t.reminders.submitted.add(id)],
      ['the seller was rejected', (t, id) => t.access.set(id, 'rejected')],
      ['the seller is approved', (t, id) => t.access.set(id, 'approved')],
      [
        'the address is outside every open area',
        (t, id) => t.draft(id, { address: SEALED, serviceAreaCode: 'area-9' }),
      ],
      [
        'the address is in no area',
        (t, id) => t.draft(id, { address: SEALED, serviceAreaCode: null }),
      ],
      [
        'the seller stopped them',
        (t, id) => t.reminders.rows.set(id, { sentCount: 1, lastSentAt: START, stoppedAt: START }),
      ],
    ])('counts nothing when %s', async (_name, change) => {
      const t = setUp();
      change(t, t.add());
      days(t, 4);
      expect(await t.run()).toEqual(ran(0));
      expect(t.outbox.events).toEqual([]);
    });

    it('counts nothing when the seller stopped them, or another run was first, meanwhile', async () => {
      const t = setUp();
      const sellerId = t.add();
      days(t, 1);
      t.reminders.meanwhile = () =>
        t.reminders.rows.set(sellerId, { sentCount: 1, lastSentAt: START, stoppedAt: null });
      expect(await t.run()).toEqual(ran(0));
      expect(t.outbox.events).toEqual([]);
    });

    it('goes past one page, and one seller that fails stops nobody', async () => {
      const t = setUp();
      const all = Array.from({ length: REMINDER_PAGE_SIZE + 2 }, () => t.add());
      days(t, 1);
      const read = t.files.findById.bind(t.files);
      jest
        .spyOn(t.files, 'findById')
        .mockImplementation((where, id) =>
          id === all[0] ? Promise.reject(new Error('broken row')) : read(where, id),
        );
      expect(await t.run()).toEqual(ran(all.length - 1, 1));
      expect(t.reminders.rows.has(all[0]!)).toBe(false);
      expect(t.reminders.rows.has(all.at(-1)!)).toBe(true);
    });
  });

  describe('the mail', () => {
    const reminded = async (t: SetUp) => {
      const sellerId = t.add();
      days(t, 1);
      await t.run();
      return sellerId;
    };

    it('names the step, links the sign-in and the stop page, and keeps the address out of the log', async () => {
      const t = setUp();
      const sellerId = await reminded(t);
      expect(await t.deliver(sellerId)).toEqual(ok({ code: 'application-reminder.sent' }));
      expect(t.sent).toHaveLength(1);
      expect(t.sent[0]).toMatchObject({
        to: OWNER,
        mail: 'sellers.application-reminder',
        family: 'account',
        marketId: code,
        subject: 'Finish your Mondapac seller application',
      });
      const token = tokens.tokenOf(market, sellerId);
      expect(t.sent[0]!.text).toContain("You're on step 1 of 4");
      expect(t.sent[0]!.text).toContain(signIn);
      expect(t.sent[0]!.text).toContain(`${new URL(signIn).origin}/stop-reminders#${token}`);
      const lines = JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]));
      expect(lines).not.toContain(OWNER);
      expect(lines).not.toContain(token);
    });

    it('sends one mail for a repeated delivery, and retries one that failed', async () => {
      const t = setUp();
      const sellerId = await reminded(t);
      const eventId = sellerId as unknown as Id<'event'>;
      t.mail.failing = true;
      await expect(t.deliver(sellerId, eventId)).rejects.toThrow('mail is down');
      t.mail.failing = false;
      expect(await t.deliver(sellerId, eventId)).toEqual(ok({ code: 'application-reminder.sent' }));
      expect(await t.deliver(sellerId, eventId)).toEqual(
        ok({ code: 'application-reminder.already-handled' }),
      );
    });

    it('drops what the job counted once the switch is off, never what an admin sent', async () => {
      const t = setUp();
      const sellerId = await reminded(t);
      t.switches.automatic = false;
      expect(await t.deliver(sellerId)).toEqual(
        ok({ code: 'application-reminder.skipped', reason: 'reminders.off' }),
      );
      expect(t.sent).toEqual([]);
      expect(await t.deliver(sellerId, undefined, false)).toEqual(
        ok({ code: 'application-reminder.sent' }),
      );
    });

    it.each<[string, string, (t: SetUp, sellerId: Id<'Seller'>) => void]>([
      ['submitted', 'application.not-unfinished', (t, id) => t.reminders.submitted.add(id)],
      ['was decided', 'application.not-unfinished', (t, id) => t.access.set(id, 'rejected')],
      ['was purged', 'application.not-unfinished', (t, id) => t.reminders.rows.delete(id)],
      [
        'stopped them',
        'reminders.stopped',
        (t, id) => t.reminders.rows.set(id, { sentCount: 1, lastSentAt: START, stoppedAt: START }),
      ],
      ['cannot sign up now', 'sign-up.closed', (t) => (t.switches.signUpOpen = false)],
      ['has no usable address', 'recipient.none', (t) => (t.mail.address = null)],
    ])('sends nothing when the seller %s meanwhile', async (_name, reason, change) => {
      const t = setUp();
      const sellerId = await reminded(t);
      change(t, sellerId);
      expect(await t.deliver(sellerId)).toEqual(
        ok({ code: 'application-reminder.skipped', reason }),
      );
      expect(t.sent).toEqual([]);
    });
  });

  describe('the reminder an admin sends', () => {
    it('goes out while the automatic ones are off, is one of the three, and is audited', async () => {
      const t = setUp();
      t.switches.automatic = false;
      const sellerId = t.add();
      const send = () => t.byHand().execute(t.admin(), { sellerId });
      expect(await send()).toEqual(ok({ sentCount: 1, lastSentAt: START }));
      expect(t.outbox.events.map((event) => event.payload)).toEqual([
        { sellerId, automatic: false },
      ]);
      expect(t.audited).toMatchObject([
        {
          action: 'sellers.application-reminder.sent',
          targetId: sellerId,
          after: { reminder: 1 },
        },
      ]);
      expect(await send()).toMatchObject({ error: { code: 'reminder.too-soon' } });
      for (let more = 2; more <= 3; more += 1) {
        days(t, 1);
        expect(await send()).toMatchObject({ value: { sentCount: more } });
      }
      days(t, 1);
      expect(await send()).toMatchObject({ error: { code: 'reminder.limit-reached' } });
      expect(t.outbox.events).toHaveLength(3);
    });

    it.each<[string, string, (t: SetUp, sellerId: Id<'Seller'>) => void]>([
      ['submitted', 'reminder.not-needed', (t, id) => t.reminders.submitted.add(id)],
      ['decided', 'reminder.not-needed', (t, id) => t.access.set(id, 'suspended')],
      ['kept out by closed sign-up', 'reminder.not-needed', (t) => (t.switches.signUpOpen = false)],
      [
        'outside the open areas',
        'reminder.not-needed',
        (t, id) => t.draft(id, { address: SEALED, serviceAreaCode: 'area-9' }),
      ],
      [
        'done with reminders',
        'reminder.stopped',
        (t, id) => t.reminders.rows.set(id, { sentCount: 1, lastSentAt: START, stoppedAt: START }),
      ],
      [
        'reminded by another run meanwhile',
        'conflict.stale',
        (t, id) =>
          (t.reminders.meanwhile = () =>
            t.reminders.rows.set(id, { sentCount: 1, lastSentAt: START, stoppedAt: null })),
      ],
      ['of an unknown standing', 'sellers.unavailable', (t) => (t.access.failing = true)],
    ])('is refused for a seller %s', async (_name, errorCode, change) => {
      const t = setUp();
      const sellerId = t.add();
      change(t, sellerId);
      expect(await t.byHand().execute(t.admin(), { sellerId })).toMatchObject({
        error: { code: errorCode },
      });
      expect(t.outbox.events).toEqual([]);
      expect(t.audited).toEqual([]);
    });

    it('needs the permission, and an id of this Market', async () => {
      const t = setUp();
      const sellerId = t.add();
      expect(await t.byHand(denyAll).execute(t.admin(), { sellerId })).toMatchObject({
        error: { code: 'access.denied' },
      });
      for (const wrong of ['x', undefined, '0190a000-0000-7000-8000-0000000000ff']) {
        expect(await t.byHand().execute(t.admin(), { sellerId: wrong })).toMatchObject({
          error: { code: 'file.not-found' },
        });
      }
      expect(t.outbox.events).toEqual([]);
    });
  });

  describe('"Stop these reminders"', () => {
    const anonymous = () => testCallContext(market, 'anonymous');

    it('stops the ones of its own application, and refuses a token nobody made', async () => {
      const t = setUp();
      const [mine, other] = [t.add(), t.add()];
      days(t, 1);
      await t.run();
      const foreign = tokens.tokenOf(
        testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default'),
        mine,
      );
      const bad = tokens.tokenOf(market, other).replace(other, mine);
      for (const token of [
        foreign,
        bad,
        'x',
        undefined,
        { token: 1 },
        `${bad}${'A'.repeat(200)}`,
      ]) {
        expect(await t.stop.execute(anonymous(), { token })).toMatchObject({
          error: { code: 'link.rejected' },
        });
      }
      expect([...t.reminders.rows.values()].every((row) => row.stoppedAt === null)).toBe(true);

      const token = tokens.tokenOf(market, mine);
      expect(await t.stop.execute(anonymous(), { token })).toEqual(ok({ stopped: true }));
      expect(await t.stop.execute(anonymous(), { token })).toEqual(ok({ stopped: true }));
      expect(t.reminders.rows.get(mine)!.stoppedAt).toEqual(t.clock.now());
      expect(t.reminders.rows.get(other)!.stoppedAt).toBeNull();
      days(t, 3);
      expect(await t.run()).toEqual(ran(1));
    });
  });

  it('lets only the system actor run the job and the mail', async () => {
    const t = setUp();
    const sellerId = t.add();
    expect((await t.run()).ok).toBe(true);
    const input = {
      delivery: { eventId: sellerId as unknown as Id<'event'>, subscriber: 'x', attempt: 1 },
      sellerId,
      automatic: true,
    };
    expect((await t.mailer.execute(t.admin(), input)).ok).toBe(false);
  });
});
