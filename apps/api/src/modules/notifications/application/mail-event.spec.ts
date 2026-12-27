import type { Temporal } from '@mondapac/shared-kernel';
import { SES_SERVER, sesEvent } from '../../../../test/support/sns-fakes';
import { awsInstant, readMailEvent } from './mail-event';

describe.each(['AU', 'ZZ'])('an event of Amazon SES for market %s', (marketId) => {
  const origin = { ...SES_SERVER, marketId };
  const read = (change: Parameters<typeof sesEvent>[1]) =>
    readMailEvent(sesEvent(marketId, change), origin);

  it('names the address our mail went to, never the ones a mail server wrote', () => {
    for (const [type, reason] of [
      ['Bounce', 'bounce'],
      ['Complaint', 'complaint'],
    ] as const) {
      const event = read({ type });
      expect(event).toMatchObject({ kind: 'block', reason, address: 'someone@example.test' });
      expect(event).toMatchObject({ toStaff: false });
      expect(String((event as { sentAt: Temporal.Instant }).sentAt)).toBe('2027-01-10T01:00:00Z');
    }
    expect(read({ recipient: 'admin' })).toMatchObject({ toStaff: true });
    expect(read({ recipient: 'support' })).toMatchObject({ toStaff: true });
  });

  it.each<[string, Parameters<typeof sesEvent>[1]]>([
    ['another-kind', { type: 'Delivery' }],
    ['another-account', { mail: { sendingAccountId: '999999999999' } }],
    ['another-configuration-set', { tags: { 'ses:configuration-set': ['other'] } }],
    ['another-market', { tags: { market: ['XX'] } }],
    ['another-market', { tags: { market: [marketId, 'XX'] } }],
    ['another-market', { tags: { market: undefined } }],
    ['not-permanent', { detail: { bounceType: 'Transient' } }],
    ['not-permanent', { detail: { bounceType: 'Undetermined' } }],
    ['not-spam', { type: 'Complaint', detail: { complaintFeedbackType: 'not-spam' } }],
    ['not-one-recipient', { to: [] }],
    ['not-one-recipient', { to: ['a@example.test', 'b@example.test'] }],
    ['not-one-recipient', { to: 'a@example.test' }],
    ['not-one-recipient', { sentAt: 'yesterday' }],
  ])('leaves out as %s: %j', (why, change) => {
    expect(read(change)).toEqual({ kind: 'ignored', why });
  });

  it('tells when Amazon’s own list of the account stopped the mail', () => {
    for (const bounceSubType of ['OnAccountSuppressionList', 'OnTenantSuppressionList']) {
      expect(read({ detail: { bounceSubType } })).toEqual({ kind: 'account-list' });
    }
    expect(
      read({ type: 'Complaint', detail: { complaintSubType: 'OnAccountSuppressionList' } }),
    ).toEqual({ kind: 'account-list' });
    // Amazon's list of all its customers: the mailbox really does not exist.
    expect(read({ detail: { bounceSubType: 'Suppressed' } })).toMatchObject({ kind: 'block' });
  });

  it('reads anything else as no event', () => {
    for (const text of ['Successfully validated SNS topic', 'null', '[]', '1', '{"mail":1}']) {
      expect(readMailEvent(text, origin)).toMatchObject({ kind: 'ignored' });
    }
  });
});

it('reads only an instant as AWS writes it', () => {
  expect(awsInstant('2027-01-10T01:00:00.123Z')?.toString()).toBe('2027-01-10T01:00:00.123Z');
  for (const value of [
    '2027-01-10',
    '2027-13-10T01:00:00Z',
    '2027-01-10T01:00:00+01:00',
    1,
    null,
  ]) {
    expect(awsInstant(value)).toBeNull();
  }
});
