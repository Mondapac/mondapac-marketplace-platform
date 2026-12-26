import type { MarketContext } from '@mondapac/shared-kernel';
import type { PublishedMailText } from '../../../../platform/mail/texts/mail-texts-in-force';

/** `notifications.mail_texts`: the texts of mails that an admin edited (ADR-0075). */
export interface MailTextRepository {
  /** The texts in force, one row per mail and state; a mail on its default has none. */
  published(market: MarketContext): Promise<readonly PublishedMailText[]>;
}

export const MAIL_TEXT_REPOSITORY = Symbol('MAIL_TEXT_REPOSITORY');
