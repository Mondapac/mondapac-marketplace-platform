import { englishMail, type EnglishMail } from '../../../platform/mail/texts/compose-in-force';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import type {
  OfferQueueBacklogLimits,
  OfferQueueBacklogReason,
} from '../domain/offer-queue-backlog';
import type { SupportMessage, SupportTopic } from '../domain/support-message';

// The mails of this module to admins and to support (docs/modules/notifications/mail-texts.md): each
// function gives the values of one mail; its words are in
// platform/mail/texts/english-parts/notification-mails.ts, or are the ones an admin put in force (`edited`).
// English in every Market, as the panels; no markup. The mail about a changed email text is view-only and
// stays in domain/mail-text-notice.ts.

const plural = (n: number, one: string, other: string): string => `${n} ${n === 1 ? one : other}`;

const businessHours = (n: number): string => plural(n, 'business hour', 'business hours');

/**
 * The wait as the mail states it. The assessment floors to whole hours, so a wait just past the
 * limit floors to the limit itself: "at least" keeps the line true next to "more than the limit".
 */
const waited = (hours: number): string =>
  hours < 1 ? 'less than 1 business hour' : `at least ${businessHours(hours)}`;

function backlogSummary(reason: OfferQueueBacklogReason, limits: OfferQueueBacklogLimits): string {
  const count = `More than ${plural(limits.count, 'Offer is', 'Offers are')} waiting`;
  const age = `the oldest has waited more than ${businessHours(limits.hours)}`;
  if (reason === 'size') return `${count}, the limit in Settings.`;
  if (reason === 'age') {
    return `The oldest Offer has waited more than ${businessHours(limits.hours)}, the limit in Settings.`;
  }
  return `${count}, and ${age} (the limits in Settings).`;
}

function backlogHeadline(reason: OfferQueueBacklogReason, count: number, hours: number): string {
  const offers = plural(count, 'Offer', 'Offers');
  const oldest = hours < 1 ? 'less than 1 business hour' : businessHours(hours);
  if (reason === 'size') return `${offers} waiting`;
  if (reason === 'age') return `oldest waited ${oldest}`;
  return `${offers} waiting, oldest ${oldest}`;
}

/**
 * The Offer review queue is behind (risk-based Offer approval, slice 8b): one mail for one crossing, the
 * same for every recipient. Counts and the Market's id only: no seller, Offer, product or person data, and
 * no link. Reza's review set the wording.
 */
export const offerQueueBacklogMail = (
  facts: {
    readonly reason: OfferQueueBacklogReason;
    readonly limits: OfferQueueBacklogLimits;
    readonly count: number;
    readonly hours: number;
    readonly marketId: string;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'notifications.offer-queue-backlog-alert',
    null,
    {
      headline: backlogHeadline(facts.reason, facts.count, facts.hours),
      summary: backlogSummary(facts.reason, facts.limits),
      marketId: facts.marketId,
      count: String(facts.count),
      hours: waited(facts.hours),
    },
    edited,
  );

const INDEXING_SUMMARY: Readonly<Record<'on' | 'off', string>> = {
  on: 'An admin let search engines such as Google list the buyer site. It takes effect only where the server allows listing and the site shows no sample data.',
  off: 'An admin asked search engines to stop listing the buyer site. Pages already listed drop out over the next days or weeks.',
};

/**
 * The Market's search-engine indexing switch changed (SEO settings phase 3): the new value, the Market's id
 * and the settings version, the same for every recipient. No person, no address and no link; the SEO tab's
 * history names who changed it.
 */
export const seoIndexingChangedMail = (
  facts: {
    readonly indexing: 'on' | 'off';
    readonly version: number;
    readonly marketId: string;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'notifications.seo-indexing-changed',
    null,
    {
      state: facts.indexing,
      summary: INDEXING_SUMMARY[facts.indexing],
      marketId: facts.marketId,
      version: String(facts.version),
    },
    edited,
  );

const TOPIC_LABEL: Readonly<Record<SupportTopic, string>> = {
  'order-problem': 'Order problem',
  delivery: 'Delivery',
  refund: 'Refund',
  account: 'Account',
  certificates: 'Certificates',
  selling: 'Selling on Mondapac',
  other: 'Something else',
};

/**
 * A shopper's message from the contact form, to the support team and never to the shopper. It holds the
 * shopper's own words, which are shown as plain text whatever they are.
 */
export function supportMessageMail(message: SupportMessage, edited: EditedMailTexts): EnglishMail {
  const topic = TOPIC_LABEL[message.topic];
  const { orderReference } = message;
  return englishMail(
    'notifications.support-message',
    null,
    {
      about: orderReference === null ? topic : `${topic}, order ${orderReference}`,
      name: message.name,
      email: message.email,
      orderNumber: orderReference ?? 'Not given',
      topic,
      message: message.message,
    },
    edited,
  );
}
