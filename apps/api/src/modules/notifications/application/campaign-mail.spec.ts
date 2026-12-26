import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  identifiedSender,
  MemoryMarketingMailSlots,
  NEVER_QUIET,
} from '../../../../test/support/marketing-mail-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { MailSendError, type MailMessage } from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { LegalFacade } from '../../legal';
import type { CampaignMail } from '../../marketing';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import { HmacUnsubscribeTokens } from '../infrastructure/hmac-unsubscribe-tokens';
import { NotificationsCampaignMailSender } from '../presentation/campaign-mail-sender';
import type { MarketingDependencies } from './marketing-mail-flow';
import { SendCampaignMailSample } from './use-cases/send-campaign-mail-sample.use-case';
import { SendCampaignMail } from './use-cases/send-campaign-mail.use-case';
import { ViewCampaignMailReadinessSystem } from './use-cases/view-campaign-mail-readiness-system.use-case';
import { ViewCampaignMailReadiness } from './use-cases/view-campaign-mail-readiness.use-case';

// How a campaign's email leaves, through the sender marketing gets: the consent of its kind and
// the limits hold, a buyer gets it in their language when it is written in it, and the sample goes
// to the calling admin only.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ALICE = id<'Account'>(0xa1);
const NOW = Temporal.Instant.from('2026-12-01T02:00:00Z');
const ADMIN_EMAIL = 'admin.private@staff.example';
const text = (word: string) => ({ subject: word, text: `${word}\n\nText.\n` });
const MAIL: CampaignMail = {
  kind: 'news',
  defaultLanguage: 'en',
  texts: { en: text('Hello'), fa: text('سلام') },
};

describe.each([['AU'], ['ZZ']] as const)('the mail of a campaign in market %s', (code) => {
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

  let sent: MailMessage[];
  let kinds: string[];
  let granted: boolean;
  let adminEmail: string | null;
  let language: string | null;
  let failure: Error | null;
  let deps: MarketingDependencies;

  beforeEach(() => {
    sent = [];
    kinds = [];
    granted = true;
    adminEmail = ADMIN_EMAIL;
    language = null;
    failure = null;
    const base = new ConfigNotificationsPolicy(markets);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      contacts: {
        latest: () =>
          Promise.resolve({ version: 1, email: 'help@market.example', changedAt: NOW } as never),
        append: () => Promise.resolve(true),
      },
      legal: {
        marketingEmailConsentOf: (_context: CallContext, _id: Id<'Account'>, kind: string) => {
          kinds.push(kind);
          return Promise.resolve(ok({ granted }));
        },
      } as unknown as LegalFacade,
      identity: {
        contactEmailOf: () => Promise.resolve(ok('alice.private@customer.example')),
        customerLanguageOf: () => Promise.resolve(ok(language)),
        ownAdminEmail: () => Promise.resolve(ok(adminEmail)),
      } as unknown as IdentityFacade,
      languages: {
        translationCatalogue: (_context: CallContext, code: string) =>
          Promise.resolve(code === 'fa' ? { messages: {} } : null),
      } as unknown as LanguagesFacade,
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message: MailMessage) => {
          if (failure !== null) return Promise.reject(failure);
          sent.push(message);
          return Promise.resolve();
        },
      },
      policy: Object.assign(Object.create(base) as ConfigNotificationsPolicy, {
        marketingQuietHours: () => NEVER_QUIET,
      }),
      tokens: new HmacUnsubscribeTokens(new Uint8Array(32).fill(3)),
      clock: new FixedClock(NOW),
      slots: new MemoryMarketingMailSlots(),
      sender: identifiedSender,
    };
  });
  const sender = () =>
    new NotificationsCampaignMailSender(
      new ViewCampaignMailReadiness(gate, deps),
      new ViewCampaignMailReadinessSystem(gate, deps),
      new SendCampaignMailSample(gate, deps),
      new SendCampaignMail(gate, deps),
    );
  const send = () => sender().send(system, MAIL, ALICE);

  it('asks the consent of its own kind, and mails nobody without it', async () => {
    granted = false;
    expect(await send()).toBe('no-consent');
    expect(kinds).toEqual(['news']);
    expect(sent).toEqual([]);
  });

  it('carries the topic, the footer and the unsubscribe, and keeps two a week', async () => {
    expect([await send(), await send(), await send()]).toEqual(['sent', 'sent', 'weekly-limit']);
    expect(sent[0]).toMatchObject({
      subject: 'Hello',
      family: 'marketing',
      marketingTopic: 'news',
    });
    expect(sent[0]!.text).toContain('Hello\n\nText.\n\n--\n');
    expect(sent[0]!.listUnsubscribe).toContain('token=');
    expect(sent[0]!.language).toBeUndefined();
  });

  it('uses the buyer’s language when the email is written in it, else the default one', async () => {
    language = 'fa';
    await send();
    expect(sent[0]).toMatchObject({ subject: 'سلام', language: 'fa' });
    expect(await sender().send(system, { ...MAIL, texts: { en: text('Hello') } }, ALICE)).toBe(
      'sent',
    );
    expect(sent[1]!.subject).toBe('Hello');
    expect(sent[1]!.language).toBeUndefined();
  });

  it.each([
    ['mail.transport-unconfigured', 'not-sent'],
    ['mail.transport-unreachable', 'not-sent'],
    ['mail.transport-refused', 'refused'],
    ['mail.transport-timeout', 'unknown'],
  ] as const)('answers %s as %s', async (code, outcome) => {
    failure = new MailSendError(code);
    expect(await send()).toBe(outcome);
  });

  it('is ready only with a named sender, and says when the hours are quiet', async () => {
    expect(await sender().readiness(admin, NOW)).toEqual({ senderReady: true, quiet: false });
    deps = {
      ...deps,
      sender: { isIdentified: () => Promise.resolve(false) },
      policy: Object.assign(Object.create(deps.policy) as ConfigNotificationsPolicy, {
        marketingQuietHours: () => null,
      }),
    };
    expect(await sender().readiness(system, NOW)).toEqual({ senderReady: false, quiet: true });
    expect(await send()).toBe('held');
  });

  it('sends a sample to the admin’s own address only, in every language, without a consent', async () => {
    granted = false;
    expect(await sender().sendSample(admin, MAIL)).toBe('sent');
    expect(sent.map(({ to, subject, language: used }) => [to, subject, used])).toEqual([
      [ADMIN_EMAIL, '[Test] Hello', undefined],
      [ADMIN_EMAIL, '[Test] سلام', 'fa'],
    ]);
    expect(sent[0]!.text).toContain('token=sample');
    expect(kinds).toEqual([]);
    adminEmail = null;
    expect(await sender().sendSample(admin, MAIL)).toBe('no-address');
    adminEmail = ADMIN_EMAIL;
    failure = new MailSendError('mail.transport-unreachable');
    expect(await sender().sendSample(admin, MAIL)).toBe('not-sent');
  });

  it('refuses a customer mail to an admin, and a sample to the system', async () => {
    expect(await sender().send(admin, MAIL, ALICE)).toBe('not-sent');
    expect(await sender().sendSample(system, MAIL)).toBe('not-sent');
    expect(sent).toEqual([]);
  });
});
