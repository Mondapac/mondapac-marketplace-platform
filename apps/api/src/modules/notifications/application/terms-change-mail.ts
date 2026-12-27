import type { Temporal } from '@mondapac/shared-kernel';
import type { FollowedTexts } from '../../../platform/mail/texts/compose-mail';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import { renderMail, type TypedMail } from './typed-mail';

/** The day as a buyer reads it: "26 February 2027". A plain day has no zone of its own. */
const mailDay = (day: Temporal.PlainDate, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    day.toZonedDateTime('UTC').epochMilliseconds,
  );

/** The mail that tells a buyer about a new version of the Terms of use. It asks for nothing. */
export const termsChangeMail = (input: {
  readonly appliesFrom: Temporal.PlainDate;
  readonly termsUrl: string;
  readonly locale: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: FollowedTexts | undefined;
  /** The texts an admin put in force (`MAIL_TEXTS`). */
  readonly edited: EditedMailTexts;
}): TypedMail =>
  renderMail(
    'notifications.terms-change',
    () => ({ day: mailDay(input.appliesFrom, input.locale), termsUrl: input.termsUrl }),
    input.translated,
    input.edited,
  );
