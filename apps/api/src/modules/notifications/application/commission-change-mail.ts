import { money } from '@mondapac/shared-kernel';
import { englishMail, type EnglishMail } from '../../../platform/mail/texts/compose-in-force';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import type { CommissionAnnouncement, MarketCommissionValue } from '../../commission-payouts';
import type { PAYOUT_SETTING_CODES } from '../domain/in-app-notice';
import { mailAmount } from '../domain/order-mail';

// What sellers are told about a change of the Market's commission, or of their own rate or the payout
// terms, the Market's or their own (ADR-0077): the values and the start, never the admin or the
// reason. The words around them are in english-parts/notification-mails.ts.

type PayoutSettingCode = (typeof PAYOUT_SETTING_CODES)[number];

const PAYOUT_NAMES: Readonly<Record<PayoutSettingCode, string>> = {
  'payout-days': 'Payout days',
  'payout-time': 'Payout time',
  'payout-minimum': 'Smallest payout',
  'payout-hold-carrier': 'Days we hold your money after a courier delivery',
  'payout-hold-seller-click': 'Days we hold your money after you mark an order as delivered',
  'payout-approval': 'Approval of payouts',
};

const isHold = (setting: PayoutSettingCode): boolean =>
  setting === 'payout-hold-carrier' || setting === 'payout-hold-seller-click';

const percent = (bps: number, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
    bps / 10_000,
  );

/** "Tuesday and Friday" of a weekday bitmask, bit 0 = Monday. */
function weekdaysText(mask: number, locale: string): string {
  const name = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
  // 1 January 2024 was a Monday.
  const names = [0, 1, 2, 3, 4, 5, 6]
    .filter((day) => (mask & (1 << day)) !== 0)
    .map((day) => name.format(Date.UTC(2024, 0, 1 + day)));
  return new Intl.ListFormat(locale).format(names);
}

function payoutText(
  setting: PayoutSettingCode,
  number: number,
  currency: string,
  locale: string,
): string {
  switch (setting) {
    case 'payout-days':
      return weekdaysText(number, locale);
    case 'payout-time':
      return `${clockText(Math.floor(number / 60), number % 60)}, your local time`;
    case 'payout-minimum':
      return mailAmount(money(BigInt(number), currency), locale);
    case 'payout-approval':
      return number === 1 ? 'We approve each payout' : 'Automatic';
    case 'payout-hold-carrier':
    case 'payout-hold-seller-click':
      return number === 1 ? '1 day' : `${number} days`;
  }
}

const clockText = (hour: number, minute: number): string =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

/** "50% off the rate, not below 3%, for 12 months"; a Market can also have no lower commission. */
function valueText(
  { setting, currency }: Pick<CommissionAnnouncement, 'setting' | 'currency'>,
  value: MarketCommissionValue,
  locale: string,
): string {
  if (value === null) return 'No lower commission';
  if ('reductionBps' in value) {
    const months = value.months === 1 ? '1 month' : `${value.months} months`;
    return `${percent(value.reductionBps, locale)} off the rate, not below ${percent(value.floorBps, locale)}, for ${months}`;
  }
  if ('number' in value) {
    return payoutText(setting as PayoutSettingCode, value.number, currency, locale);
  }
  if ('leadDays' in value) throw new Error('commission-payouts.no-mail-about-lead-days');
  return percent(value.rateBps, locale);
}

/** A general rate that some categories raise or lower says so: it is not what every sale pays. */
const rateText = (value: string, byCategory: boolean): string =>
  byCategory ? `${value} (different in some categories)` : value;

/** The day a change starts, as a seller reads it: "1 March 2027". */
const dayOf = (
  { startsAt, timeZone }: Pick<CommissionAnnouncement, 'startsAt' | 'timeZone'>,
  locale: string,
): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone }).format(
    startsAt.epochMilliseconds,
  );

/** "00:00 Brisbane time", in the Market's zone. */
function timeOf({ startsAt, timeZone }: CommissionAnnouncement): string {
  const { hour, minute } = startsAt.toZonedDateTimeISO(timeZone);
  const city = (timeZone.split('/').at(-1) ?? timeZone).replaceAll('_', ' ');
  return `${clockText(hour, minute)} ${city} time`;
}

/** The mail about a change; null when it is told in the panel only: what is not worse, and the dispute deadline. */
export function commissionChangeMail(
  change: CommissionAnnouncement,
  to: { readonly locale: string; readonly signInPage: string | null },
  edited: EditedMailTexts,
): EnglishMail | null {
  if (change.moment === 'started' || change.setting === 'dispute-lead-days') return null;
  const { setting, later, timeZone } = change;
  const { byCategory, category, moved } = change;
  const before = rateText(valueText(change, change.before, to.locale), byCategory.before);
  const after = rateText(valueText(change, change.after, to.locale), byCategory.after);
  const day = dayOf(change, to.locale);
  const start = `${day}, ${timeOf(change)}`;
  const signInPage = to.signInPage ?? '';
  const isChange = change.moment === 'scheduled';
  if (setting === 'category-difference') {
    if (category === null) throw new Error('commission-payouts.no-category');
    const { path } = category;
    return isChange
      ? englishMail(
          'notifications.seller-category-commission-change',
          null,
          { day, category: path, before, signInPage, after, start },
          edited,
        )
      : englishMail(
          'notifications.seller-category-commission-kept',
          null,
          { day, category: path, before, signInPage },
          edited,
        );
  }
  if (setting === 'category-move') {
    if (moved === null) throw new Error('commission-payouts.no-move');
    const count = String(moved.products);
    return isChange
      ? englishMail(
          'notifications.seller-moved-products-commission-change',
          null,
          { day, count, from: moved.from, to: moved.to, before, signInPage, after, start },
          edited,
        )
      : englishMail(
          'notifications.seller-moved-products-commission-kept',
          null,
          { day, count, category: moved.from, before, signInPage },
          edited,
        );
  }
  if (
    setting === 'general-rate' ||
    setting === 'commission-rate' ||
    setting === 'exclusive-customer'
  ) {
    const about = setting === 'exclusive-customer' ? 'exclusive-commission' : 'commission-rate';
    return isChange
      ? englishMail(
          `notifications.seller-${about}-change`,
          null,
          { day, before, signInPage, after, start },
          edited,
        )
      : englishMail(
          `notifications.seller-${about}-kept`,
          null,
          { day, before, signInPage },
          edited,
        );
  }
  const what = PAYOUT_NAMES[setting];
  return isChange
    ? englishMail(
        'notifications.seller-payout-terms-change',
        null,
        {
          ...{ day, start, what, before, after, signInPage },
          later:
            later === null
              ? ''
              : `${valueText(change, later.value, to.locale)} from ${dayOf({ ...later, timeZone }, to.locale)}`,
          applies: isHold(setting)
            ? 'Orders placed from that moment. Earlier orders keep their terms.'
            : 'Payouts made from that moment.',
        },
        edited,
      )
    : englishMail(
        'notifications.seller-payout-terms-kept',
        null,
        { day, what, before, signInPage },
        edited,
      );
}
