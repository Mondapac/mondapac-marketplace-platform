import type { MailFamily } from '../layout/email-tokens';
import {
  composeMail,
  type ComposedParts,
  type FollowedTexts,
  type MailValues,
} from './compose-mail';
import { TYPED_MAILS, type TypedMailId } from './mail-registry';
import type { EditedMailTexts } from './mail-texts-in-force';

/** A composed mail with what the transport must be told about it. */
export interface TypedMail extends ComposedParts {
  readonly mail: TypedMailId;
  readonly family: MailFamily;
}

/**
 * Composes a mail with the words in force, for every module that sends one (ADR-0075): the edited mail,
 * or the default, in the reader's language when every part is translated from exactly these words. Between
 * a change of the text and its translations (email texts plan PR 1.3) the mail is in English, so it never
 * says two different things.
 *
 * `edited` comes from `MAIL_TEXTS`; `stateId` is null only for a mail without states in the registry.
 */
export function composeInForce(
  mail: TypedMailId,
  stateId: string | null,
  values: MailValues,
  translated: FollowedTexts | undefined,
  edited: EditedMailTexts,
): TypedMail {
  const texts = edited.of(mail, stateId) ?? TYPED_MAILS[mail];
  return {
    mail,
    family: texts.family,
    ...composeMail(mail, texts, values, translated),
  };
}
