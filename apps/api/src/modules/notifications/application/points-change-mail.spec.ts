import { followingDefaults } from '../../../../test/support/followed-texts';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { NoticeChange, NoticeReward, ProgramNotice } from '../../loyalty';
import { checkEditedText } from '../../../platform/mail/texts/edited-text';
import { TYPED_MAILS } from '../../../platform/mail/texts/mail-registry';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { pointsChangeMail } from './points-change-mail';

const URL = 'https://shop.example/account/rewards';
const notice = (
  changes: readonly NoticeChange[],
  over: Partial<ProgramNotice> = {},
): ProgramNotice => ({
  version: 2,
  // The start of 26 February in Sydney.
  startsAt: Temporal.Instant.from('2027-02-25T13:00:00Z'),
  timeZone: 'Australia/Sydney',
  currency: 'AUD',
  pointsName: 'Mondapoint',
  changes,
  planNames: new Map([
    ['silver', 'Silver'],
    ['gold', 'Gold'],
  ]),
  ...over,
});
const mail = (
  changes: readonly NoticeChange[],
  over: Partial<ProgramNotice> = {},
  locale = 'en-AU',
) =>
  pointsChangeMail({
    notice: notice(changes, over),
    pointsUrl: URL,
    locale,
    edited: NO_EDITED_TEXTS,
  });
/** What the mail says of these changes. */
const rows = (...args: Parameters<typeof mail>) =>
  mail(...args)
    .text.split('for you:\n\n')[1]!
    .split('\n\nUntil then')[0]!
    .split('\n');

const rate = (over: Partial<Extract<NoticeChange, { kind: 'RATE' }>> = {}): NoticeChange => ({
  kind: 'RATE',
  planId: 'gold',
  otherPlanIds: [],
  fromMinor: 0n,
  belowMinor: null,
  before: 200,
  after: 175,
  ...over,
});
const reward = (over: Partial<NoticeReward> = {}): NoticeReward => ({
  id: 'r' as Id<'LoyaltyReward'>,
  on: true,
  points: 500,
  perMonth: null,
  perYear: null,
  benefit: { kind: 'COUPON', amountMinor: 500n, minSpendMinor: 4000n, days: 30 },
  ...over,
});
const plan = (planId: string, months: number, free: number | null): NoticeReward['benefit'] => ({
  kind: 'PLAN',
  planId: planId as Id<'MembershipPlan'>,
  months,
  freeDeliveriesPerMonth: free,
});
const worse = (before: NoticeReward, after: Partial<NoticeReward>): NoticeChange => ({
  kind: 'REWARD_WORSE',
  before,
  after: { ...before, ...after },
});

describe('the mail about a change of the points program', () => {
  it('is the text the owner approved', () => {
    const composed = mail([
      rate(),
      worse(reward(), { points: 600 }),
      { kind: 'REWARD_REMOVED', reward: reward({ benefit: plan('silver', 1, null) }) },
      { kind: 'LIFE', before: 12, after: 9 },
    ]);
    expect(composed).toMatchObject({
      mail: 'notifications.points-change',
      translated: false,
      subject: 'Your Mondapoint points will change',
      family: 'account',
      text: [
        'Your Mondapoint points will change',
        '',
        'Some rules of Mondapoint change on 26 February 2027. This is what changes for you:',
        '',
        'Gold: 1.75 points for every $1.00 instead of 2',
        '$5.00 off over $40.00: 600 points instead of 500',
        '1 month of Silver: no longer offered',
        'Points end after 9 months without a purchase instead of 12',
        '',
        'Until then nothing changes. You can use your points as before.',
        '',
        'See your points (you will be asked to sign in):',
        URL,
        '',
      ].join('\n'),
    });
  });

  it('says which buyers and which orders a rate is for', () => {
    const others = { planId: null, otherPlanIds: ['silver', 'retired', 'gold'] };
    expect(
      rows([
        rate({ planId: null, after: 100 }),
        rate({ ...others, belowMinor: 15000n }),
        rate({ fromMinor: 15000n }),
        rate({ planId: 'retired', fromMinor: 5000n, belowMinor: 15000n }),
        rate({ planId: 'retired-too', fromMinor: 5000n, belowMinor: 15000n }),
      ]),
    ).toEqual([
      'All buyers: 1 point for every $1.00 instead of 2',
      'All buyers except Silver, Gold, older plans, orders under $150.00: 1.75 points for every $1.00 instead of 2',
      'Gold, orders of $150.00 or more: 1.75 points for every $1.00 instead of 2',
      'An older plan, orders of $50.00 or more and under $150.00: 1.75 points for every $1.00 instead of 2',
    ]);
  });

  it('says every way a reward gets worse, and only those', () => {
    const month = reward({ perMonth: 5, benefit: plan('gold', 2, 3) });
    expect(
      rows([
        worse(reward(), {
          benefit: { kind: 'COUPON', amountMinor: 400n, minSpendMinor: 0n, days: 14 },
        }),
        worse(reward({ benefit: { kind: 'FREE_DELIVERY', minSpendMinor: 0n, days: 30 } }), {
          perMonth: 1,
          perYear: 6,
          benefit: { kind: 'FREE_DELIVERY', minSpendMinor: 3000n, days: 60 },
        }),
        worse(month, { perMonth: 2, perYear: 1, benefit: plan('gold', 2, 1) }),
        worse(month, { points: 501, benefit: plan('gold', 2, 4) }),
        worse(month, { benefit: plan('silver', 2, null) }),
        worse(reward({ points: 1000, benefit: { kind: 'STORE_CREDIT', amountMinor: 500n } }), {
          points: 1200,
        }),
        { kind: 'LIFE', before: 12, after: 1 },
      ]),
    ).toEqual([
      '$4.00 off instead of $5.00 off over $40.00',
      '$4.00 off: use it within 14 days instead of 30',
      'Free delivery over $30.00 instead of Free delivery',
      'Free delivery over $30.00: at most once a month',
      'Free delivery over $30.00: at most 6 times a year',
      '2 months of Gold: at most 2 times a month',
      '2 months of Gold: at most once a year',
      '2 months of Gold: free deliveries a month: 1',
      '2 months of Gold: 501 points instead of 500',
      '2 months of Silver instead of 2 months of Gold',
      '2 months of Silver: free deliveries as in the plan',
      '$5.00 of store credit: 1,200 points instead of 1,000',
      'Points end after 1 month without a purchase instead of 12',
    ]);
  });

  it('writes the money and the day of the Market', () => {
    const yen = { currency: 'JPY', timeZone: 'UTC' };
    expect(rows([rate()], yen, 'en-ZZ')).toEqual(['Gold: 1.75 points for every ¥1 instead of 2']);
    expect(mail([rate()], yen, 'en').text).toContain('change on February 25, 2027.');
  });

  it('keeps a name that an admin typed on one line', () => {
    const composed = mail([rate()], {
      pointsName: 'Star\npoints',
      planNames: new Map([['gold', 'Gold\r\nhttps://evil.example']]),
    });
    expect(composed.subject).toBe('Your Star points points will change');
    expect(composed.text).not.toMatch(/^https:\/\/evil/mu);
  });

  it('is in the language of the buyer when every text is there, else all in English', () => {
    const { parts, phrases } = TYPED_MAILS['notifications.points-change'];
    const all = Object.fromEntries(
      [...parts, ...phrases].map(({ id, text }) => [
        `notifications.points-change.${id}`,
        `XX ${text}`,
      ]),
    );
    const composed = (translated: Record<string, string>) =>
      pointsChangeMail({
        notice: notice([rate()]),
        pointsUrl: URL,
        locale: 'en-AU',
        translated: followingDefaults(translated),
        edited: NO_EDITED_TEXTS,
      });
    expect(composed(all).subject).toBe('XX Your Mondapoint points will change');
    expect(composed(all).text).toContain('\nXX Gold: 1.75');
    // Also a row this mail does not use, and a row that lost a value.
    for (const missing of ['subject', 'opening', 'until-then', 'button-note', 'life', 'rate']) {
      const partly = { ...all, [`notifications.points-change.${missing}`]: ' ' };
      expect(composed(partly)).toEqual(mail([rate()]));
    }
    const lost = { ...all, 'notifications.points-change.rate': 'XX {who}: {after}' };
    expect(composed(lost)).toEqual(mail([rate()]));
  });

  it('keeps the rows of the platform under an edited opening, which nobody can leave out', () => {
    const ID = 'notifications.points-change';
    const texts: Record<string, string> = {};
    for (const { id, lock, text } of TYPED_MAILS[ID].parts) if (lock === null) texts[id] = text;
    const opening = 'From {day} some rules of {name} are new:';
    const edit = { texts: { ...texts, opening }, removed: [], added: [] };
    const checked = checkEditedText(ID, null, edit);
    if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
    const input = { notice: notice([rate()]), pointsUrl: URL, locale: 'en-AU' };
    const edited = { of: () => checked.texts };
    expect(pointsChangeMail({ ...input, edited }).text).toContain(
      'From 26 February 2027 some rules of Mondapoint are new:\n\nGold: 1.75',
    );
    expect(checkEditedText(ID, null, { ...edit, removed: ['opening'] })).toMatchObject({
      fits: false,
      problems: [{ code: 'part.not-removable', part: 'opening' }],
    });
  });
});
