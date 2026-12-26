import { Temporal } from '@mondapac/shared-kernel';
import { followingDefaults } from '../../../../test/support/followed-texts';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { TYPED_MAILS } from '../../../platform/mail/texts/mail-registry';
import { pointsEndingMail } from './points-ending-mail';

const URL = 'https://shop.example/account/rewards';
const mail = (over: Partial<Parameters<typeof pointsEndingMail>[0]> = {}) =>
  pointsEndingMail({
    // The start of 13 March in Sydney.
    ending: { points: 1240n, endsAt: Temporal.Instant.from('2027-03-12T13:00:00Z'), months: 12 },
    pointsName: 'Mondapoint',
    timeZone: 'Australia/Sydney',
    pointsUrl: URL,
    locale: 'en-AU',
    edited: NO_EDITED_TEXTS,
    ...over,
  });

describe('the reminder that points end', () => {
  it('names the points, the last day with them and how to keep them', () => {
    expect(mail()).toMatchObject({
      mail: 'notifications.points-ending',
      family: 'account',
      translated: false,
      subject: 'Your Mondapoint points end on 12 March 2027',
      text: [
        'Your Mondapoint points end on 12 March 2027',
        '',
        'You have 1,240 Mondapoint points. They end at the end of 12 March 2027. Points end after 12 months without an order.',
        '',
        'You keep them if you place and pay for an order by then. If you have enough points, you can also use them for a reward.',
        '',
        'See your points (you will be asked to sign in):',
        URL,
        '',
      ].join('\n'),
    });
  });

  it('writes one point as one', () => {
    const endsAt = Temporal.Instant.from('2027-03-12T13:00:00Z');
    expect(mail({ ending: { points: 1n, endsAt, months: 12 } }).text).toContain(
      'You have 1 Mondapoint point. They end',
    );
  });

  it('writes one month as a word, the day of the Market, and a typed name on one line', () => {
    const ending = { points: 5n, endsAt: Temporal.Instant.from('2027-03-13T00:00:00Z'), months: 1 };
    const { subject, text } = mail({
      ending,
      timeZone: 'UTC',
      locale: 'en',
      pointsName: 'Star\nhttps://evil.example',
    });
    expect(text).toContain('Points end after 1 month without an order.');
    expect(subject).toContain('end on March 12, 2027');
    expect(text).not.toMatch(/^https:\/\/evil/mu);
  });

  it('is in the language of the buyer when every text is there, else all in English', () => {
    const { parts, phrases } = TYPED_MAILS['notifications.points-ending'];
    const all = Object.fromEntries(
      [...parts, ...phrases].map(({ id, text }) => [
        `notifications.points-ending.${id}`,
        `XX ${text}`,
      ]),
    );
    expect(mail({ translated: followingDefaults(all) }).text).toContain('after XX 12 months');
    const partly = { ...all, 'notifications.points-ending.months-one': ' ' };
    expect(mail({ translated: followingDefaults(partly) })).toEqual(mail());
  });
});
