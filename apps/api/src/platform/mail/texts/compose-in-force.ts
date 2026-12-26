import type { MailFamily } from '../layout/email-tokens';
import { composeMail, mailKey, type ComposedParts, type PartTexts } from './compose-mail';
import { TYPED_MAILS, type TypedMailId } from './mail-registry';
import type { EditedMailTexts } from './mail-texts-in-force';

/** A composed mail with what the transport must be told about it. */
export interface TypedMail extends ComposedParts {
  readonly mail: TypedMailId;
  readonly family: MailFamily;
}

/**
 * Composes a mail with the words in force, for every module that sends one (ADR-0075): the edited mail,
 * or the default in the reader's language when every part is translated. The translations belong to the
 * default: an edited mail goes out in English until they follow the edited text (email texts plan
 * PR 1.3), so a mail never says two different things.
 *
 * `edited` comes from `MAIL_TEXTS`; `stateId` is null only for a mail without states in the registry.
 */
export function composeInForce(
  mail: TypedMailId,
  stateId: string | null,
  values: Readonly<Record<string, string>>,
  translated: PartTexts | undefined,
  edited: EditedMailTexts,
): TypedMail {
  const own = edited.of(mail, stateId);
  const texts = own ?? TYPED_MAILS[mail];
  return {
    mail,
    family: texts.family,
    ...composeMail(mailKey(mail, stateId), texts, values, own === null ? translated : undefined),
  };
}
