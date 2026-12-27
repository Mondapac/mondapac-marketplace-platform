import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { CommissionAnnouncement } from '../../src/modules/commission-payouts';
import { commissionChangeMail } from '../../src/modules/notifications/application/commission-change-mail';
import type { EnglishMail } from '../../src/platform/mail/texts/compose-in-force';
import { NO_EDITED_TEXTS } from '../../src/platform/mail/texts/mail-texts-in-force';

const RATE: CommissionAnnouncement = {
  versionId: '01990000-0000-7000-8000-000000000091' as Id<'MarketCommissionVersion'>,
  setting: 'general-rate',
  moment: 'scheduled',
  before: { rateBps: 1500 },
  after: { rateBps: 1650 },
  startsAt: Temporal.Instant.from('2027-02-28T14:00:00Z'),
  timeZone: 'Australia/Brisbane',
};
const RULE: CommissionAnnouncement = {
  ...RATE,
  setting: 'exclusive-customer',
  before: { reductionBps: 5000, floorBps: 300, months: 12 },
  after: { reductionBps: 4000, floorBps: 300, months: 1 },
};

/** The four mails to sellers about the Market's commission (ADR-0077), and one without a rule before. */
export function commissionChangeMails(signInPage: string): Readonly<Record<string, EnglishMail>> {
  const mail = (change: CommissionAnnouncement) => {
    const composed = commissionChangeMail(change, { locale: 'en-AU', signInPage }, NO_EDITED_TEXTS);
    if (composed === null) throw new Error('no mail for this moment');
    return composed;
  };
  return {
    'commission-rate:change': mail(RATE),
    'commission-rate:kept': mail({ ...RATE, moment: 'cancelled' }),
    'exclusive-commission:change': mail(RULE),
    'exclusive-commission:ended': mail({ ...RULE, after: null }),
    'exclusive-commission:kept': mail({ ...RULE, moment: 'cancelled' }),
  };
}
