import type { MailMessage } from '../../../platform/mail/mail-transport';
import { composeInForce, type TypedMail } from '../../../platform/mail/texts/compose-in-force';
import type { PartTexts } from '../../../platform/mail/texts/compose-mail';
import type { TypedMailId } from '../../../platform/mail/texts/mail-registry';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import type { BuyerLanguage } from './buyer-texts';

// The mails of this module that have typed parts (docs/modules/notifications/mail-texts.md).

export type { TypedMail };

/** {@link composeInForce} for the mails of this module: none of them has states. */
export const renderMail = (
  mail: TypedMailId,
  values: Readonly<Record<string, string>>,
  translated: PartTexts | undefined,
  edited: EditedMailTexts,
): TypedMail => composeInForce(mail, null, values, translated, edited);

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
