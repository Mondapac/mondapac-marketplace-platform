import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, PendingEvent } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import {
  TEST_LOCALE_CONFIG_DIRS,
  TEST_MARKETS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from '../../../../../test/support/test-config';
import { NO_EDITED_MAIL_TEXTS } from '../../../../../test/support/mail-texts';
import { translatedMails } from '../../../../../test/support/followed-texts';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { loadLocaleCatalogues } from '../../../../platform/i18n/locale-catalogues';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { AccountState } from '../../domain/account';
import { OneTimeLink } from '../../domain/one-time-link';
import type { PageLanguage } from '../../domain/page-language';
import { RandomLinkTokens } from '../../infrastructure/links/random-link-tokens';
import { CatalogueMailComposer } from '../../infrastructure/mail/mail-catalogue';
import { MarketConfigIdentityPolicy } from '../../infrastructure/market-config-identity-policy';
import { identityMailSubscriptions } from '../../presentation/subscribers/mail.subscriptions';
import type { ThrottleKeys } from '../ports/session-secrets';
import { RegisterCustomer } from './register-customer.use-case';
import { RequestCustomerVerification } from './request-customer-verification.use-case';
import { RequestPasswordReset } from './request-password-reset.use-case';
import { SendCreditConfirmationMail } from './send-credit-confirmation-mail.use-case';
import { SendEmailChangeRequestedMail } from './send-email-change-requested-mail.use-case';
import { SendEmailChangedMail } from './send-email-changed-mail.use-case';
import { SendEmailSignInCodeMail } from './send-email-sign-in-code-mail.use-case';
import { SendExistingAccountMail } from './send-existing-account-mail.use-case';
import { SendLinkMail } from './send-link-mail.use-case';
import { SendPasswordChangedMail } from './send-password-changed-mail.use-case';
import { StartEmailSignIn } from './start-email-sign-in.use-case';

// Email texts plan PR 1.4: whose language a customer's mail is in. A mail that a visitor asks for is in
// the language of the page, alike for an address with and without an account, and never in the one the
// account keeps: that would show that there is an account. Any other mail is in the account's language.

const START = Temporal.Instant.from('2026-10-08T10:00:00Z');
const PASSWORD = 'correct horse battery staple';
const EMAIL = 'Customer@Example.com';
const ORIGIN = '203.0.113.7';
const CUSTOMER = '0199cccc-0000-7000-8000-000000000001' as Id<'Account'>;
const LINK_ID = '0199cccc-0000-7000-8000-000000000002' as Id<'OneTimeLink'>;
const LINK = 'identity.one-time-link-requested';
const NOTICE = 'identity.sign-up-repeated';
const CODE = 'identity.email-sign-in-code-requested';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new MarketConfigIdentityPolicy(markets);
/** Persian and Arabic are published, with every text; no other language is. */
const composer = new CatalogueMailComposer(
  markets,
  loadLocaleCatalogues(TEST_LOCALE_CONFIG_DIRS),
  NO_EDITED_MAIL_TEXTS,
  {
    textsIn: (_context, language) =>
      Promise.resolve(['fa', 'ar'].includes(language) ? translatedMails(language) : null),
  },
);
const keys: ThrottleKeys = {
  account: (market, population, email) => Buffer.from(`${market.marketId}|${population}|${email}`),
  accountOrigin: (market, population, email, origin) =>
    Buffer.from(`${market.marketId}|${population}|${email}|${origin}`),
  origin: (market, origin) => Buffer.from(`${market.marketId}|${origin}`),
};
const emailCodes = {
  issueBrowserToken: () => ({ token: 'mc1_TOKEN', tokenHash: new Uint8Array(32).fill(9) }),
  browserTokenHashOf: () => null,
  mint: () => mint(),
} as never;
const mint = () => ({ code: '482913', codeHash: new Uint8Array(32).fill(7) });

let deliveries = 0;
function delivery(): EventDelivery {
  deliveries += 1;
  return {
    eventId: `0199dddd-0000-7000-8000-${String(deliveries).padStart(12, '0')}` as Id<'event'>,
    subscriber: 'identity.test-mail',
    attempt: 1,
  };
}

describe.each(TEST_MARKETS)('the language of the account mails in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const anonymous = testCallContext(market, 'anonymous', 'mail-language-0001');
  const system = testCallContext(market, 'system', 'mail-language-0002');
  let fakes: IdentityFakes;
  let clock: FixedClock;

  beforeEach(() => {
    fakes = new IdentityFakes();
    clock = new FixedClock(START);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  /** A customer who keeps Arabic in the profile, while the pages below are Persian. */
  const seed = (overrides: Partial<AccountState> = {}) =>
    fakes.seedAccount({
      id: CUSTOMER,
      marketId: market.marketId,
      population: 'customer',
      email: { typed: EMAIL, normalized: EMAIL.toLowerCase() },
      displayName: null,
      status: 'active',
      emailVerifiedAt: START.subtract({ hours: 48 }),
      existingAccountNoticeAt: null,
      signedUpAt: START.subtract({ hours: 48 }),
      createdAt: START.subtract({ hours: 48 }),
      version: 3,
      locale: 'ar',
      credential: { passwordHash: fakeHashOf(PASSWORD), changedAt: START },
      ...overrides,
    });

  function useCases() {
    const gate = createUseCaseGate(markets, null);
    const common = {
      unitOfWork: fakes.unitOfWork,
      accounts: fakes.accountRepository,
      links: fakes.linkRepository,
      throttles: fakes.throttleRepository,
      keys,
      outbox: fakes.outbox,
      policy,
      clock,
      ids: new SequenceIdGenerator(clock),
    };
    const mailDeps = {
      unitOfWork: fakes.unitOfWork,
      accounts: fakes.accountRepository,
      targets: policy,
      composer,
      transport: fakes.mailTransport,
      policy,
      clock,
    };
    return {
      register: new RegisterCustomer(gate, {
        ...common,
        hasher: fakes.hasher,
        commonPasswords: { isCommon: () => false },
        signUpSources: fakes.signUpSourceRepository,
      }),
      resend: new RequestCustomerVerification(gate, common),
      reset: new RequestPasswordReset(gate, common),
      startCode: new StartEmailSignIn(gate, {
        ...common,
        emailSignInCodes: fakes.emailSignInCodeRepository,
        emailCodes: emailCodes,
      }),
      sendLink: new SendLinkMail(gate, {
        ...mailDeps,
        links: fakes.linkRepository,
        linkTokens: new RandomLinkTokens(),
      }),
      sendNotice: new SendExistingAccountMail(gate, mailDeps),
      sendCode: new SendEmailSignInCodeMail(gate, {
        ...mailDeps,
        emailSignInCodes: fakes.emailSignInCodeRepository,
        emailCodes: emailCodes,
      }),
      sendPasswordChanged: new SendPasswordChangedMail(gate, mailDeps),
      sendChangeRequested: new SendEmailChangeRequestedMail(gate, mailDeps),
      sendChanged: new SendEmailChangedMail(gate, {
        ...mailDeps,
        emailChanges: {
          ...fakes.emailChangeStore,
          noticeOf: () =>
            Promise.resolve({
              previousEmail: EMAIL,
              newEmail: 'new@example.com',
            }),
        },
      }),
      sendCredit: new SendCreditConfirmationMail(gate, {
        ...mailDeps,
        policy: Object.assign(Object.create(policy) as typeof policy, {
          creditConfirmationPolicy: () => ({ code: policy.emailCodePolicy(market)! }) as never,
        }),
        creditConfirmations: {
          ...fakes.creditConfirmationRepository,
          findById: () =>
            Promise.resolve({
              accountId: CUSTOMER,
              mailed: false,
              createdAt: START,
              expiresAt: START.add({ minutes: 5 }),
            } as never),
          storeCode: () => Promise.resolve(true as never),
        },
        creditCodes: { mint } as never,
      }),
    };
  }

  /** Hands an event to the one subscription that takes it, as the dispatcher does. */
  async function deliver(event: PendingEvent): Promise<void> {
    const u = useCases();
    const unused = {} as never;
    const takers = identityMailSubscriptions(
      u.sendLink,
      u.sendNotice,
      unused,
      u.sendPasswordChanged,
      unused,
      unused,
      unused,
      unused,
      u.sendChangeRequested,
      u.sendChanged,
      u.sendCode,
      u.sendCredit,
      unused,
      unused,
    ).filter((taker) => taker.event.type === event.type);
    expect(takers).toHaveLength(1);
    await takers[0]!.handle(event as never, delivery(), system as never);
  }

  const ask = {
    'a sign-up': (language?: PageLanguage) =>
      useCases().register.execute(anonymous, {
        email: EMAIL,
        password: PASSWORD,
        origin: ORIGIN,
        ...(language === undefined ? {} : { language }),
      }),
    'a confirmation email': (language?: PageLanguage) =>
      useCases().resend.execute(anonymous, {
        email: EMAIL,
        origin: ORIGIN,
        ...(language === undefined ? {} : { language }),
      }),
    'a password reset': (language?: PageLanguage) =>
      useCases().reset.execute(anonymous, {
        population: 'customer',
        email: EMAIL,
        origin: ORIGIN,
        ...(language === undefined ? {} : { language }),
      }),
    'a sign-in code': (language?: PageLanguage) =>
      useCases().startCode.execute(anonymous, {
        email: EMAIL,
        source: 'other',
        origin: ORIGIN,
        browserToken: null,
        ...(language === undefined ? {} : { language }),
      }),
  } as const;
  const UNVERIFIED = { emailVerifiedAt: null };

  const mailTypes = () =>
    fakes.events.map(({ type }) => type).filter((type) => !type.includes('registered'));
  const lastMailEvent = () =>
    fakes.events.filter(({ type }) => [LINK, NOTICE, CODE].some((t) => type.startsWith(t))).at(-1)!;

  it.each([
    ['a sign-up', 'a new address', null, LINK],
    ['a sign-up', 'an unconfirmed account', UNVERIFIED, LINK],
    ['a sign-up', 'an account', {}, NOTICE],
    ['a confirmation email', 'an unconfirmed account', UNVERIFIED, LINK],
    ['a password reset', 'an account', {}, LINK],
    ['a sign-in code', 'a new address', null, CODE],
    ['a sign-in code', 'an account', {}, CODE],
  ] as const)(
    'writes the mail of %s for %s in the language of the page, not of the account',
    async (what, _who, account, type) => {
      if (account !== null) seed(account);
      expect((await ask[what]('fa')).ok).toBe(true);
      const event = lastMailEvent();
      expect(event).toMatchObject({ type: `${type}.v2`, payload: { language: 'fa' } });
      // One request, one mail: the event without a language is not there as well.
      expect(mailTypes()).not.toContain(`${type}.v1`);

      await deliver(event);
      expect(fakes.mails).toHaveLength(1);
      expect(fakes.mails[0]).toMatchObject({ language: 'fa' });
      expect(fakes.mails[0]!.subject).toMatch(/^\[fa\]/);
    },
  );

  it.each([
    ['a sign-up', null, LINK],
    ['a sign-up', {}, NOTICE],
    ['a confirmation email', UNVERIFIED, LINK],
    ['a password reset', {}, LINK],
    ['a sign-in code', null, CODE],
    ['a sign-in code', {}, CODE],
  ] as const)(
    "writes the mail of %s from a page without a language in the Market's, also for an account",
    async (what, account, type) => {
      if (account !== null) seed(account);
      expect((await ask[what]()).ok).toBe(true);
      const event = lastMailEvent();
      expect(event.type).toBe(`${type}.v1`);
      expect(event.payload).not.toHaveProperty('language');

      await deliver(event);
      expect(fakes.mails).toHaveLength(1);
      expect(fakes.mails[0]).not.toHaveProperty('language');
      expect(fakes.mails[0]!.subject).not.toMatch(/^\[/);
    },
  );

  it('answers alike in every language and never says whether there is an account', async () => {
    for (const what of Object.keys(ask) as (keyof typeof ask)[]) {
      fakes = new IdentityFakes();
      const unknown = await ask[what]('fa');
      fakes = new IdentityFakes();
      seed();
      const known = await ask[what]('fa');
      expect([what, known]).toEqual([what, unknown]);
    }
  });

  describe('a mail that no visitor asked for', () => {
    const about = { accountId: CUSTOMER, occurredAt: START, aggregateVersion: 4 };
    const senders = {
      'password changed': () =>
        useCases().sendPasswordChanged.execute(system, {
          delivery: delivery(),
          ...about,
          cause: 'change',
        }),
      'email change requested': () =>
        useCases().sendChangeRequested.execute(system, { delivery: delivery(), ...about }),
      'email changed': () =>
        useCases().sendChanged.execute(system, { delivery: delivery(), ...about }),
      'store credit code': () =>
        useCases().sendCredit.execute(system, {
          delivery: delivery(),
          codeId: CUSTOMER,
        }),
    } as const;
    const PENDING = {
      pendingEmail: { typed: 'new@example.com', normalized: 'new@example.com' },
      pendingEmailRequestedAt: START,
    };

    it('is in the language the account keeps: confirm the new email', async () => {
      seed(PENDING);
      const link = OneTimeLink.request({
        id: LINK_ID,
        marketId: market.marketId,
        accountId: CUSTOMER,
        purpose: 'confirm-email-change',
        now: START,
        notify: true,
      });
      await fakes.linkRepository.add(market, link);
      const event = link.pendingEvents[0]!;
      expect(event.type).toBe(`${LINK}.v1`);
      await deliver(event);
      expect(fakes.mails).toMatchObject([{ to: 'new@example.com', language: 'ar' }]);
      expect(fakes.mails[0]!.subject).toMatch(/^\[ar\]/);
    });

    it.each(Object.keys(senders) as (keyof typeof senders)[])(
      'is in the language the account keeps: %s',
      async (what) => {
        seed(PENDING);
        expect((await senders[what]()).ok).toBe(true);
        seed({ ...PENDING, locale: null });
        expect((await senders[what]()).ok).toBe(true);

        const [theirs, plain] = fakes.mails;
        expect(theirs).toMatchObject({ to: EMAIL, language: 'ar' });
        expect(theirs!.subject).toMatch(/^\[ar\]/);
        expect(plain).not.toHaveProperty('language');
        expect(plain!.subject).not.toMatch(/^\[/);
      },
    );
  });
});
