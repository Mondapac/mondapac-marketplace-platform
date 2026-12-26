import type { MailMessage } from '../../../platform/mail/mail-transport';
import {
  composeMail,
  type ComposedParts,
  type MailValues,
  type PartTexts,
} from '../../../platform/mail/texts/compose-mail';
import { TYPED_MAILS, type TypedMailId } from '../../../platform/mail/texts/mail-registry';
import { isTranslated } from '../domain/message-templates';
import type { BuyerLanguage } from './buyer-texts';

// The mails of this module that have typed parts (docs/modules/notifications/mail-texts.md).

export interface TypedMail extends ComposedParts {
  readonly mail: TypedMailId;
  readonly family: MailMessage['family'];
}

/**
 * Composes a mail from its typed parts, in the buyer's language when every part is translated. The
 * footer of a marketing mail is one more text it needs: no translated mail has an English footer.
 */
export function renderMail(
  mail: TypedMailId,
  values: MailValues,
  translated?: PartTexts,
): TypedMail {
  const texts = TYPED_MAILS[mail];
  const own =
    texts.family === 'marketing' && !isTranslated('marketing-footer', translated)
      ? undefined
      : translated;
  return { mail, family: texts.family, ...composeMail(mail, texts, values, own) };
}

/** What the transport is told about a typed mail. `chosen` is the buyer's language, if any. */
export function messageOf(
  mail: TypedMail,
  chosen?: BuyerLanguage,
): Pick<MailMessage, 'mail' | 'family' | 'subject' | 'text' | 'document' | 'language'> {
  return {
    mail: mail.mail,
    family: mail.family,
    subject: mail.subject,
    text: mail.text,
    document: mail.document,
    // The mail is in the buyer's language only when the texts were complete.
    ...(mail.translated && chosen !== undefined ? { language: chosen.language } : {}),
  };
}
