import { englishMail, type EnglishMail } from '../../../platform/mail/texts/compose-in-force';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import type { CommissionAnnouncement, MarketCommissionValue } from '../../commission-payouts';

// What sellers are told about a change of the Market's commission (ADR-0077): the values and the start,
// never the admin or the reason. The words are in english-parts/notification-mails.ts.

const percent = (bps: number, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
    bps / 10_000,
  );

/** "50% off the rate, not below 3%, for 12 months"; a Market can also have no lower commission. */
function valueText(value: MarketCommissionValue, locale: string): string {
  if (value === null) return 'No lower commission';
  if ('reductionBps' in value) {
    const months = value.months === 1 ? '1 month' : `${value.months} months`;
    return `${percent(value.reductionBps, locale)} off the rate, not below ${percent(value.floorBps, locale)}, for ${months}`;
  }
  if ('leadDays' in value) throw new Error('commission-payouts.no-mail-about-lead-days');
  return percent(value.rateBps, locale);
}

/** The day a change starts, as a seller reads it: "1 March 2027". */
const dayOf = ({ startsAt, timeZone }: CommissionAnnouncement, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone }).format(
    startsAt.epochMilliseconds,
  );

/** "00:00 Brisbane time": a change starts at midnight in the Market's zone. */
const timeOf = ({ timeZone }: CommissionAnnouncement): string =>
  `00:00 ${(timeZone.split('/').at(-1) ?? timeZone).replaceAll('_', ' ')} time`;

/** The mail about a change; null when it is told in the panel only: a better value, and the dispute deadline. */
export function commissionChangeMail(
  change: CommissionAnnouncement,
  to: { readonly locale: string; readonly signInPage: string | null },
  edited: EditedMailTexts,
): EnglishMail | null {
  if (change.moment === 'started' || change.setting === 'dispute-lead-days') return null;
  const about = change.setting === 'general-rate' ? 'commission-rate' : 'exclusive-commission';
  const before = valueText(change.before, to.locale);
  const day = dayOf(change, to.locale);
  const signInPage = to.signInPage ?? '';
  return change.moment === 'cancelled'
    ? englishMail(`notifications.seller-${about}-kept`, null, { day, before, signInPage }, edited)
    : englishMail(
        `notifications.seller-${about}-change`,
        null,
        {
          ...{ day, before, signInPage },
          after: valueText(change.after, to.locale),
          start: `${day}, ${timeOf(change)}`,
        },
        edited,
      );
}
