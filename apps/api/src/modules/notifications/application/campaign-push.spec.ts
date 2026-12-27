import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryCustomerPushDevices } from '../../../../test/support/customer-push-fakes';
import {
  marketingRules,
  MemoryMarketingMailSlots,
} from '../../../../test/support/marketing-mail-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { MailSendError, type MailMessage } from '../../../platform/mail/mail-transport';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CustomerPushSession, IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { CampaignPush } from '../../marketing';
import type { CampaignPushMessage, PushDelivery, PushOutcome } from '../domain/push-device';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import { NotificationsCampaignPushSender } from '../presentation/campaign-push-sender';
import type { CampaignPushDependencies } from './campaign-push-flow';
import { ReadCustomersWithPushDevices } from './use-cases/read-customers-with-push-devices.use-case';
import { SendCampaignPushSample } from './use-cases/send-campaign-push-sample.use-case';
import { SendCampaignPush } from './use-cases/send-campaign-push.use-case';
import { ViewCampaignPushReadinessSystem } from './use-cases/view-campaign-push-readiness-system.use-case';
import { ViewCampaignPushReadiness } from './use-cases/view-campaign-push-readiness.use-case';

// How a campaign's notification leaves, through the sender marketing gets: only with the consent to
// notifications, only to a device nobody signed out of, never in quiet hours, and as one of the two
// marketing messages a week that mail counts too.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ALICE = id<'Account'>(0xa1);
const BOB = id<'Account'>(0xb2);
const NOW = Temporal.Instant.from('2026-12-01T02:00:00Z');
const PUSH: CampaignPush = {
  id: id<'CampaignEmail'>(0xe1),
  kind: 'news',
  defaultLanguage: 'en',
  texts: { en: { title: 'Hello', body: 'Text.' }, fa: { title: 'سلام', body: 'متن.' } },
  path: '/go/hello',
  expiresAt: NOW.add({ hours: 24 * 9 }),
};

describe.each(TEST_MARKETS)('the notification of a campaign in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id<'Account'>(0xad),
      sessionId: id<'Session'>(0xf1),
      sellerId: null,
    }),
  );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let devices: MemoryCustomerPushDevices;
  let slots: MemoryMarketingMailSlots;
  let clock: FixedClock;
  let sent: { to: string; message: CampaignPushMessage; delivery: PushDelivery }[];
  let mails: MailMessage[];
  let kinds: string[];
  let granted: boolean;
  let signedOut: Set<string>;
  let answers: Record<string, PushOutcome>;
  let language: string | null;
  let publicKey: string | null;
  let enabled: boolean;
  /** How many times the legal answer is still there; then an admin has withdrawn it. */
  let answersLeft: number;
  let quiet: { from: string; until: string } | null;
  let adminEmail: string | null;
  let logged: unknown[];
  let deps: CampaignPushDependencies;

  const device = (n: number, accountId = ALICE, renewedAt = NOW) =>
    devices.add(
      market,
      {
        id: id<'CustomerPushDevice'>(n),
        accountId,
        sessionId: id<'Session'>(n),
        sealed: `phone-${n}`,
        device: null,
        createdAt: renewedAt,
        renewedAt,
      },
      new Uint8Array([n]),
    );

  beforeEach(async () => {
    devices = new MemoryCustomerPushDevices();
    slots = new MemoryMarketingMailSlots();
    clock = new FixedClock(NOW);
    sent = [];
    mails = [];
    kinds = [];
    granted = true;
    signedOut = new Set();
    answers = {};
    language = null;
    publicKey = 'key';
    enabled = true;
    answersLeft = Number.POSITIVE_INFINITY;
    adminEmail = 'admin.private@staff.example';
    logged = [];
    // The Market's own window, moved so that it begins in three hours.
    const local = NOW.toZonedDateTimeISO(markets.get(market.marketId).timezone).toPlainTime();
    quiet = {
      from: local.add({ hours: 3 }).toString({ smallestUnit: 'minute' }),
      until: local.subtract({ hours: 1 }).toString({ smallestUnit: 'minute' }),
    };
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...[line]: unknown[]) => {
        logged.push(line);
      });
    }
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      customerDevices: devices,
      slots,
      clock,
      legal: {
        marketingPushConsentOf: (_context, _accountId, kind) => {
          kinds.push(kind);
          return Promise.resolve(ok({ granted }));
        },
      },
      identity: {
        customerPushSessions: (_context: CallContext, asked: readonly CustomerPushSession[]) =>
          Promise.resolve(
            ok(new Set(asked.map((one) => one.sessionId).filter((one) => !signedOut.has(one)))),
          ),
        customerLanguageOf: () => Promise.resolve(ok(language)),
        ownAdminEmail: () => Promise.resolve(ok(adminEmail)),
      } as unknown as IdentityFacade,
      languages: {
        translationCatalogue: () => Promise.resolve({ messages: {} }),
      } as unknown as LanguagesFacade,
      sealer: {
        open: (_market, _accountId, sealed) =>
          Promise.resolve(
            sealed === 'lost' ? null : { endpoint: sealed, p256dh: 'secret', auth: 'secret' },
          ),
      },
      push: {
        get publicKey() {
          return publicKey;
        },
        send: ({ endpoint }, message, delivery) => {
          sent.push({ to: endpoint, message: message as CampaignPushMessage, delivery: delivery! });
          return Promise.resolve(answers[endpoint] ?? 'sent');
        },
      },
      mail: {
        send: (message) => {
          mails.push(message);
          return Promise.resolve();
        },
      },
      policy: Object.assign(
        Object.create(new ConfigNotificationsPolicy(markets)) as ConfigNotificationsPolicy,
        {
          customerPushEnabled: () => Promise.resolve(answersLeft-- > 0 && enabled),
        },
      ),
      rules: marketingRules(() => quiet),
    };
    await device(1);
  });
  afterEach(() => jest.restoreAllMocks());

  const sender = () =>
    new NotificationsCampaignPushSender(
      new ViewCampaignPushReadiness(gate, deps),
      new ViewCampaignPushReadinessSystem(gate, deps),
      new ReadCustomersWithPushDevices(gate, deps),
      new SendCampaignPushSample(gate, deps),
      new SendCampaignPush(gate, deps),
    );
  const send = () => sender().send(system, PUSH, ALICE);
  const kept = () => devices.rows.map((row) => row.device.sealed);

  it('asks the consent to notifications for its kind, and sends nothing without it', async () => {
    granted = false;
    expect(await send()).toBe('no-consent');
    expect(kinds).toEqual(['news']);
    expect(sent).toEqual([]);
  });

  it('sends nothing to a customer who says stop while it is being prepared', async () => {
    const open = deps.sealer;
    const sealer: CampaignPushDependencies['sealer'] = {
      open: (...asked) => {
        granted = false;
        return open.open(...asked);
      },
    };
    deps = { ...deps, sealer };
    expect(await send()).toBe('no-consent');
    expect([sent, slots.rows.size]).toEqual([[], 0]);
  });

  it('waits when the legal answer is withdrawn during the send', async () => {
    answersLeft = 1;
    expect(await send()).toBe('held');
    expect([sent, slots.rows.size]).toEqual([[], 0]);
  });

  it('is never kept into the quiet hours when they begin during the send', async () => {
    clock.advance(
      Temporal.Duration.from({ hours: 2, minutes: 59, seconds: 58, milliseconds: 500 }),
    );
    slots.beforeWrite = () => clock.advance(Temporal.Duration.from({ seconds: 3 }));
    expect(await send()).toBe('sent');
    expect(sent[0]!.delivery.ttlSeconds).toBeLessThanOrEqual(1);
  });

  it('goes to every device of the customer, as one message of the week', async () => {
    await device(2);
    await device(3, BOB);
    expect([await send(), await send(), await send()]).toEqual(['sent', 'sent', 'weekly-limit']);
    expect(sent.map(({ to }) => to).sort()).toEqual(['phone-1', 'phone-1', 'phone-2', 'phone-2']);
    expect(sent[0]).toEqual({
      to: expect.any(String) as string,
      message: {
        v: 1,
        kind: 'campaign',
        title: 'Hello',
        body: 'Text.',
        path: '/go/hello',
        language: 'en',
      },
      // Three hours are left before the quiet ones.
      delivery: { ttlSeconds: 3 * 3600, topic: PUSH.id.replaceAll('-', ''), urgency: 'normal' },
    });
  });

  it('shares the two a week with marketing mail', async () => {
    slots.rows.set(MemoryMarketingMailSlots.key(market, ALICE), {
      previous: NOW.subtract({ hours: 48 }),
      latest: NOW.subtract({ hours: 24 }),
      version: 1,
    });
    expect(await send()).toBe('weekly-limit');
    expect(sent).toEqual([]);
  });

  it('is not kept past the end of its campaign', async () => {
    const push = { ...PUSH, expiresAt: NOW.add({ minutes: 10 }) };
    await sender().send(system, push, ALICE);
    expect(sent[0]!.delivery.ttlSeconds).toBe(600);
  });

  it('uses the buyer’s language when it is written in it, else the default one', async () => {
    language = 'fa';
    await send();
    expect(sent[0]!.message).toMatchObject({ title: 'سلام', language: 'fa' });
    await sender().send(system, { ...PUSH, texts: { en: PUSH.texts.en! } }, ALICE);
    expect(sent[1]!.message).toMatchObject({ title: 'Hello', language: 'en' });
  });

  it('never reaches a device that was signed out or cannot be read, and forgets it', async () => {
    await device(2);
    devices.rows[1]!.device = { ...devices.rows[1]!.device, sealed: 'lost' };
    signedOut.add(id(1));
    expect(await send()).toBe('no-address');
    expect(sent).toEqual([]);
    expect(kept()).toEqual([]);
    expect(slots.rows.size).toBe(0);
  });

  it('waits, and forgets nothing, while the sessions cannot be read', async () => {
    deps = {
      ...deps,
      identity: Object.assign(Object.create(deps.identity) as IdentityFacade, {
        customerPushSessions: () => Promise.resolve(err({ code: 'access.unavailable' })),
      }),
    };
    expect(await send()).toBe('held');
    expect([sent, kept(), slots.rows.size]).toEqual([[], ['phone-1'], 0]);
  });

  it('waits while the consent cannot be read', async () => {
    const legal = {
      marketingPushConsentOf: () => Promise.resolve(err({ code: 'access.unavailable' as const })),
    };
    deps = { ...deps, legal };
    expect(await send()).toBe('held');
    expect([sent, slots.rows.size]).toEqual([[], 0]);
  });

  it('does not reach a device the site was not opened on for 90 days', async () => {
    devices.rows = [];
    await device(4, ALICE, NOW.subtract({ hours: 91 * 24 }));
    await device(5, BOB);
    expect(await send()).toBe('no-address');
    expect(await sender().reachable(system, [ALICE, BOB])).toEqual(new Set([BOB]));
    expect(await sender().reachable(admin, [BOB])).toBeNull();
  });

  it.each([
    [['sent', 'gone'], 'sent', 1, ['phone-1']],
    [['failed', 'refused'], 'unknown', 1, ['phone-1', 'phone-2']],
    [['refused', 'gone'], 'refused', 0, ['phone-1']],
    [['gone', 'gone'], 'no-address', 0, []],
  ] as const)('answers %j as %s', async ([one, two], outcome, used, left) => {
    await device(2);
    answers = { 'phone-1': one, 'phone-2': two };
    expect(await send()).toBe(outcome);
    // Used up only when a device got it, or may have.
    expect(slots.rows.size).toBe(used);
    expect(kept()).toEqual(left);
  });

  it('waits in quiet hours, without a key and while the Market has it off', async () => {
    expect(await sender().readiness(admin, NOW)).toEqual({ senderReady: true, quiet: false });
    quiet = null;
    expect(await sender().readiness(system, NOW)).toEqual({ senderReady: true, quiet: true });
    expect(await send()).toBe('held');
    quiet = { from: '00:00', until: '00:00' };
    enabled = false;
    expect(await send()).toBe('held');
    enabled = true;
    publicKey = null;
    expect(await sender().readiness(system, NOW)).toEqual({ senderReady: false, quiet: false });
    expect(await send()).toBe('held');
    expect([sent, slots.rows.size]).toEqual([[], 0]);
  });

  it('emails a sample in every language to the admin’s own address only', async () => {
    granted = false;
    const page = 'https://shop.example/go/hello';
    expect(await sender().sendSample(admin, PUSH, page)).toBe('sent');
    expect(mails.map(({ to, family, subject }) => [to, family, subject])).toEqual([
      [adminEmail, 'account', '[Test] Phone notification: Hello'],
      [adminEmail, 'account', '[Test] Phone notification: سلام'],
    ]);
    expect(mails[0]!.text).toContain(`Title: Hello\nText: Text.\n\nOpen the page: ${page}\n`);
    expect([sent, slots.rows.size]).toEqual([[], 0]);
    adminEmail = null;
    expect(await sender().sendSample(admin, PUSH, page)).toBe('no-address');
    adminEmail = 'admin.private@staff.example';
    const failure = new MailSendError('mail.transport-unreachable');
    deps = { ...deps, mail: { send: () => Promise.reject(failure) } };
    expect(await sender().sendSample(admin, PUSH, page)).toBe('not-sent');
  });

  it('refuses a send by an admin and a sample by the system', async () => {
    expect(await sender().send(admin, PUSH, ALICE)).toBe('not-sent');
    expect(await sender().sendSample(system, PUSH, 'https://shop.example/go/x')).toBe('not-sent');
    expect([sent, mails]).toEqual([[], []]);
  });

  it('logs no text, address or account', async () => {
    answers = { 'phone-1': 'gone' };
    await send();
    const text = JSON.stringify(logged);
    for (const secret of ['Hello', 'phone-1', 'secret', ALICE]) expect(text).not.toContain(secret);
  });
});
