import type { MailFamily } from '../layout/email-tokens';
import type { MailMessage } from '../mail-transport';
import { composeMail, type ComposedParts, type MailValues, type PartTexts } from './compose-mail';
import { mailTextsOf, type MailWithPartsId } from './mail-registry';
import type { EditedMailTexts } from './mail-texts-in-force';

/** A composed mail with what the transport must be told about it. */
export interface TypedMail extends ComposedParts {
  readonly mail: MailWithPartsId;
  readonly family: MailFamily;
}

/**
 * Composes a mail with the words in force, for every module that sends one (ADR-0075): the edited mail,
 * or the default in the reader's language when every part is translated. The translations belong to the
 * default: an edited mail goes out in English until they follow the edited text (email texts plan
 * PR 1.3), so a mail never says two different things.
 *
 * `edited` comes from `MAIL_TEXTS`; `stateId` is null only for a mail without states in the
 * registry. A state the mail does not have throws: no text is known to be the right one.
 */
export function composeInForce(
  mail: MailWithPartsId,
  stateId: string | null,
  values: MailValues,
  translated: PartTexts | undefined,
  edited: EditedMailTexts,
): TypedMail {
  const own = edited.of(mail, stateId);
  const texts = own ?? mailTextsOf(mail, stateId);
  if (texts === null) throw new Error(`mail ${mail} has no texts for state ${String(stateId)}`);
  return {
    mail,
    family: texts.family,
    ...composeMail(mail, texts, values, own === null ? translated : undefined),
  };
}

/** What the transport is told about a mail in English; the sender adds the addresses and the Market. */
export type EnglishMail = Pick<MailMessage, 'mail' | 'family' | 'subject' | 'text' | 'document'>;

/** {@link composeInForce} for a mail to a seller, an admin or an agent: English in every Market, as the panels. */
export function englishMail(
  id: MailWithPartsId,
  stateId: string | null,
  values: Readonly<Record<string, string>>,
  edited: EditedMailTexts,
): EnglishMail {
  const { mail, family, subject, text, document } = composeInForce(
    id,
    stateId,
    values,
    undefined,
    edited,
  );
  return { mail, family, subject, text, document };
}
