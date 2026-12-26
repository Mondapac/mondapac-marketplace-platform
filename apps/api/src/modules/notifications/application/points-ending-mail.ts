import { numberLocale, type Temporal } from '@mondapac/shared-kernel';
import type { EndingPoints } from '../../loyalty';
import type { FollowedTexts } from '../../../platform/mail/texts/compose-mail';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import { fill } from '../domain/message-templates';
import { plainLine } from '../domain/order-mail';
import { renderMail, type TypedMail } from './typed-mail';

/** The last day with the points, as a buyer reads it: "12 March 2027". */
const lastDay = (endsAt: Temporal.Instant, locale: string, timeZone: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone }).format(
    endsAt.epochMilliseconds - 1,
  );

/**
 * The mail that reminds a buyer that unused points end (marketing PR 6.7); sent about 30 and 7 days
 * before, with the same words. The texts are in platform/mail/texts/parts/points-mails.ts.
 */
export function pointsEndingMail(input: {
  readonly ending: Pick<EndingPoints, 'points' | 'endsAt' | 'months'>;
  readonly pointsName: string;
  readonly timeZone: string;
  readonly pointsUrl: string;
  readonly locale: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: FollowedTexts | undefined;
  /** The texts an admin put in force (`MAIL_TEXTS`). */
  readonly edited: EditedMailTexts;
}): TypedMail {
  const { ending, pointsUrl, locale, timeZone, translated } = input;
  const count = (value: number | bigint) =>
    new Intl.NumberFormat(numberLocale(locale)).format(value);
  return renderMail(
    'notifications.points-ending',
    (texts) => ({
      name: plainLine(input.pointsName),
      points: count(ending.points),
      day: lastDay(ending.endsAt, locale, timeZone),
      // In the language of the whole mail, so both are in one language.
      months: fill(texts[ending.months === 1 ? 'months-one' : 'months'] ?? '', {
        count: count(ending.months),
      }),
      pointsUrl,
    }),
    translated,
    input.edited,
  );
}
