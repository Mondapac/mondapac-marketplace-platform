import { Temporal } from '@mondapac/shared-kernel';
import type { MailToCheck } from '../../../platform/mail/mail-blocks';
import { stoppingBlock, type OpenMailBlock } from '../domain/mail-block';
import {
  MAILS,
  mailDefinition,
  type RegisteredMailId,
} from '../../../platform/mail/texts/mail-registry';
import { needOf } from './mail-delivery-flow';

const NOW = Temporal.Instant.from('2027-01-10T02:00:00Z');
const ago = (hours: number, reason: OpenMailBlock['reason']): OpenMailBlock => ({
  reason,
  lastEventAt: NOW.subtract({ hours }),
});
type Mail = Pick<MailToCheck, 'mail' | 'family'>;
const ORDER: Mail = { mail: 'notifications.order-confirmation', family: 'account' };
const RESET: Mail = { mail: 'identity.mail.reset-password.customer', family: 'account' };
const STAFF: Mail = { mail: 'notifications.offer-queue-backlog-alert', family: 'account' };
const CAMPAIGN: Mail = { mail: 'notifications.campaign-email', family: 'marketing' };
const REMINDER: Mail = { mail: 'notifications.cart-reminder-first', family: 'account' };
const DAY = 24;
const stopping = (mail: Mail, blocks: readonly OpenMailBlock[], now: Temporal.Instant) =>
  stoppingBlock(needOf(mail), blocks, now);

it('lets every mail go to an address nothing stands against', () => {
  for (const mail of [ORDER, RESET, STAFF, CAMPAIGN, REMINDER]) {
    expect(stopping(mail, [], NOW)).toBeNull();
  }
});

it('stops every mail for 180 days after a bounce, and what somebody waits for only a day', () => {
  const at = (hours: number) =>
    [ORDER, CAMPAIGN, REMINDER, RESET, STAFF].map((mail) =>
      stopping(mail, [ago(hours, 'bounce')], NOW),
    );
  expect(at(1)).toEqual(['bounce', 'bounce', 'bounce', 'bounce', 'bounce']);
  expect(at(DAY)).toEqual(['bounce', 'bounce', 'bounce', null, null]);
  expect(at(180 * DAY - 1)).toEqual(['bounce', 'bounce', 'bounce', null, null]);
  expect(at(180 * DAY)).toEqual([null, null, null, null, null]);
});

it('stops only offers after a complaint, however old it is', () => {
  const complaint = [ago(700 * DAY, 'complaint')];
  expect(stopping(CAMPAIGN, complaint, NOW)).toBe('complaint');
  expect(stopping(REMINDER, complaint, NOW)).toBe('complaint');
  for (const mail of [ORDER, RESET, STAFF]) expect(stopping(mail, complaint, NOW)).toBeNull();
});

it('counts every warning about an account and every invitation as awaited', () => {
  const ids = Object.keys(MAILS) as RegisteredMailId[];
  const security = ids.filter((id) => mailDefinition(id).topic === 'security');
  expect(security.length).toBeGreaterThan(5);
  const invitations = ids.filter((id) => id.includes('invitation'));
  expect(invitations.length).toBeGreaterThan(2);
  for (const mail of [...security, ...invitations]) {
    expect([mail, needOf({ mail, family: 'account' })]).toEqual([mail, 'awaited']);
  }
});
