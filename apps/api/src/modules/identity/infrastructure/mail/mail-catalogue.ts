import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { LocaleCatalogues } from '../../../../platform/i18n/locale-catalogues';
import { fingerprintOf } from '@mondapac/translation-kit';
import { composeInForce } from '../../../../platform/mail/texts/compose-in-force';
import {
  isValuePart,
  keepsSlots,
  mailKey,
  partKey,
  type PartTexts,
} from '../../../../platform/mail/texts/compose-mail';
import { EDITABLE_MAIL_IDS } from '../../../../platform/mail/texts/edited-text';
import type { MailPart } from '../../../../platform/mail/texts/mail-parts';
import {
  mailTextsOf,
  registeredMailId,
  stateIdsOf,
  TYPED_MAILS,
  type RegisteredMailId,
  type TypedMailId,
} from '../../../../platform/mail/texts/mail-registry';
import {
  NO_EDITED_TEXTS,
  type MailTextsReader,
} from '../../../../platform/mail/texts/mail-texts-in-force';
import type { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { marketIntlLocale } from '../../../../platform/market-config/market-config';
import {
  identityMailFamily,
  type ComposedMail,
  type IdentityMail,
  type IdentityMailComposer,
  type IdentityMailFamily,
} from '../../application/ports/identity-mails';

/**
 * The keys of the mails without typed parts and of the texts that mails share: every `identity`
 * catalogue holds them.
 */
export const MAIL_KEYS = [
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
  'identity.mail.reset-password.seller.subject',
  'identity.mail.reset-password.seller.heading',
  'identity.mail.reset-password.seller.body',
  'identity.mail.reset-password.seller.action',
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
  'identity.mail.seller-sign-up-code.seller.subject',
  'identity.mail.seller-sign-up-code.seller.heading',
  'identity.mail.seller-sign-up-code.seller.body',
  'identity.mail.seller-sign-up-code.seller.details',
  'identity.mail.common.account-line.seller',
  'identity.mail.common.account-line.admin',
  'identity.mail.common.account-line.agent',
  'identity.mail.common.ignore',
  'identity.mail.common.not-you',
  'identity.mail.common.footer',
] as const;
export type MailKey = (typeof MAIL_KEYS)[number];
export type MailCatalogue = Readonly<Record<MailKey, string>>;

/** The language of the texts in the code: the parts of a mail are not in this catalogue again. */
const CODE_LANGUAGE = 'en';

/** The mails of `identity` with typed parts (docs/modules/notifications/mail-texts.md). */
const TYPED_IDS = (Object.keys(TYPED_MAILS) as TypedMailId[]).filter((id) =>
  id.startsWith('identity.mail.'),
);
/** Their parts with the translation key of each, in every state of the mail. */
const KEYED_PARTS = TYPED_IDS.flatMap((id) =>
  stateIdsOf(id).flatMap((stateId) =>
    mailTextsOf(id, stateId)!.parts.map((part: MailPart) => ({
      key: partKey(mailKey(id, stateId), part),
      part,
    })),
  ),
);
/** A catalogue is written for the words in the code: an edited sentence has no translation in it. */
const CATALOGUE_FOLLOWS: PartTexts = Object.fromEntries(
  KEYED_PARTS.map(({ key, part }) => [key, fingerprintOf(part.text)]),
);

const isTypedMail = (id: RegisteredMailId): id is TypedMailId => Object.hasOwn(TYPED_MAILS, id);

/** Every key the `identity` catalogue of a language must hold. */
export const mailKeysOf = (locale: string): readonly string[] =>
  locale === CODE_LANGUAGE
    ? MAIL_KEYS
    : [...new Set([...MAIL_KEYS, ...KEYED_PARTS.map(({ key }) => key)])];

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
        `or {code} in ${keys.join(', ')}: a subject never holds either`,
    );
  }
}

/**
 * A hosted Market's catalogue with a part whose slots are not the ones the part may and must have:
 * refused at boot, because such a mail would go out in English.
 */
export class MailPartSlotsError extends Error {
  override readonly name = 'MailPartSlotsError';
  constructor(marketId: string, locale: string, keys: readonly string[]) {
    super(
      `identity's ${locale} catalogue, the default locale of Market ${marketId}, has other slots ` +
        `than the mail allows in ${keys.join(', ')}`,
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
    private readonly mailTexts: MailTextsReader,
  ) {
    for (const marketId of markets.hostedMarketIds()) {
      const locale = markets.get(marketId).defaultLocale;
      const messages = catalogues.messages('identity', locale);
      const keys = mailKeysOf(locale);
      const missing = keys.filter((key) => messages?.[key] === undefined);
      if (messages === null || missing.length > 0) {
        throw new MissingMailCatalogueError(marketId, locale, missing);
      }
      const reasonInSubject = keys.filter(
        (key) =>
          key.endsWith('.subject') &&
          (messages[key]!.includes('{reason}') || messages[key]!.includes('{code}')),
      );
      if (reasonInSubject.length > 0) {
        throw new ReasonInSubjectError(marketId, locale, reasonInSubject);
      }
      const misfits = KEYED_PARTS.filter(
        ({ key, part }) => !keepsSlots(part, messages[key] ?? part.text),
      ).map(({ key }) => key);
      if (misfits.length > 0) throw new MailPartSlotsError(marketId, locale, [...new Set(misfits)]);
      this.#byMarket.set(marketId, messages);
    }
  }

  async compose(market: MarketContext, mail: IdentityMail): Promise<ComposedMail> {
    // Dates and numbers are formatted with the Market's region tag (ADR-0057 decision 3).
    const locale = marketIntlLocale(this.markets.get(market.marketId));
    const prefix = `identity.mail.${mail.template}.${mail.population}`;
    const id = registeredMailId(prefix);
    if (id === null) {
      throw new Error(
        `identity has no mail ${mail.template} for the ${mail.population} population`,
      );
    }
    const values = this.valuesOf(market, locale, mail);
    const composed = isTypedMail(id)
      ? await this.composeTyped(market, id, values)
      : this.composePlain(market, id, mail, values);
    // A subject is shown in notifications and lists.
    if ('code' in mail && composed.subject.includes(mail.code)) {
      throw new Error('a code mail puts the code in its subject');
    }
    return composed;
  }

  /**
   * A mail with typed parts: the words an admin put in force, or the default ones in the Market's
   * language (ADR-0075).
   */
  private async composeTyped(
    market: MarketContext,
    id: TypedMailId,
    values: Readonly<Record<string, string>>,
  ): Promise<ComposedMail> {
    for (const part of TYPED_MAILS[id].parts as readonly MailPart[]) {
      const needed = isValuePart(part) ? [part.value] : (part.slots?.required ?? []);
      const without = needed.filter((slot) => !Object.hasOwn(values, slot));
      if (without.length > 0 && part.optional !== true) {
        throw new Error(`mail placeholder {${without.join('}, {')}} has no value`);
      }
    }
    const { defaultLocale } = this.markets.get(market.marketId);
    const composed = composeInForce(
      id,
      null,
      values,
      defaultLocale === CODE_LANGUAGE
        ? undefined
        : { messages: this.catalogueOf(market.marketId), follows: CATALOGUE_FOLLOWS },
      // A mail nobody can edit does not wait for the store: a sign-in code is asked for by somebody who waits.
      EDITABLE_MAIL_IDS.includes(id) ? await this.mailTexts.inForce(market) : NO_EDITED_TEXTS,
    );
    const { subject, text, document } = composed;
    return { mail: id, subject, text, document, family: composed.family as IdentityMailFamily };
  }

  /** What the texts of a mail may be filled with. */
  private valuesOf(
    market: MarketContext,
    locale: string,
    mail: IdentityMail,
  ): Readonly<Record<string, string>> {
    // When something happened (`ux.md` 3.4): in the Market's zone, the fallback of ADR-0005, since
    // an account has no zone of its own; the zone's name is written with the time.
    const time = (instant: Temporal.Instant) =>
      formatInstant(locale, this.markets.get(market.marketId).timezone, instant);
    const values: Record<string, string> = {};
    if ('url' in mail) values['url'] = mail.url;
    if ('code' in mail) values['code'] = mail.code;
    if ('lifetimeMinutes' in mail) {
      values['duration'] = formatDuration(locale, mail.lifetimeMinutes);
    }
    if ('changedAt' in mail) values['time'] = time(mail.changedAt);
    if ('requestedAt' in mail) values['time'] = time(mail.requestedAt);
    // The new address, masked by code (Hassan R9): never the full address, in any mail.
    if ('maskedEmail' in mail) values['address'] = mail.maskedEmail;
    // E5 and E6 quote the admin's reason (`ux.md` 3.4): text the domain checked (no control or
    // bidi character), filled into a plain-text body only, never the subject.
    if ('reason' in mail) values['reason'] = mail.reason;
    // These changes lock the customer's store credit (marketing 3.1e), where it can be spent at all.
    if (
      mail.population === 'customer' &&
      (mail.template === 'password-changed' || mail.template === 'email-changed')
    ) {
      const creditLock = this.creditLockMinutes(market);
      if (creditLock !== null) values['duration'] = formatDuration(locale, creditLock);
    }
    return values;
  }

  /** A mail without typed parts: its texts come from the catalogue of the Market's default locale. */
  private composePlain(
    market: MarketContext,
    id: RegisteredMailId,
    mail: IdentityMail,
    values: Readonly<Record<string, string>>,
  ): ComposedMail {
    const catalogue = this.catalogueOf(market.marketId);
    const line = (name: MailKey): string =>
      catalogue[name].replace(PLACEHOLDER, (_match, slot: string) => {
        const value = values[slot];
        if (value === undefined) throw new Error(`mail placeholder {${slot}} has no value`);
        return value;
      });
    const key = (suffix: string): MailKey => {
      const name = `${id}.${suffix}`;
      if (!(MAIL_KEYS as readonly string[]).includes(name)) {
        throw new Error(`identity has no text ${name}`);
      }
      return name as MailKey;
    };
    const notice =
      mail.template === 'password-changed' ||
      mail.template === 'second-factor-changed' ||
      mail.template === 'other-sessions-signed-out';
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
    // E6 (suspended) has none either: the seller cannot sign in while suspended. A code mail has the
    // code under its body, and never a link.
    const action =
      mail.template === 'seller-sign-up-code'
        ? [mail.code, line(key('details'))]
        : notice || mail.template === 'seller-suspended'
          ? []
          : [
              `${line(key(noApproval ? 'action.no-approval' : 'action'))}: ${(mail as { url: string }).url}`,
            ];
    // E3 and the decision mails E4 to E7 answer no request of the reader, so "ignore this" does
    // not fit them (identity design 8.7; `ux.md` 3.4).
    const closing: MailKey[] = notice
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
