import { Temporal } from '@mondapac/shared-kernel';
import type { MailBlockReason } from '../../../platform/mail/mail-blocks';
import { SES_MARKET_TAG, SES_RECIPIENT_TAG } from '../../../platform/mail/ses/ses-tags';

// What Amazon SES tells about a mail we sent ("event publishing", bounces and complaints), read from a
// message whose signature was checked. The recipients a mail server names in its answer are never
// read: whoever runs that server chooses them. The address is the one our own mail went to.

/** Who we are at Amazon SES; an event of anybody else is not ours. */
export interface MailEventOrigin {
  readonly accountId: string;
  readonly configurationSet: string;
  readonly marketId: string;
}

export type MailEvent =
  | {
      readonly kind: 'block';
      readonly reason: MailBlockReason;
      readonly address: string;
      /** When our mail left. */
      readonly sentAt: Temporal.Instant;
      /** Whether the mail was for one of our own people. */
      readonly toStaff: boolean;
    }
  /** Amazon's own list of the account stopped the mail: that list must be off (runbook). */
  | { readonly kind: 'account-list' }
  | { readonly kind: 'ignored'; readonly why: MailEventIgnored };

export type MailEventIgnored =
  | 'not-an-event'
  | 'another-kind'
  | 'another-account'
  | 'another-configuration-set'
  | 'another-market'
  | 'not-permanent'
  | 'not-spam'
  | 'not-one-recipient';

const ACCOUNT_LISTS: readonly unknown[] = ['OnAccountSuppressionList', 'OnTenantSuppressionList'];

const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
/** The one value of a tag; Amazon answers each tag as a list. */
const tagOf = (tags: Readonly<Record<string, unknown>>, name: string): unknown => {
  const values = Object.hasOwn(tags, name) ? tags[name] : undefined;
  return Array.isArray(values) && values.length === 1 ? (values[0] as unknown) : undefined;
};

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
/** An instant exactly as AWS writes it; null for anything else. */
export function awsInstant(value: unknown): Temporal.Instant | null {
  if (typeof value !== 'string' || !INSTANT.test(value)) return null;
  try {
    return Temporal.Instant.from(value);
  } catch {
    return null;
  }
}

const ignored = (why: MailEventIgnored): MailEvent => ({ kind: 'ignored', why });

export function readMailEvent(text: string, origin: MailEventOrigin): MailEvent {
  let event: Readonly<Record<string, unknown>>;
  try {
    event = recordOf(JSON.parse(text));
  } catch {
    // Amazon tries a new event destination with a plain sentence.
    return ignored('not-an-event');
  }
  const { eventType } = event;
  if (eventType !== 'Bounce' && eventType !== 'Complaint') return ignored('another-kind');
  const mail = recordOf(event.mail);
  if (mail.sendingAccountId !== origin.accountId) return ignored('another-account');
  const tags = recordOf(mail.tags);
  if (tagOf(tags, 'ses:configuration-set') !== origin.configurationSet) {
    return ignored('another-configuration-set');
  }
  if (tagOf(tags, SES_MARKET_TAG) !== origin.marketId) return ignored('another-market');

  const detail = recordOf(eventType === 'Bounce' ? event.bounce : event.complaint);
  const subType = eventType === 'Bounce' ? detail.bounceSubType : detail.complaintSubType;
  if (ACCOUNT_LISTS.includes(subType)) return { kind: 'account-list' };
  if (eventType === 'Bounce' && detail.bounceType !== 'Permanent') return ignored('not-permanent');
  if (eventType === 'Complaint' && detail.complaintFeedbackType === 'not-spam') {
    return ignored('not-spam');
  }
  const to = mail.destination;
  const sentAt = awsInstant(mail.timestamp);
  if (!Array.isArray(to) || to.length !== 1 || typeof to[0] !== 'string' || sentAt === null) {
    return ignored('not-one-recipient');
  }
  const recipient = tagOf(tags, SES_RECIPIENT_TAG);
  return {
    kind: 'block',
    reason: eventType === 'Bounce' ? 'bounce' : 'complaint',
    address: to[0],
    sentAt,
    toStaff: recipient === 'admin' || recipient === 'support',
  };
}
