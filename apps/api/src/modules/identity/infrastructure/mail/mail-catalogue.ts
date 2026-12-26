import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LocaleCatalogues } from '../../../../platform/i18n/locale-catalogues';
import { registeredMailId } from '../../../../platform/mail/texts/mail-registry';
import type { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { marketIntlLocale } from '../../../../platform/market-config/market-config';
import {
  identityMailFamily,
  type ComposedMail,
  type IdentityMail,
  type IdentityMailComposer,
} from '../../application/ports/identity-mails';

/** Every key the `identity` catalogue of a Market's default locale must hold. */
export const MAIL_KEYS = [
  'identity.mail.confirm-email.customer.subject',
  'identity.mail.confirm-email.customer.heading',
  'identity.mail.confirm-email.customer.body',
  'identity.mail.confirm-email.customer.action',
  'identity.mail.existing-account.customer.subject',
  'identity.mail.existing-account.customer.heading',
  'identity.mail.existing-account.customer.body',
  'identity.mail.existing-account.customer.action',
  'identity.mail.confirm-email.seller.subject',
  'identity.mail.confirm-email.seller.heading',
  'identity.mail.confirm-email.seller.body',
  'identity.mail.confirm-email.seller.action',
  'identity.mail.existing-account.seller.subject',
  'identity.mail.existing-account.seller.heading',
  'identity.mail.existing-account.seller.body',
  'identity.mail.existing-account.seller.action',
  'identity.mail.welcome.seller.subject',
  'identity.mail.welcome.seller.heading',
  'identity.mail.welcome.seller.body',
  'identity.mail.welcome.seller.body.no-approval',
  'identity.mail.welcome.seller.action',
  'identity.mail.welcome.seller.action.no-approval',
  'identity.mail.reset-password.customer.subject',
  'identity.mail.reset-password.customer.heading',
  'identity.mail.reset-password.customer.body',
  'identity.mail.reset-password.customer.action',
  'identity.mail.reset-password.seller.subject',
  'identity.mail.reset-password.seller.heading',
  'identity.mail.reset-password.seller.body',
  'identity.mail.reset-password.seller.action',
  'identity.mail.password-changed.customer.subject',
  'identity.mail.password-changed.customer.heading',
  'identity.mail.password-changed.customer.body',
  'identity.mail.password-changed.seller.subject',
  'identity.mail.password-changed.seller.heading',
  'identity.mail.password-changed.seller.body',
  'identity.mail.reviewer-notice.admin.subject',
  'identity.mail.reviewer-notice.admin.heading',
  'identity.mail.reviewer-notice.admin.body',
  'identity.mail.reviewer-notice.admin.action',
  'identity.mail.reset-password.admin.subject',
  'identity.mail.reset-password.admin.heading',
  'identity.mail.reset-password.admin.body',
  'identity.mail.reset-password.admin.action',
  'identity.mail.password-changed.admin.subject',
  'identity.mail.password-changed.admin.heading',
  'identity.mail.password-changed.admin.body',
  'identity.mail.other-sessions-signed-out.admin.subject',
  'identity.mail.other-sessions-signed-out.admin.heading',
  'identity.mail.other-sessions-signed-out.admin.body',
  'identity.mail.other-sessions-signed-out.seller.subject',
  'identity.mail.other-sessions-signed-out.seller.heading',
  'identity.mail.other-sessions-signed-out.seller.body',
  'identity.mail.enrol-second-factor.admin.subject',
  'identity.mail.enrol-second-factor.admin.heading',
  'identity.mail.enrol-second-factor.admin.body',
  'identity.mail.enrol-second-factor.admin.action',
  'identity.mail.invitation.admin.subject',
  'identity.mail.invitation.admin.heading',
  'identity.mail.invitation.admin.body',
  'identity.mail.invitation.admin.action',
  'identity.mail.second-factor-changed.admin.subject',
  'identity.mail.second-factor-changed.admin.heading',
  'identity.mail.second-factor-changed.admin.body.replaced',
  'identity.mail.second-factor-changed.admin.body.reset',
  'identity.mail.second-factor-changed.admin.body.locked',
  'identity.mail.second-factor-changed.seller.subject',
  'identity.mail.second-factor-changed.seller.heading',
  'identity.mail.second-factor-changed.seller.body.replaced',
  'identity.mail.second-factor-changed.seller.body.reset',
  'identity.mail.second-factor-changed.seller.body.locked',
  'identity.mail.confirm-second-factor-reset.seller.subject',
  'identity.mail.confirm-second-factor-reset.seller.heading',
  'identity.mail.confirm-second-factor-reset.seller.body',
  'identity.mail.confirm-second-factor-reset.seller.action',
  'identity.mail.invitation.seller.subject',
  'identity.mail.invitation.seller.heading',
  'identity.mail.invitation.seller.body',
  'identity.mail.invitation.seller.action',
  'identity.mail.invitation.agent.subject',
  'identity.mail.invitation.agent.heading',
  'identity.mail.invitation.agent.body',
  'identity.mail.invitation.agent.action',
  'identity.mail.staff-invitation.seller.subject',
  'identity.mail.staff-invitation.seller.heading',
  'identity.mail.staff-invitation.seller.body',
  'identity.mail.staff-invitation.seller.action',
  'identity.mail.seller-approved.seller.subject',
  'identity.mail.seller-approved.seller.heading',
  'identity.mail.seller-approved.seller.body',
  'identity.mail.seller-approved.seller.body.product',
  'identity.mail.seller-approved.seller.body.bank',
  'identity.mail.seller-approved.seller.body.pickup',
  'identity.mail.seller-approved.seller.body.offers',
  'identity.mail.seller-approved.seller.action',
  'identity.mail.seller-rejected.seller.subject',
  'identity.mail.seller-rejected.seller.heading',
  'identity.mail.seller-rejected.seller.body',
  'identity.mail.seller-rejected.seller.action',
  'identity.mail.seller-suspended.seller.subject',
  'identity.mail.seller-suspended.seller.heading',
  'identity.mail.seller-suspended.seller.body',
  'identity.mail.seller-reinstated.seller.subject',
  'identity.mail.seller-reinstated.seller.heading',
  'identity.mail.seller-reinstated.seller.body',
  'identity.mail.seller-reinstated.seller.action',
  'identity.mail.confirm-email-change.customer.subject',
  'identity.mail.confirm-email-change.customer.heading',
  'identity.mail.confirm-email-change.customer.body',
  'identity.mail.confirm-email-change.customer.action',
  'identity.mail.email-change-requested.customer.subject',
  'identity.mail.email-change-requested.customer.heading',
  'identity.mail.email-change-requested.customer.body',
  'identity.mail.email-changed.customer.subject',
  'identity.mail.email-changed.customer.heading',
  'identity.mail.email-changed.customer.body',
  'identity.mail.sign-in-code.customer.subject',
  'identity.mail.sign-in-code.customer.heading',
  'identity.mail.sign-in-code.customer.body',
  'identity.mail.sign-in-code.customer.details',
  'identity.mail.seller-sign-up-code.seller.subject',
  'identity.mail.seller-sign-up-code.seller.heading',
  'identity.mail.seller-sign-up-code.seller.body',
  'identity.mail.seller-sign-up-code.seller.details',
  'identity.mail.credit-confirmation-code.customer.subject',
  'identity.mail.credit-confirmation-code.customer.heading',
  'identity.mail.credit-confirmation-code.customer.body',
  'identity.mail.credit-confirmation-code.customer.details',
  'identity.mail.common.contact-support',
  'identity.mail.common.credit-locked',
  'identity.mail.common.account-line.customer',
  'identity.mail.common.account-line.seller',
  'identity.mail.common.account-line.admin',
  'identity.mail.common.account-line.agent',
  'identity.mail.common.ignore',
  'identity.mail.common.not-you',
  'identity.mail.common.footer',
] as const;
export type MailKey = (typeof MAIL_KEYS)[number];
export type MailCatalogue = Readonly<Record<MailKey, string>>;

/** A hosted Market whose default locale lacks a mail text: refused at boot. */
export class MissingMailCatalogueError extends Error {
  override readonly name = 'MissingMailCatalogueError';
  constructor(marketId: string, locale: string, missing: readonly string[]) {
    super(
      `identity's ${locale} catalogue, the default locale of Market ${marketId}, lacks ` +
        `${missing.join(', ')}`,
    );
  }
}

/**
 * A hosted Market's catalogue that puts the reason of a decision in a mail subject: refused at
 * boot (`ux.md` 3.4: subjects carry no personal data and no reason text; Hassan L2 on PR #204),
 * so a bad locale file never reaches a handler that would retry it.
 */
export class ReasonInSubjectError extends Error {
  override readonly name = 'ReasonInSubjectError';
  constructor(marketId: string, locale: string, keys: readonly string[]) {
    super(
      `identity's ${locale} catalogue, the default locale of Market ${marketId}, puts {reason} ` +
        `in ${keys.join(', ')}: a subject never holds the reason`,
    );
  }
}

const PLACEHOLDER = /\{([a-z]+)\}/g;

/** The result mails of the access decisions (`ux.md` E4 to E7; slice 9). */
const DECISION_MAILS: ReadonlySet<string> = new Set([
  'seller-approved',
  'seller-rejected',
  'seller-suspended',
  'seller-reinstated',
]);

/**
 * {@link IdentityMailComposer} from `identity`'s translation catalogues (identity design 9,
 * INTL-11; `config/locales/<locale>/identity.json`): the Market's default locale, named placeholders and no ICU. Plain text: no markup is produced here (the mail transport lays the text out and escapes it in HTML), and
 * the only values filled in are the URL, which code built, the duration and the time, which
 * `Intl` formats, and (slice 9) the reason of a rejection or a suspension, which the domain
 * checked and which is never put in a subject (HF13). A placeholder without a value throws, so a broken locale file
 * never sends a mail with `{url}` in it.
 */
export class CatalogueMailComposer implements IdentityMailComposer {
  readonly #byMarket = new Map<string, MailCatalogue>();

  /** Checks at boot that every hosted Market's default locale has every mail key. */
  constructor(
    private readonly markets: MarketRegistry,
    catalogues: LocaleCatalogues,
  ) {
    for (const marketId of markets.hostedMarketIds()) {
      const locale = markets.get(marketId).defaultLocale;
      const messages = catalogues.messages('identity', locale);
      const missing = MAIL_KEYS.filter((key) => messages?.[key] === undefined);
      if (messages === null || missing.length > 0) {
        throw new MissingMailCatalogueError(marketId, locale, missing);
      }
      const reasonInSubject = MAIL_KEYS.filter(
        (key) =>
          key.endsWith('.subject') &&
          (messages[key]!.includes('{reason}') || messages[key]!.includes('{code}')),
      );
      if (reasonInSubject.length > 0) {
        throw new ReasonInSubjectError(marketId, locale, reasonInSubject);
      }
      this.#byMarket.set(marketId, messages);
    }
  }

  compose(market: MarketContext, mail: IdentityMail): ComposedMail {
    // The catalogue is keyed by the language; dates and numbers are formatted with the Market's
    // region tag (ADR-0057 decision 3).
    const locale = marketIntlLocale(this.markets.get(market.marketId));
    const catalogue = this.catalogueOf(market.marketId);
    const prefix = `identity.mail.${mail.template}.${mail.population}`;
    const key = (suffix: string): MailKey => {
      const name = `${prefix}.${suffix}`;
      if (!(MAIL_KEYS as readonly string[]).includes(name)) {
        throw new Error(
          `identity has no mail ${mail.template} for the ${mail.population} population`,
        );
      }
      return name as MailKey;
    };
    const id = registeredMailId(prefix);
    if (id === null) throw new Error(`${prefix} is not in the registry of mails`);
    const values: Record<string, string> = {};
    if (
      mail.template === 'sign-in-code' ||
      mail.template === 'seller-sign-up-code' ||
      mail.template === 'credit-confirmation-code'
    ) {
      return this.composeCode(market, locale, mail);
    }
    if (
      mail.template === 'confirm-email' ||
      mail.template === 'reset-password' ||
      mail.template === 'enrol-second-factor' ||
      mail.template === 'confirm-second-factor-reset' ||
      mail.template === 'confirm-email-change' ||
      mail.template === 'invitation' ||
      mail.template === 'staff-invitation'
    ) {
      values['duration'] = formatDuration(locale, mail.lifetimeMinutes);
    }
    const emailChangeNotice =
      mail.template === 'email-change-requested' || mail.template === 'email-changed';
    const notice =
      mail.template === 'password-changed' ||
      mail.template === 'second-factor-changed' ||
      mail.template === 'other-sessions-signed-out' ||
      emailChangeNotice;
    // The new address, masked by code (Hassan R9): never the full address, in any mail.
    if (emailChangeNotice) values['address'] = mail.maskedEmail;
    // E5 and E6 quote the admin's reason (`ux.md` 3.4): text the domain checked (no control or
    // bidi character), filled into a plain-text body only, never the subject.
    if (mail.template === 'seller-rejected' || mail.template === 'seller-suspended') {
      values['reason'] = mail.reason;
    }
    if (notice) {
      // A notice says when (`ux.md` 3.4): in the Market's zone, the fallback of ADR-0005, since
      // an account has no zone of its own; the zone's name is written with the time.
      const timezone = this.markets.get(market.marketId).timezone;
      values['time'] = formatInstant(locale, timezone, mail.changedAt);
    } else if (mail.template !== 'seller-suspended') {
      values['url'] = (mail as { url: string }).url;
    }
    // These changes lock the customer's store credit (marketing 3.1e), where it can be spent at all.
    const creditLock =
      mail.population === 'customer' &&
      (mail.template === 'password-changed' || mail.template === 'email-changed')
        ? this.creditLockMinutes(market)
        : null;
    if (creditLock !== null) values['duration'] = formatDuration(locale, creditLock);
    const fill = (template: string): string =>
      template.replace(PLACEHOLDER, (_match, name: string) => {
        const value = values[name];
        if (value === undefined) throw new Error(`mail placeholder {${name}} has no value`);
        return value;
      });
    const line = (name: MailKey): string => fill(catalogue[name]);

    const accountLine = `identity.mail.common.account-line.${mail.population}`;
    if (!(MAIL_KEYS as readonly string[]).includes(accountLine)) {
      throw new Error(`identity has no account line for the ${mail.population} population`);
    }
    // E2 has two bodies and two buttons, by whether the seller needs approval (`ux.md` 3.4): one
    // leads to finishing the application, the other to the panel. The second-factor notice has one
    // body per change (slice 7b).
    const noApproval = mail.template === 'welcome' && !mail.approvalRequired;
    const body = noApproval
      ? 'body.no-approval'
      : mail.template === 'second-factor-changed'
        ? `body.${mail.change}`
        : 'body';
    // E13 and the factor notice have no button: "if this wasn't you" in place of "ignore this".
    // E6 (suspended) has none either: the seller cannot sign in while suspended.
    const action =
      notice || mail.template === 'seller-suspended'
        ? []
        : [
            `${line(key(noApproval ? 'action.no-approval' : 'action'))}: ${(mail as { url: string }).url}`,
          ];
    // E3 and the decision mails E4 to E7 answer no request of the reader, so "ignore this" does
    // not fit them (identity design 8.7; `ux.md` 3.4).
    // The email change notices send the reader to support, not to a reset (Hassan R9).
    const closing: MailKey[] = emailChangeNotice
      ? ['identity.mail.common.contact-support']
      : notice
        ? ['identity.mail.common.not-you']
        : mail.template === 'reviewer-notice' || DECISION_MAILS.has(mail.template)
          ? []
          : ['identity.mail.common.ignore'];
    // E4 lists the three next steps as one block, one per line, then says that an approved product
    // still waits for its offer (seller sign-up PR 3.4).
    const nextSteps =
      mail.template === 'seller-approved'
        ? [
            (['body.product', 'body.bank', 'body.pickup'] as const)
              .map((step) => line(key(step)))
              .join('\n'),
            line(key('body.offers')),
          ]
        : [];
    const text = [
      line(key('heading')),
      line(key(body)),
      ...nextSteps,
      ...(creditLock === null ? [] : [line('identity.mail.common.credit-locked')]),
      ...action,
      line(accountLine as MailKey),
      ...closing.map(line),
      line('identity.mail.common.footer'),
    ].join('\n\n');
    // Subjects carry no personal data and no reason text (`ux.md` 3.4): the constructor refused
    // a catalogue that puts the reason in a subject (ReasonInSubjectError).
    return {
      mail: id,
      subject: line(key('subject')),
      text: `${text}\n`,
      family: identityMailFamily(mail),
    };
  }

  /**
   * The sign-in code (buyer sign-in phase 1), the seller sign-up code (ADR-0071 decision 6) and the
   * credit confirmation code (marketing 3.1e):
   * heading, the body with the code and its lifetime, the time of the request, "ignore this" or
   * "if this wasn't you", the footer. The code is filled into the body only; a subject is shown in
   * notifications and lists.
   */
  private composeCode(
    market: MarketContext,
    locale: string,
    mail: Extract<
      IdentityMail,
      { template: 'sign-in-code' | 'seller-sign-up-code' | 'credit-confirmation-code' }
    >,
  ): ComposedMail {
    const catalogue = this.catalogueOf(market.marketId);
    const timezone = this.markets.get(market.marketId).timezone;
    const values: Record<string, string> = {
      code: mail.code,
      duration: formatDuration(locale, mail.lifetimeMinutes),
      time: formatInstant(locale, timezone, mail.requestedAt),
    };
    const line = (name: MailKey): string =>
      catalogue[name].replace(PLACEHOLDER, (_match, key: string) => {
        const value = values[key];
        if (value === undefined) throw new Error(`mail placeholder {${key}} has no value`);
        return value;
      });
    const own =
      mail.template === 'seller-sign-up-code'
        ? (`identity.mail.${mail.template}.seller` as const)
        : (`identity.mail.${mail.template}.customer` as const);
    const subject = line(`${own}.subject`);
    if (subject.includes(mail.code)) throw new Error('a code mail puts the code in its subject');
    const text = [
      line(`${own}.heading`),
      line(`${own}.body`),
      mail.code,
      line(`${own}.details`),
      line(`identity.mail.common.account-line.${mail.population}`),
      // A confirmation is asked for inside a signed-in session: someone else asking is a warning.
      line(
        mail.template === 'credit-confirmation-code'
          ? 'identity.mail.common.not-you'
          : 'identity.mail.common.ignore',
      ),
      line('identity.mail.common.footer'),
    ].join('\n\n');
    return { mail: own, subject, text: `${text}\n`, family: identityMailFamily(mail) };
  }

  /** How long a change of the sign-in details locks store credit; null where none can be spent. */
  private creditLockMinutes(market: MarketContext): number | null {
    const config = this.markets.get(market.marketId);
    const rules = config.identity.creditConfirmation;
    return config.wallet?.spendAtCheckout?.enabled === true && rules?.enabled === true
      ? rules.lockHours * 60
      : null;
  }

  private catalogueOf(marketId: MarketContext['marketId']): MailCatalogue {
    const catalogue = this.#byMarket.get(marketId);
    if (catalogue === undefined) throw new Error(`Market ${marketId} is not hosted here`);
    return catalogue;
  }
}

/**
 * An instant as a date and time in the locale and zone, with the zone's name ("8 October 2026 at
 * 10:00:00 am AEST"): a notice's "when" (`ux.md` 3.4; ADR-0005 decision 3). Latin digits and the Gregorian calendar in every language.
 */
export function formatInstant(locale: string, timeZone: string, instant: Temporal.Instant): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'long',
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
  }).format(new Date(instant.epochMilliseconds));
}

/**
 * A lifetime as a duration in the locale ("24 hours", "24時間"): whole hours when it divides,
 * otherwise minutes (identity design 9; no zone is needed, ADR-0005 decision 3).
 */
export function formatDuration(locale: string, minutes: number): string {
  const [value, unit] = minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'long',
    numberingSystem: 'latn',
  }).format(value);
}
