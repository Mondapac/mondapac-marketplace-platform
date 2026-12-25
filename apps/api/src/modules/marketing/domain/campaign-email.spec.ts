import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  audienceLimitOf,
  blockersOf,
  changeUnder,
  mayApprove,
  needsApproval,
  noRecipients,
  parseEmailTerms,
  parseSendAt,
  sameTerms,
  sendByOf,
  unapprovedAudienceOf,
  type EmailSurroundings,
} from './campaign-email';
import { layoutIssues } from '../application/campaign-email-text';

// The rules of a campaign email: what may be written, when it may go and when a second person or a
// new look is needed.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const at = (iso: string) => Temporal.Instant.from(iso);
const NOW = at('2027-02-10T00:00:00Z');
const CAMPAIGN = { status: 'PLANNED' as const, endsAt: at('2027-03-01T00:00:00Z') };
const LINK = { path: '/offers', active: true };
const LINK_ID = id<'CampaignLink'>(1);

const TEXTS = {
  subject: 'Your Ramadan table is ready',
  heading: 'Your Ramadan table is ready',
  paragraphs: ['Dates, bread and sweets from shops near you.', 'If you cook at home, start here.'],
  button: 'See the offers',
};
const FARSI = {
  subject: 'سفره‌ی رمضان شما آماده است',
  heading: 'سفره‌ی رمضان شما آماده است',
  paragraphs: ['خرما، نان و شیرینی از فروشگاه‌های نزدیک شما.'],
  button: 'دیدن پیشنهادها',
};
const terms = (change: object = {}) => ({
  kind: 'offers',
  texts: { en: TEXTS },
  linkId: LINK_ID,
  groupId: null,
  ...change,
});
const PUSH = { title: 'Your table is ready', body: 'Dates and sweets from shops near you.' };
const pushTerms = (change: object = {}, texts: object = { en: PUSH }) =>
  terms({ channel: 'push', texts, ...change });
const issuesOf = (raw: object, languages = ['en', 'fa']) => {
  const parsed = parseEmailTerms(raw, languages);
  return parsed.ok ? [] : parsed.error.map(({ path, code }) => `${path} ${code}`);
};
const withText = (change: object) => terms({ texts: { en: { ...TEXTS, ...change } } });

describe('the terms of a campaign email', () => {
  it('takes texts in the languages of the Market and trims them', () => {
    const parsed = parseEmailTerms(
      terms({ texts: { fa: FARSI, en: { ...TEXTS, heading: `  ${TEXTS.heading} ` } } }),
      ['en', 'fa'],
    );
    expect(parsed).toEqual({
      ok: true,
      value: {
        channel: 'email',
        kind: 'offers',
        texts: { en: TEXTS, fa: FARSI },
        linkId: LINK_ID,
        groupId: null,
      },
    });
  });

  it('needs the default language and refuses one the Market does not write', () => {
    expect(issuesOf(terms({ texts: { fa: FARSI } }))).toEqual(['texts.en required']);
    expect(issuesOf(terms({ texts: { en: TEXTS, tr: TEXTS } }))).toEqual(['texts language']);
    expect(issuesOf(terms({ kind: 'cart-reminders' }))).toEqual(['kind value']);
    expect(issuesOf(terms({ linkId: 'x', groupId: 'y' }))).toEqual([
      'linkId required',
      'groupId value',
    ]);
  });

  it.each([
    ['a web address', 'See https://evil.example now', 'address'],
    ['a bare domain', 'See mondapac.com.au now', 'address'],
    ['a domain of another script', 'See evil.\u092d\u093e\u0930\u0924 now', 'address'],
    ['a joiner after the dot', 'See evil.\u200ccom now', 'address'],
    ['a joiner in the domain', 'See evil.c\u200dom now', 'address'],
    ['a variation selector after the dot', 'See evil.\ufe0fcom now', 'address'],
    ['an ideographic dot', 'See evil\u3002com now', 'address'],
    ['a full-width dot', 'See evil\uff0ecom now', 'address'],
    ['a symbol host', 'See i\u2764.ws now', 'address'],
    ['an IPv4 address', 'See 203.0.113.5/pay', 'address'],
    ['a mail address', 'Write to a@b.example', 'address'],
    ['a line break', 'One\nTwo', 'characters'],
    ['a line separator', 'One\u2028Two', 'characters'],
    ['a direction override', 'One \u202Eowt', 'characters'],
    ['a zero-width space', 'One\u200Btwo', 'characters'],
    ['nothing', '  ', 'required'],
    ['too much', 'x'.repeat(501), 'too-long'],
  ])('refuses %s in a paragraph', (_name, paragraph, code) => {
    expect(issuesOf(withText({ paragraphs: [paragraph] }))).toEqual([
      `texts.en.paragraphs.0 ${code}`,
    ]);
  });

  it('allows one to four paragraphs, and prices and times with a dot', () => {
    expect(issuesOf(withText({ paragraphs: [] }))).toEqual(['texts.en.paragraphs count']);
    expect(issuesOf(withText({ paragraphs: Array(5).fill('Text') }))).toEqual([
      'texts.en.paragraphs count',
    ]);
    expect(issuesOf(withText({ paragraphs: ['Bread for $3.50. Open until 9.30 pm.'] }))).toEqual(
      [],
    );
  });

  it('refuses a heading and a button the mail layout would not take as such', () => {
    expect(issuesOf(withText({ heading: 'Ready?' }))).toEqual(['texts.en.heading end-mark']);
    expect(issuesOf(withText({ button: 'Offers: all' }))).toEqual(['texts.en.button characters']);
  });

  it('finds the paragraphs the mail layout would turn into something else', () => {
    expect(layoutIssues(TEXTS, 't')).toEqual([]);
    expect(layoutIssues(FARSI, 't')).toEqual([]);
    const odd = ['--', 'Items:', 'Price: 5 dollars', 'Never share this code with anyone.'];
    expect(layoutIssues({ ...TEXTS, paragraphs: ['Fine.', ...odd] }, 't')).toEqual(
      odd.map((_line, index) => ({ path: `t.paragraphs.${index + 1}`, code: 'layout' })),
    );
  });

  it('finds lines that only together become something else, such as a sign-in code', () => {
    const paragraphs = ['Your sign-in code:', 'AB 1234'];
    expect(layoutIssues({ ...TEXTS, paragraphs }, 't')).toEqual([
      { path: 't.paragraphs', code: 'layout' },
    ]);
  });

  it('is an email without a channel, and refuses one it does not know', () => {
    expect(parseEmailTerms(terms(), ['en'])).toMatchObject({ value: { channel: 'email' } });
    expect(issuesOf(terms({ channel: 'sms' }))).toEqual(['channel value']);
    expect(issuesOf(terms({ channel: null }))).toEqual(['channel value']);
  });

  it('takes the title and the text of a notification, and nothing of an email', () => {
    expect(
      parseEmailTerms(pushTerms({}, { en: { title: ' Hello ', body: PUSH.body, subject: 'x' } }), [
        'en',
      ]),
    ).toEqual({
      ok: true,
      value: {
        channel: 'push',
        kind: 'offers',
        texts: { en: { title: 'Hello', body: PUSH.body } },
        linkId: LINK_ID,
        groupId: null,
      },
    });
    expect(issuesOf(pushTerms({}, { fa: PUSH }))).toEqual(['texts.en required']);
    expect(issuesOf(pushTerms({}, { en: TEXTS }))).toEqual([
      'texts.en.title type',
      'texts.en.body type',
    ]);
    expect(
      issuesOf(pushTerms({}, { en: { title: 'a'.repeat(51), body: 'b'.repeat(121) } })),
    ).toEqual(['texts.en.title too-long', 'texts.en.body too-long']);
    expect(
      issuesOf(pushTerms({}, { en: { title: 'Go to shop.example', body: 'One\nTwo' } })),
    ).toEqual(['texts.en.title address', 'texts.en.body characters']);
  });

  it('knows a changed notification', () => {
    const parsed = parseEmailTerms(pushTerms(), ['en']);
    const other = parseEmailTerms(pushTerms({}, { en: { ...PUSH, body: 'Other.' } }), ['en']);
    if (!parsed.ok || !other.ok) throw new Error('terms');
    expect(sameTerms(parsed.value, parsed.value)).toBe(true);
    expect(sameTerms(parsed.value, other.value)).toBe(false);
  });

  it('knows the same terms whatever the order of the languages', () => {
    const base = {
      channel: 'email' as const,
      kind: 'offers' as const,
      linkId: LINK_ID,
      groupId: null,
    };
    expect(
      sameTerms(
        { ...base, texts: { en: TEXTS, fa: FARSI } },
        { ...base, texts: { fa: FARSI, en: TEXTS } },
      ),
    ).toBe(true);
    expect(
      sameTerms(
        { ...base, texts: { en: TEXTS } },
        { ...base, texts: { en: { ...TEXTS, button: 'Go' } } },
      ),
    ).toBe(false);
  });
});

describe('the time of a campaign email', () => {
  it('is in the future and before the campaign ends', () => {
    const codeOf = (raw: unknown) => {
      const parsed = parseSendAt(raw, CAMPAIGN, NOW);
      return parsed.ok ? 'ok' : parsed.error[0]!.code;
    };
    expect(codeOf('2027-02-10T00:00:01Z')).toBe('ok');
    expect(codeOf('2027-02-10T00:00:00Z')).toBe('past');
    expect(codeOf('2027-03-01T00:00:00Z')).toBe('after-campaign');
    expect(codeOf('tomorrow')).toBe('value');
  });

  it('ends after three days, or with the campaign when that is sooner', () => {
    expect(sendByOf(NOW, CAMPAIGN).toString()).toBe('2027-02-13T00:00:00Z');
    expect(sendByOf(at('2027-02-28T00:00:00Z'), CAMPAIGN)).toEqual(CAMPAIGN.endsAt);
  });
});

describe('what an email needs before it is scheduled', () => {
  const email = {
    contentVersion: 3,
    count: { mode: 'live' as const, contentVersion: 3, audience: 20, groupVersion: null, at: NOW },
    sample: { contentVersion: 3, linkPath: '/offers', at: NOW },
  };
  const around: EmailSurroundings = {
    mode: 'live',
    senderReady: true,
    campaign: CAMPAIGN,
    link: LINK,
    now: NOW,
  };

  it('is nothing once it is counted, tested and everything around it is on', () => {
    expect(blockersOf(email, around)).toEqual([]);
  });

  it.each([
    ['switched-off', {}, { mode: 'off' }],
    ['sender-unconfigured', {}, { senderReady: false }],
    ['campaign-not-planned', {}, { campaign: { ...CAMPAIGN, status: 'DRAFT' } }],
    ['campaign-not-planned', {}, { campaign: { ...CAMPAIGN, endsAt: NOW } }],
    ['link-off', {}, { link: { ...LINK, active: false } }],
    ['not-counted', { count: null }, {}],
    ['not-counted', { count: { ...email.count, contentVersion: 2 } }, {}],
    ['not-counted', { count: { ...email.count, at: NOW.subtract({ hours: 24 }) } }, {}],
    ['not-counted', {}, { mode: 'test' }],
    ['no-recipients', { count: { ...email.count, audience: 0 } }, {}],
    ['no-sample', { sample: null }, {}],
    ['no-sample', { sample: { ...email.sample, contentVersion: 2 } }, {}],
    ['no-sample', { sample: { ...email.sample, linkPath: '/old' } }, {}],
  ] as const)('says %s', (blocker, change, other) => {
    expect(blockersOf({ ...email, ...change }, { ...around, ...other })).toEqual([blocker]);
  });

  it('takes an old count at the approval', () => {
    const old = { ...email, count: { ...email.count, at: NOW.subtract({ hours: 100 }) } };
    expect(blockersOf(old, around, true)).toEqual([]);
  });
});

describe('the second person', () => {
  it('is needed above the limit, the emails around it counted in', () => {
    expect(needsApproval(1000, 0, 1000)).toBe(false);
    expect(needsApproval(1001, 0, 1000)).toBe(true);
    expect(needsApproval(400, 700, 1000)).toBe(true);
  });

  it('is neither who wrote it last nor who scheduled it', () => {
    const email = {
      lastEditedByAccountId: id<'Account'>(1),
      scheduledByAccountId: id<'Account'>(2),
    };
    expect([1, 2, 3].map((n) => mayApprove(email, id<'Account'>(n)))).toEqual([false, false, true]);
  });

  it('leaves room for new customers, but never above the limit without an approval', () => {
    expect(audienceLimitOf(100, 'approved')).toBe(150);
    expect(audienceLimitOf(10_000, 'approved')).toBe(11_000);
    expect(audienceLimitOf(900, { others: 0, approvalAbove: 1000 })).toBe(990);
    expect(audienceLimitOf(980, { others: 0, approvalAbove: 1000 })).toBe(1000);
    expect(audienceLimitOf(300, { others: 690, approvalAbove: 1000 })).toBe(310);
  });
});

describe('what an email without an approval counts for', () => {
  const count = {
    mode: 'live' as const,
    contentVersion: 1,
    audience: 5,
    groupVersion: null,
    at: NOW,
  };
  it('is all it may reach, and at the end those it reached', () => {
    const email = { count, audienceLimit: 55, results: null };
    expect(unapprovedAudienceOf(email)).toBe(55);
    expect(unapprovedAudienceOf({ ...email, audienceLimit: null })).toBe(5);
    expect(unapprovedAudienceOf({ ...email, results: { ...noRecipients(), SENT: 7 } })).toBe(7);
  });
});

describe('a change under an email', () => {
  const email = {
    groupId: id<'CustomerGroup'>(7),
    sample: { contentVersion: 1, linkPath: '/offers', at: NOW },
    count: { mode: 'live' as const, contentVersion: 1, audience: 5, groupVersion: 4, at: NOW },
  };
  const same = { campaign: CAMPAIGN, link: LINK, groupVersion: 4, mode: 'live' as const };

  it.each([
    [null, {}],
    ['campaign-changed', { campaign: { status: 'DRAFT' } }],
    ['campaign-changed', { campaign: null }],
    ['link-changed', { link: { ...LINK, path: '/other' } }],
    ['link-changed', { link: { ...LINK, active: false } }],
    ['mode-changed', { mode: 'test' }],
    ['group-changed', { groupVersion: 5 }],
    ['group-changed', { groupVersion: null }],
  ] as const)('is %s', (halt, change) => {
    expect(changeUnder(email, { ...same, ...change })).toBe(halt);
  });

  it('does not ask about a group the email does not have', () => {
    const everybody = { ...email, groupId: null, count: { ...email.count, groupVersion: null } };
    expect(changeUnder(everybody, { ...same, groupVersion: null })).toBeNull();
  });
});
