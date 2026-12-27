import type { CallContext } from '@mondapac/shared-kernel';
import type { FollowedTexts } from '../mail/texts/compose-mail';

/**
 * The approved texts of mails in a language, for a module that may not import `languages` (identity
 * imports no module, ADR-0018 decision 4), bound by the `languages` module (email texts plan PR 1.4).
 * Null for the Market's default language, a language that is not Published, or a store that cannot be
 * read: the mail then goes out in the Market's language. Never an error.
 */
export interface MailTranslations {
  textsIn(context: CallContext, language: string): Promise<FollowedTexts | null>;
}

export const MAIL_TRANSLATIONS = Symbol('MAIL_TRANSLATIONS');
