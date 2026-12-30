import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { CommissionAnnouncement } from '../../src/modules/commission-payouts';
import { commissionChangeMail } from '../../src/modules/notifications/application/commission-change-mail';
import type { EnglishMail } from '../../src/platform/mail/texts/compose-in-force';
import { NO_EDITED_TEXTS } from '../../src/platform/mail/texts/mail-texts-in-force';

const RATE: CommissionAnnouncement = {
  versionId: '01990000-0000-7000-8000-000000000091' as Id<'MarketCommissionVersion'>,
  sellerId: null,
  setting: 'general-rate',
  moment: 'scheduled',
  before: { rateBps: 1500 },
  after: { rateBps: 1650 },
  startsAt: Temporal.Instant.from('2027-02-28T14:00:00Z'),
  timeZone: 'Australia/Brisbane',
  later: null,
  currency: 'AUD',
  ...{ category: null, moved: null },
  byCategory: { before: false, after: false },
};
const CATEGORY: CommissionAnnouncement = {
  ...RATE,
  setting: 'category-difference',
  category: {
    id: '01990000-0000-7000-8000-0000000000ca' as Id<'Category'>,
    path: 'Pantry > Dates',
  },
};
const MOVED: CommissionAnnouncement = {
  ...RATE,
  setting: 'category-move',
  moved: { from: 'Pantry > Dates', to: 'Pantry > Sweets', products: 3 },
};
const RULE: CommissionAnnouncement = {
  ...RATE,
  setting: 'exclusive-customer',
  before: { reductionBps: 5000, floorBps: 300, months: 12 },
  after: { reductionBps: 4000, floorBps: 300, months: 1 },
};

const HOLD: CommissionAnnouncement = {
  ...RATE,
  setting: 'payout-hold-carrier',
  before: { number: 7 },
  after: { number: 14 },
};

/** The mails to sellers about the Market's commission and the payout terms (ADR-0077), in every form. */
export function commissionChangeMails(signInPage: string): Readonly<Record<string, EnglishMail>> {
  const mail = (change: CommissionAnnouncement) => {
    const composed = commissionChangeMail(change, { locale: 'en-AU', signInPage }, NO_EDITED_TEXTS);
    if (composed === null) throw new Error('no mail for this moment');
    return composed;
  };
  return {
    'commission-rate:change': mail(RATE),
    'commission-rate:kept': mail({ ...RATE, moment: 'cancelled' }),
    'commission-rate:by-category': mail({ ...RATE, byCategory: { before: true, after: true } }),
    'category-commission:change': mail(CATEGORY),
    'category-commission:kept': mail({ ...CATEGORY, moment: 'cancelled' }),
    'moved-products-commission:change': mail(MOVED),
    'moved-products-commission:kept': mail({ ...MOVED, moment: 'cancelled' }),
    'exclusive-commission:change': mail(RULE),
    'exclusive-commission:ended': mail({ ...RULE, after: null }),
    'exclusive-commission:kept': mail({ ...RULE, moment: 'cancelled' }),
    'payout-terms:change': mail(HOLD),
    'payout-terms:later': mail({
      ...HOLD,
      later: { value: { number: 10 }, startsAt: Temporal.Instant.from('2027-04-30T14:00:00Z') },
    }),
    'payout-terms:days': mail({
      ...HOLD,
      setting: 'payout-days',
      before: { number: 0b10010 },
      after: { number: 0b10 },
    }),
    'payout-terms:minimum': mail({
      ...HOLD,
      setting: 'payout-minimum',
      before: { number: 5000 },
      after: { number: 10_000 },
    }),
    'payout-terms:kept': mail({ ...HOLD, moment: 'cancelled' }),
  };
}
