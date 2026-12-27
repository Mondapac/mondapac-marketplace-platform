import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { SES_SERVER, sesEvent } from '../../../../test/support/sns-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { MailSendError, type MailMessage } from '../../../platform/mail/mail-transport';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { OpenMailBlock } from '../domain/mail-block';
import type { NewNotice } from './ports/in-app-notice.repository';
import { HmacMailAddressMarks } from '../infrastructure/hmac-mail-address-marks';
import { SubjectMailDeliveryLimits } from '../infrastructure/subject-mail-delivery-limits';
import { NotificationsMailBlocks, type MailDeliveryDependencies } from './mail-delivery-flow';
import type { MailBlockEvent } from './ports/mail-block.repository';
import type { MailMessageRefusal, VerifiedMailMessage } from './ports/mail-event-source';
import { FindMailBlock } from './use-cases/find-mail-block.use-case';
import { PurgeMailBlocks } from './use-cases/purge-mail-blocks.use-case';
import { ReceiveMailEvent } from './use-cases/receive-mail-event.use-case';
import { ReleaseMailBlock } from './use-cases/release-mail-block.use-case';
import { TestEmailSending } from './use-cases/test-email-sending.use-case';

// Bounces, complaints and Settings › Email sending (Connections PR 9), on both Market fixtures. The
// address is in no log, audit row or notice.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const ADDRESS = 'someone.canary@example.test';
const ADMIN_EMAIL = 'admin.canary@staff.example';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

describe.each(['AU', 'ZZ'] as const)('the delivery of email in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const by = (population: 'admin' | 'customer' = 'admin', account = 0xad): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(account),
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  const admin = by();
  let deps: MailDeliveryDependencies;
  let clock: FixedClock;
  let message: VerifiedMailMessage | MailMessageRefusal;
  let recorded: MailBlockEvent[];
  let known: boolean;
  let open: OpenMailBlock[];
  let confirms: boolean;
  let notices: NewNotice[];
  let audited: AuditEntry[];
  let sent: MailMessage[];
  let failure: Error | null;
  let ownEmail: string | null;
  let allowed: boolean;
  let logged: string;

  beforeEach(() => {
    clock = new FixedClock(T0);
    recorded = [];
    known = false;
    open = [];
    confirms = true;
    notices = [];
    audited = [];
    sent = [];
    failure = null;
    ownEmail = ADMIN_EMAIL;
    allowed = true;
    logged = '';
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...line: unknown[]) => void (logged += inspect(line, { depth: 9 })));
    }
    const counts = new Map<string, number>();
    let next = 0x1000;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      blocks: {
        record: (_market, event) => {
          if (!known) recorded.push(event);
          return Promise.resolve(!known);
        },
        open: (_market, marks) => Promise.resolve(marks.length === 0 ? [] : open),
        release: () => Promise.resolve(open.splice(0).length),
        purge: () => Promise.resolve(0),
      },
      marks: new HmacMailAddressMarks({ keys: { 1: 'a'.repeat(43) }, currentVersion: 1 }),
      events: {
        verify: () => Promise.resolve(message),
        confirm: () => Promise.resolve(confirms),
      },
      origin: SES_SERVER,
      limits: new SubjectMailDeliveryLimits({
        count: (limit, subject) => {
          const key = `${limit}|${subject}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
          return Promise.resolve({ count: counts.get(key)!, retryAfterSeconds: 900 });
        },
      }),
      notices: {
        add: (_market: unknown, added: readonly NewNotice[]) => {
          notices.push(...added);
          return Promise.resolve();
        },
        trim: () => Promise.resolve(),
      } as never,
      identity: { ownAdminEmail: () => Promise.resolve(ok(ownEmail)) },
      transport: {
        send: (mail) => {
          sent.push(mail);
          return failure === null ? Promise.resolve() : Promise.reject(failure);
        },
      },
      policy: { mailSender: () => ({ address: 'no-reply@example.test', name: 'Mondapac' }) },
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids: { next: <T extends string>() => id<T>(next++) },
      clock,
    };
  });
  afterEach(() => {
    // Whatever happened: no address in a log, an audit row or a notice.
    expect(logged + inspect([audited, notices], { depth: 9 })).not.toMatch(/canary|@/);
    jest.restoreAllMocks();
  });

  const gate = createUseCaseGate(markets, {
    check: () =>
      Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      ),
  } as never);
  const receive = (text?: string, at = T0) => {
    if (text !== undefined) message = { type: 'Notification', text, at };
    return new ReceiveMailEvent(gate, deps).execute(testCallContext(market, 'anonymous'), {
      body: Buffer.from('x'),
    });
  };
  const event = (change: Parameters<typeof sesEvent>[1] = {}) =>
    sesEvent(code, { to: [ADDRESS], ...change });
  const find = (address: unknown = ADDRESS, context = admin) =>
    new FindMailBlock(gate, deps).execute(context, { address });
  const release = (address: unknown = ADDRESS) =>
    new ReleaseMailBlock(gate, deps).execute(admin, { address });
  const test = (context = admin) => new TestEmailSending(gate, deps).execute(context, {});

  it('blocks the address of our mail, by a mark, at the time Amazon signed', async () => {
    const at = T0.subtract({ minutes: 1 });
    expect(await receive(event(), at)).toEqual(ok('bounce'));
    expect(await receive(event({ type: 'Complaint' }), at)).toEqual(ok('complaint'));
    expect(recorded.map(({ reason }) => reason)).toEqual(['bounce', 'complaint']);
    expect(recorded[0]!.mark).toEqual(deps.marks.current(market, ADDRESS));
    expect(recorded[0]!.eventAt.equals(at)).toBe(true);
    expect(recorded[0]!.sentAt.toString()).toBe('2027-01-10T01:00:00Z');
    expect(notices).toEqual([]);
  });

  it('never keeps a time ahead of us', async () => {
    await receive(event(), T0.add({ minutes: 4 }));
    expect(recorded[0]!.eventAt.equals(T0)).toBe(true);
  });

  it('refuses what is not Amazon’s, and asks to try again when it cannot tell', async () => {
    message = 'invalid';
    expect(await receive()).toMatchObject({ error: { code: 'notifications.mail-event-invalid' } });
    const later = { error: { code: 'notifications.mail-event-unavailable' } };
    message = 'unavailable';
    expect(await receive()).toMatchObject(later);
    deps = { ...deps, origin: null };
    expect(await receive(event())).toMatchObject(later);
    deps = { ...deps, origin: SES_SERVER, marks: new HmacMailAddressMarks(null) };
    expect(await receive(event())).toMatchObject(later);
    expect(recorded).toEqual([]);
  });

  it('accepts and drops a genuine message that changes nothing', async () => {
    expect(await receive('Successfully validated SNS topic')).toEqual(ok('not-an-event'));
    expect(await receive(event({ tags: { market: ['XX'] } }))).toEqual(ok('another-market'));
    known = true;
    expect(await receive(event({ recipient: 'admin' }))).toEqual(ok('known'));
    expect(recorded).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('confirms a subscription, or has Amazon try again', async () => {
    message = { type: 'SubscriptionConfirmation', token: 'token-canary' };
    expect(await receive()).toEqual(ok('subscribed'));
    confirms = false;
    expect(await receive()).toMatchObject({ ok: false });
  });

  it('tells the admins of each problem once an hour', async () => {
    for (let n = 0; n < 3; n += 1) {
      await receive(event({ recipient: 'admin' }));
      await receive(event({ detail: { bounceSubType: 'OnAccountSuppressionList' } }));
      message = { type: 'UnsubscribeConfirmation', text: 'x', at: T0 };
      expect(await receive()).toEqual(ok('events-stopped'));
    }
    expect(notices.map(({ kind, params }) => [kind, params])).toEqual([
      ['admin.mail-delivery-problem', { problem: 'staff-address' }],
      ['admin.mail-delivery-problem', { problem: 'account-list' }],
      ['admin.mail-delivery-problem', { problem: 'events-stopped' }],
    ]);
  });

  it('shows and ends what stands against one whole address, for admins with the permission', async () => {
    expect(await find()).toEqual(ok({ blocks: [] }));
    open = [{ reason: 'bounce', lastEventAt: T0 }];
    expect(await find(` ${ADDRESS} `)).toEqual(ok({ blocks: open }));
    expect(await release()).toEqual(ok({ released: true }));
    expect(await release()).toEqual(ok({ released: false }));
    expect(audited.map(({ action, after }) => [action, after])).toEqual([
      ['notifications.mail-block.looked-up', { blocked: false }],
      ['notifications.mail-block.looked-up', { blocked: true }],
      ['notifications.mail-block.released', { blocks: 1 }],
      ['notifications.mail-block.released', { blocks: 0 }],
    ]);
    expect(await find(ADDRESS, by('customer'))).toMatchObject({ error: { code: 'access.denied' } });
    allowed = false;
    expect(await find()).toMatchObject({ error: { code: 'access.denied' } });
  });

  it.each([undefined, '', 'canary', '@example.test', 'a@b@c', 'a b@example.test', { a: 1 }])(
    'takes no part of an address or a pattern: %j',
    async (address) => {
      const refused = { error: { code: 'validation.failed', fields: [{ path: 'address' }] } };
      expect(await find(address ?? null)).toMatchObject(refused);
      expect(await release(address ?? null)).toMatchObject(refused);
    },
  );

  it('says so when the server has no key for the marks', async () => {
    deps = { ...deps, marks: new HmacMailAddressMarks(null) };
    const none = { error: { code: 'notifications.mail-blocks-unavailable' } };
    expect(await find()).toMatchObject(none);
    expect(await release()).toMatchObject(none);
  });

  it('lets one admin look up thirty addresses and release ten in an hour', async () => {
    for (let n = 0; n < 30; n += 1) expect((await find()).ok).toBe(true);
    for (let n = 0; n < 10; n += 1) expect((await release()).ok).toBe(true);
    const limit = { code: 'notifications.mail-delivery-limit' };
    expect(await find()).toMatchObject({ error: limit });
    const refused = await release();
    expect(refused).toMatchObject({ error: limit });
    expect(!refused.ok && 'retryAt' in refused.error && String(refused.error.retryAt)).toBe(
      '2027-01-10T02:15:00Z',
    );
    expect((await find(ADDRESS, by('admin', 0xae))).ok).toBe(true);
  });

  it('sends the test to the admin’s own address only, audited before it leaves', async () => {
    expect(await test()).toEqual(ok({ outcome: 'sent' }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      ...{ mail: 'notifications.email-sending-test', to: ADMIN_EMAIL, whenBlocked: 'fail' },
      marketId: code,
    });
    expect(audited).toMatchObject([{ action: 'notifications.email-sending.tested' }]);
    ownEmail = null;
    expect(await test()).toMatchObject({
      error: { code: 'notifications.mail-text-test-no-address' },
    });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['mail.transport-unconfigured', 'not-set-up'],
    ['mail.transport-refused', 'refused'],
    ['mail.transport-unreachable', 'not-reached'],
    ['mail.transport-timeout', 'unknown'],
    ['mail.recipient-blocked', 'blocked'],
  ] as const)('answers %s as %s', async (failed, outcome) => {
    failure = new MailSendError(failed);
    expect(await test()).toEqual(ok({ outcome }));
  });

  it('sends five tests an hour for one admin, and ten for the Market', async () => {
    for (let n = 0; n < 5; n += 1) expect((await test()).ok).toBe(true);
    expect(await test()).toMatchObject({ ok: false });
    for (let n = 0; n < 5; n += 1) expect((await test(by('admin', 0xae))).ok).toBe(true);
    expect(await test(by('admin', 0xaf))).toMatchObject({ ok: false });
    expect(sent).toHaveLength(10);
  });

  it('answers the mail adapter from the open blocks of the mail’s Market', async () => {
    const blocks = new NotificationsMailBlocks({ ...deps, hosted: { all: () => [market] } });
    const mail = {
      mail: 'notifications.order-confirmation',
      family: 'account',
      marketId: market.marketId,
      to: ADDRESS,
    } as const;
    expect(await blocks.stopping(mail)).toBeNull();
    open = [{ reason: 'bounce', lastEventAt: T0 }];
    expect(await blocks.stopping(mail)).toBe('bounce');
    const other = testMarketContext('XX', 'default');
    await expect(blocks.stopping({ ...mail, marketId: other.marketId })).rejects.toThrow();
  });

  it('purges in batches until nothing is left, bounces after 180 days and complaints after 730', async () => {
    const asked: string[][] = [];
    const left = [1000, 1000, 3];
    const purge = new PurgeMailBlocks(gate, {
      ...deps,
      blocks: {
        ...deps.blocks,
        purge: (_market, before, limit) => {
          asked.push([String(before.endedBefore), String(before.complaintsBefore), `${limit}`]);
          return Promise.resolve(left.shift() ?? 0);
        },
      },
    });
    expect(await purge.execute(testCallContext(market, 'system'), {})).toEqual(
      ok({ blocks: 2003 }),
    );
    expect(asked).toHaveLength(3);
    expect(asked[0]).toEqual(['2026-07-14T02:00:00Z', '2025-01-10T02:00:00Z', '1000']);
    expect(await purge.execute(admin, {})).toMatchObject({ error: { code: 'access.denied' } });
  });
});
