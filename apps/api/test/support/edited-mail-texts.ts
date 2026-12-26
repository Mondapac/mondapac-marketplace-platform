import { checkEditedText, defaultEdit } from '../../src/platform/mail/texts/edited-text';
import { mailTextsOf, type MailWithPartsId } from '../../src/platform/mail/texts/mail-registry';
import type { EditedMailTexts } from '../../src/platform/mail/texts/mail-texts-in-force';

/** A mail without states with other words for some of its parts, checked as the store does. */
export function editedMail(mail: MailWithPartsId, words: Record<string, string>): EditedMailTexts {
  const same = defaultEdit(mailTextsOf(mail, null)!);
  const checked = checkEditedText(mail, null, { ...same, texts: { ...same.texts, ...words } });
  if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
  return { of: (id, state) => (id === mail && state === null ? checked.texts : null) };
}
