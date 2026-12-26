import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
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
import type { ContactEmailTarget, IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { EmailKind, LegalFacade } from '../../legal';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import { HmacUnsubscribeTokens } from '../infrastructure/hmac-unsubscribe-tokens';
import { sendMarketingMail, type MarketingDependencies } from './marketing-mail-flow';
import type { SupportContactRepository } from './ports/support-contact.repository';
import { PurgeMarketingMailSlots } from './use-cases/purge-marketing-mail-slots.use-case';
import { UnsubscribeMarketingEmail } from './use-cases/unsubscribe-marketing-email.use-case';
import { ViewUnsubscribeLink } from './use-cases/view-unsubscribe-link.use-case';

// The marketing mail rule and the one-click unsubscribe in memory on both Market fixtures: a mail
// goes only to a customer whose consent legal holds now; it names its sender and a contact and
// carries the unsubscribe link in its text and the RFC 8058 header; the link withdraws the consent
// with no sign-in, and a forged or foreign link changes nothing.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ALICE = id<'Account'>(0xa1);
const BOB = id<'Account'>(0xb2);
const T0 = Temporal.Instant.from('2026-12-01T02:00:00Z');
const ALICE_EMAIL = 'alice.private@customer.example';

/** legal in memory: the set of accounts that agreed, per Market. */
class FakeLegal implements LegalFacade {
  readonly granted = new Set<string>();
  readonly kinds: EmailKind[] = [];
  readonly calls: { method: string; actor: string }[] = [];
  marketingEmailConsentOf(context: CallContext, accountId: Id<'Account'>, kind: EmailKind) {
    this.kinds.push(kind);
    this.calls.push({ method: 'consent', actor: context.actor.kind });
    if (context.actor.kind !== 'system')
      return Promise.resolve(err({ code: 'access.denied' } as const));
    return Promise.resolve(
      ok({ granted: this.granted.has(`${context.market.marketId}|${accountId}`) }),
    );
  }
  marketingEmailAudience() {
    return Promise.resolve(ok({ accountIds: [], nextAfter: null }));
  }
  newMarketingEmailAgreements() {
    return Promise.resolve(err({ code: 'access.denied' } as const));
  }
  marketingPushConsentOf() {
    return Promise.resolve(ok({ granted: false }));
  }
  marketingPushAudience() {
    return Promise.resolve(ok({ accountIds: [], nextAfter: null }));
  }
  ownPushConsent() {
    return Promise.resolve(ok({ granted: false }));
  }
  setOwnPushConsent() {
    return Promise.resolve(ok({ granted: false }));
  }
  withdrawMarketingEmailByLink(context: CallContext, accountId: Id<'Account'>) {
    this.calls.push({ method: 'withdraw', actor: context.actor.kind });
    if (context.actor.kind !== 'anonymous')
      return Promise.resolve(err({ code: 'access.denied' } as const));
    return Promise.resolve(
      ok({ withdrawn: this.granted.delete(`${context.market.marketId}|${accountId}`) }),
    );
  }
}

describe.each([['AU'], ['ZZ']] as const)('marketing mail in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const anonymous = testCallContext(market, 'anonymous');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const base = new ConfigNotificationsPolicy(markets);
  const policy = Object.assign(Object.create(base) as ConfigNotificationsPolicy, {
    marketingQuietHours: () => NEVER_QUIET,
  });
  const tokens = new HmacUnsubscribeTokens(new Uint8Array(32).fill(3));

  let legal: FakeLegal;
  let sent: MailMessage[];
  let addresses: Map<string, string>;
  let stored: string | null;
  let deps: MarketingDependencies;
  let slots: MemoryMarketingMailSlots;
  let clock: FixedClock;

  beforeEach(() => {
    legal = new FakeLegal();
    sent = [];
    addresses = new Map([[ALICE, ALICE_EMAIL]]);
    stored = 'help@market.example';
    const contacts: SupportContactRepository = {
      latest: () =>
        Promise.resolve(stored === null ? null : { version: 1, email: stored, changedAt: null! }),
      append: () => Promise.resolve(true),
    };
    slots = new MemoryMarketingMailSlots();
    clock = new FixedClock(T0);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      contacts,
      legal,
      identity: {
        contactEmailOf: (_context: CallContext, target: ContactEmailTarget) =>
          Promise.resolve(
            ok(target.kind === 'customer' ? (addresses.get(target.accountId) ?? null) : null),
          ),
      } as unknown as IdentityFacade,
      languages: {
        translationCatalogue: () => Promise.resolve(null),
      } as unknown as LanguagesFacade,
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message: MailMessage) => {
          sent.push(message);
          return Promise.resolve();
        },
      },
      policy,
      tokens,
      clock,
      slots,
      sender: identifiedSender,
    };
  });

  const mail = (accountId: Id<'Account'> = ALICE) => ({
    mail: 'notifications.campaign-email' as const,
    kind: 'news' as const,
    accountId,
    subject: 'New this week',
    text: 'Fresh dates are back in stock.\n\n',
  });

  it('sends nothing to a customer who never agreed', async () => {
    expect(await sendMarketingMail(deps, system, mail())).toBe('no-consent');
    expect(sent).toEqual([]);
  });

  it('sends with the sender, a contact and the unsubscribe link in the text and the header', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    expect(await sendMarketingMail(deps, system, mail())).toBe('sent');
    expect(sent).toHaveLength(1);
    const [message] = sent;
    const token = tokens.issue(market, ALICE);
    const settings = markets.get(market.marketId).notifications!;
    // The consent asked for is the one of this mail's kind.
    expect(legal.kinds).toEqual(['news']);
    expect(message).toMatchObject({
      to: ALICE_EMAIL,
      from: policy.mailSender(market),
      subject: 'New this week',
      listUnsubscribe: `${settings.oneClickUnsubscribeUrl}?token=${token}`,
    });
    expect(message!.text).toContain('Fresh dates are back in stock.\n\n--\n');
    expect(message!.text).toContain(`from ${policy.mailSender(market).name}.`);
    expect(message!.text).toContain(`${settings.unsubscribePage}?token=${token}`);
    expect(message!.text).toContain('Contact us: help@market.example');
    expect(message!.text).not.toMatch(/\{\w+\}/);
  });

  it('skips a Market without a contact, and an account without a usable address', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    legal.granted.add(`${code}|${BOB}`);
    expect(await sendMarketingMail(deps, system, mail(BOB))).toBe('no-address');
    stored = null;
    const fallback = markets.get(market.marketId).notifications?.supportEmail;
    expect(await sendMarketingMail(deps, system, mail())).toBe(
      fallback === undefined ? 'contact-unconfigured' : 'sent',
    );
  });

  it('skips a Market without unsubscribe pages', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const bare = {
      ...deps,
      policy: Object.assign(Object.create(policy) as ConfigNotificationsPolicy, {
        unsubscribeUrls: () => null,
      }),
    };
    expect(await sendMarketingMail(bare, system, mail())).toBe('unsubscribe-unconfigured');
    expect(sent).toEqual([]);
  });

  it('throws a transport failure back to the caller, and refuses a non-system caller', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const failing = {
      ...deps,
      transport: { send: () => Promise.reject(new MailSendError('mail.transport-refused')) },
    };
    await expect(sendMarketingMail(failing, system, mail())).rejects.toBeInstanceOf(MailSendError);
    await expect(sendMarketingMail(deps, anonymous, mail())).rejects.toThrow(
      'the consent could not be read',
    );
  });

  it('sends one customer two mails in seven days, of any kind, and other customers their own', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    legal.granted.add(`${code}|${BOB}`);
    addresses.set(BOB, 'bob.private@customer.example');
    const send = (accountId: Id<'Account'>, kind: EmailKind) =>
      sendMarketingMail(deps, system, { ...mail(accountId), kind });
    expect(await send(ALICE, 'news')).toBe('sent');
    clock.set(T0.add({ hours: 24 }));
    expect(await send(ALICE, 'cart-reminders')).toBe('sent');
    clock.set(T0.add({ hours: 48 }));
    expect(await send(ALICE, 'review-requests')).toBe('weekly-limit');
    expect(await send(BOB, 'offers')).toBe('sent');
    clock.set(T0.add({ hours: 7 * 24 }));
    expect(await send(ALICE, 'offers')).toBe('sent');
    expect(sent).toHaveLength(4);
  });

  it('gives the last slot of the week to one of two jobs that mail at once', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const key = MemoryMarketingMailSlots.key(market, ALICE);
    slots.rows.set(key, { previous: null, latest: T0.subtract({ hours: 2 }), version: 1 });
    // Another job takes the second mail between this one's read and its write.
    slots.beforeWrite = () =>
      slots.rows.set(key, {
        previous: T0.subtract({ hours: 2 }),
        latest: T0.subtract({ minutes: 1 }),
        version: 2,
      });
    expect(await sendMarketingMail(deps, system, mail())).toBe('weekly-limit');
    expect(sent).toEqual([]);
  });

  it('gives the slot back when the mail surely did not leave, and keeps it after a timeout', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const failing = (error: Error) =>
      sendMarketingMail(
        { ...deps, transport: { send: () => Promise.reject(error) } },
        system,
        mail(),
      );
    for (const failure of [
      'mail.transport-unconfigured',
      'mail.transport-unreachable',
      'mail.transport-refused',
    ] as const) {
      await expect(failing(new MailSendError(failure))).rejects.toMatchObject({ code: failure });
      expect(slots.rows.size).toBe(0);
    }
    await expect(failing(new MailSendError('mail.transport-timeout'))).rejects.toThrow();
    await expect(failing(new Error('unknown'))).rejects.toThrow();
    expect(await sendMarketingMail(deps, system, mail())).toBe('weekly-limit');
  });

  it('keeps the send’s own error when the slot cannot be given back', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const broken = {
      ...deps,
      transport: { send: () => Promise.reject(new MailSendError('mail.transport-refused')) },
    };
    slots.remove = () => Promise.reject(new Error(`no row of ${ALICE}`));
    await expect(sendMarketingMail(broken, system, mail())).rejects.toBeInstanceOf(MailSendError);
    expect(JSON.stringify(warn.mock.calls)).toContain('give-back-failed');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ALICE);
    warn.mockRestore();
  });

  it('sends none in the Market’s quiet hours, none in a Market without them, and none from an unnamed sender', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const quiet = base.marketingQuietHours(market)!;
    const local = (time: string) =>
      Temporal.PlainDate.from('2026-12-01')
        .toPlainDateTime(Temporal.PlainTime.from(time))
        .toZonedDateTime(base.marketTimezone(market))
        .toInstant();
    const real = { ...deps, policy: base };
    clock.set(local(quiet.from));
    expect(await sendMarketingMail(real, system, mail())).toBe('quiet-hours');
    clock.set(local(quiet.until).subtract({ seconds: 1 }));
    expect(await sendMarketingMail(real, system, mail())).toBe('quiet-hours');
    clock.set(local(quiet.until));
    const none = Object.assign(Object.create(base) as ConfigNotificationsPolicy, {
      marketingQuietHours: () => null,
    });
    expect(await sendMarketingMail({ ...deps, policy: none }, system, mail())).toBe('quiet-hours');
    const unnamed = { ...real, sender: { isIdentified: () => Promise.resolve(false) } };
    expect(await sendMarketingMail(unnamed, system, mail())).toBe('sender-unconfigured');
    expect(slots.rows.size).toBe(0);
    expect(await sendMarketingMail(real, system, mail())).toBe('sent');
  });

  it('asks the clock again right before the send', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    let asked = 0;
    const closing = Object.assign(Object.create(policy) as ConfigNotificationsPolicy, {
      marketingQuietHours: () => ((asked += 1) === 1 ? NEVER_QUIET : null),
    });
    expect(await sendMarketingMail({ ...deps, policy: closing }, system, mail())).toBe(
      'quiet-hours',
    );
    expect(slots.rows.size).toBe(0);
  });

  it('deletes slots 30 days after the last mail, for the system actor only', async () => {
    const purge = new PurgeMarketingMailSlots(gate, {
      unitOfWork: new FakeUnitOfWork(),
      slots,
      clock,
    });
    const key = (account: string) => MemoryMarketingMailSlots.key(market, account);
    const row = (age: number) => ({
      previous: null,
      latest: T0.subtract({ hours: age }),
      version: 1,
    });
    slots.rows.set(key(ALICE), row(30 * 24 + 1));
    slots.rows.set(key(BOB), row(30 * 24 - 1));
    expect(await purge.execute(anonymous, {})).toMatchObject({ ok: false });
    expect(await purge.execute(system, {})).toEqual(ok({ slots: 1 }));
    expect([...slots.rows.keys()]).toEqual([key(BOB)]);
  });

  it('unsubscribes with the link, once, with no sign-in; the check changes nothing', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const view = new ViewUnsubscribeLink(gate, deps);
    const unsubscribe = new UnsubscribeMarketingEmail(gate, deps);
    const token = tokens.issue(market, ALICE);

    expect(await view.execute(anonymous, { token })).toEqual({ ok: true, value: { valid: true } });
    expect(legal.granted.size).toBe(1);
    expect(await unsubscribe.execute(anonymous, { token })).toEqual({
      ok: true,
      value: { unsubscribed: true },
    });
    expect(legal.granted.size).toBe(0);
    expect(await unsubscribe.execute(anonymous, { token })).toEqual({
      ok: true,
      value: { unsubscribed: true },
    });
    expect(await sendMarketingMail(deps, system, mail())).toBe('no-consent');
  });

  it('refuses a forged link and a link of another Market', async () => {
    legal.granted.add(`${code}|${ALICE}`);
    const unsubscribe = new UnsubscribeMarketingEmail(gate, deps);
    const view = new ViewUnsubscribeLink(gate, deps);
    const otherMarket = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    for (const token of [
      tokens.issue(otherMarket, ALICE),
      `u1.${ALICE}.${'A'.repeat(43)}`,
      undefined,
    ]) {
      const refused = { ok: false, error: { code: 'notifications.unsubscribe-link-invalid' } };
      expect(await view.execute(anonymous, { token })).toEqual(refused);
      expect(await unsubscribe.execute(anonymous, { token })).toEqual(refused);
    }
    expect(legal.granted.size).toBe(1);
    expect(legal.calls.filter((call) => call.method === 'withdraw')).toEqual([]);
  });
});
