import type { MailTranslations } from '../../src/platform/languages/mail-translations';
import {
  NO_EDITED_TEXTS,
  type MailTextsReader,
} from '../../src/platform/mail/texts/mail-texts-in-force';

/** No mail has edited words: every mail goes out with its default ones. */
export const NO_EDITED_MAIL_TEXTS: MailTextsReader = {
  inForce: () => Promise.resolve(NO_EDITED_TEXTS),
};

/** No language is Published: every mail goes out in the Market's language. */
export const NO_MAIL_TRANSLATIONS: MailTranslations = { textsIn: () => Promise.resolve(null) };
