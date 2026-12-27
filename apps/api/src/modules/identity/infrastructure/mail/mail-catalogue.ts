import { intlLocale, type MarketContext, type Temporal } from '@mondapac/shared-kernel';
import type { LocaleCatalogues } from '../../../../platform/i18n/locale-catalogues';
import { fingerprintOf } from '@mondapac/translation-kit';
import { composeInForce } from '../../../../platform/mail/texts/compose-in-force';
import {
  isValuePart,
  keepsSlots,
  mailKey,
  partKey,
  type FollowedTexts,
  type PartTexts,
} from '../../../../platform/mail/texts/compose-mail';
import { EDITABLE_MAIL_IDS } from '../../../../platform/mail/texts/edited-text';
import {
  MAILS_WITH_PARTS,
  mailTextsOf,
  stateIdsOf,
  type MailWithPartsId,
} from '../../../../platform/mail/texts/mail-registry';
import {
  NO_EDITED_TEXTS,
  type MailTextsReader,
} from '../../../../platform/mail/texts/mail-texts-in-force';
import type { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { MailTranslations } from '../../../../platform/languages/mail-translations';
import {
  type ComposedMail,
  type IdentityMail,
  type IdentityMailComposer,
  type IdentityMailFamily,
  type MailReader,
} from '../../application/ports/identity-mails';

/** The keys of the texts that several mails share: every `identity` catalogue holds them. */
export const MAIL_KEYS = [
  'identity.mail.common.account-line.seller',
  'identity.mail.common.account-line.admin',
  'identity.mail.common.account-line.agent',
  'identity.mail.common.ignore',
  'identity.mail.common.not-you',
  'identity.mail.common.footer',
] as const;
type MailCatalogue = Readonly<Record<string, string>>;

/** The language of the texts in the code: the parts of a mail are not in this catalogue again. */
const CODE_LANGUAGE = 'en';

/**
 * The parts of `identity`'s mails (docs/modules/notifications/mail-texts.md) with the translation key
 * of each, in every state of a mail.
 */
const KEYED_PARTS = MAILS_WITH_PARTS.filter((id) => id.startsWith('identity.mail.')).flatMap((id) =>
  stateIdsOf(id).flatMap((stateId) =>
    mailTextsOf(id, stateId)!.parts.map((part) => ({
      key: partKey(mailKey(id, stateId), part),
      part,
    })),
  ),
);
/** A catalogue is written for the words in the code: an edited sentence has no translation in it. */
const CATALOGUE_FOLLOWS: PartTexts = Object.fromEntries(
  KEYED_PARTS.map(({ key, part }) => [key, fingerprintOf(part.text)]),
);

const mailWithParts = (id: string): MailWithPartsId | null =>
  MAILS_WITH_PARTS.find((candidate) => candidate === id) ?? null;

/** Which of its versions a mail is; null for a mail that always says the same. */
function stateOf(mail: IdentityMail): string | null {
  switch (mail.template) {
    case 'welcome':
      return mail.approvalRequired ? 'approval' : 'no-approval';
    case 'second-factor-changed':
      return mail.change;
    default:
      return null;
  }
}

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

/**
 * {@link IdentityMailComposer} from the typed parts of each mail (docs/modules/notifications/mail-texts.md)
 * and their translations: for a customer the approved texts of the reader's language (email texts plan
 * PR 1.4), and in a Market with another default language `identity`'s translation catalogue (identity
 * design 9, INTL-11; `config/locales/<locale>/identity.json`). A mail is in one language as a whole,
 * its dates and durations too. Named placeholders and no ICU. Plain text:
 * no markup is produced here (the mail transport lays the text out and escapes it in HTML), and the only
 * values filled in are the URL, which code built, the code, the masked address, the duration and the
 * time, which `Intl` formats, and (slice 9) the reason of a rejection or a suspension, which the domain
 * checked and which is never put in a subject (HF13). A placeholder without a value throws, so a broken
 * text never sends a mail with `{url}` in it.
 */
export class CatalogueMailComposer implements IdentityMailComposer {
  readonly #byMarket = new Map<string, MailCatalogue>();

  /** Checks at boot that every hosted Market's default locale has every mail key. */
  constructor(
    private readonly markets: MarketRegistry,
    catalogues: LocaleCatalogues,
    private readonly mailTexts: MailTextsReader,
    private readonly translations: MailTranslations,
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

  async compose(
    market: MarketContext,
    mail: IdentityMail,
    reader?: MailReader,
  ): Promise<ComposedMail> {
    const id = mailWithParts(`identity.mail.${mail.template}.${mail.population}`);
    if (id === null) {
      throw new Error(
        `identity has no mail ${mail.template} for the ${mail.population} population`,
      );
    }
    const stateId = stateOf(mail);
    // The words an admin put in force, or the default ones (ADR-0075). A mail nobody can edit does not
    // wait for the store: a sign-in code is asked for by somebody who waits, and the security mails of
    // admins never read an edited text.
    const edited = EDITABLE_MAIL_IDS.includes(id)
      ? await this.mailTexts.inForce(market)
      : NO_EDITED_TEXTS;
    const { code: country, defaultLocale } = this.markets.get(market.marketId);
    const write = (language: string, translated?: FollowedTexts) => {
      // Dates and numbers are formatted with the Market's region (ADR-0057 decision 3).
      const values = this.valuesOf(market, intlLocale(language, country), mail);
      this.requireValues(id, stateId, values);
      const composed = composeInForce(id, stateId, values, translated, edited);
      return { language, composed };
    };
    const theirs = await this.readersTexts(mail, reader, defaultLocale);
    let written = theirs === null ? null : write(theirs.language, theirs.texts);
    if (written?.composed.translated !== true && defaultLocale !== CODE_LANGUAGE) {
      written = write(defaultLocale, {
        messages: this.catalogueOf(market.marketId),
        follows: CATALOGUE_FOLLOWS,
      });
    }
    // A text that is not translated from exactly these words leaves the whole mail in English.
    if (written?.composed.translated !== true) written = write(CODE_LANGUAGE);
    const { language, composed } = written;
    // A subject is shown in notifications and lists.
    if ('code' in mail && composed.subject.includes(mail.code)) {
      throw new Error('a code mail puts the code in its subject');
    }
    const { subject, text, document } = composed;
    return {
      mail: id,
      subject,
      text,
      document,
      family: composed.family as IdentityMailFamily,
      ...(language === defaultLocale ? {} : { language }),
    };
  }

  /** The approved texts of the language a customer reads, when it is not the Market's own. */
  private async readersTexts(
    mail: IdentityMail,
    reader: MailReader | undefined,
    defaultLocale: string,
  ): Promise<{ readonly language: string; readonly texts: FollowedTexts } | null> {
    const language = reader?.language ?? null;
    if (reader === undefined || language === null || language === defaultLocale) return null;
    if (mail.population !== 'customer') return null;
    const texts = await this.translations.textsIn(reader.context, language);
    return texts === null ? null : { language, texts };
  }

  /** Throws when a part that must be shown has no value: no mail goes out with a hole in it. */
  private requireValues(
    id: MailWithPartsId,
    stateId: string | null,
    values: Readonly<Record<string, string>>,
  ): void {
    for (const part of mailTextsOf(id, stateId)?.parts ?? []) {
      const needed = isValuePart(part) ? [part.value] : (part.slots?.required ?? []);
      const without = needed.filter((slot) => !Object.hasOwn(values, slot) || !values[slot]);
      if (without.length > 0 && part.optional !== true) {
        throw new Error(`mail placeholder {${without.join('}, {')}} has no value`);
      }
    }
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
