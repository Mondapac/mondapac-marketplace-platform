import { Temporal } from '@mondapac/shared-kernel';
import type { CampaignTerms } from './campaign';

// Which offers of a campaign are not ready, and why (marketing plan section 6: "2 parts are not
// ready"). Pure: the facts of an offer come from promotions.

export const OFFER_ISSUES = [
  /** The promotion no longer exists or cannot be read. */
  'missing',
  'waiting-approval',
  'rejected',
  'paused',
  'ended',
  'budget-used-up',
  /** Its own dates do not cover the whole campaign. */
  'outside-dates',
  /** Buyers do not get it yet: platform money runs in test mode in this Market. */
  'test-mode',
  /** A shared campaign that no seller joined yet. */
  'no-sellers',
] as const;
export type OfferIssue = (typeof OFFER_ISSUES)[number];

export interface OfferFacts {
  readonly funding: 'SELLER' | 'PLATFORM' | 'CO_FUNDED';
  readonly status:
    | 'ACTIVE'
    | 'SCHEDULED'
    | 'PAUSED'
    | 'PENDING_APPROVAL'
    | 'REJECTED'
    | 'ENDED'
    | 'BUDGET_USED_UP';
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  readonly testMode: boolean;
  readonly joinedSellers: number;
}

const STATUS_ISSUE: Readonly<Partial<Record<OfferFacts['status'], OfferIssue>>> = {
  PENDING_APPROVAL: 'waiting-approval',
  REJECTED: 'rejected',
  PAUSED: 'paused',
  ENDED: 'ended',
  BUDGET_USED_UP: 'budget-used-up',
};

/** Why an offer is not ready for the campaign; empty means it is. */
export function offerIssues(
  campaign: Pick<CampaignTerms, 'startsAt' | 'endsAt'>,
  offer: OfferFacts | null,
): readonly OfferIssue[] {
  if (offer === null) return ['missing'];
  const issues: OfferIssue[] = [];
  const ofStatus = STATUS_ISSUE[offer.status];
  if (ofStatus !== undefined) issues.push(ofStatus);
  const startsLate = Temporal.Instant.compare(offer.startsAt, campaign.startsAt) > 0;
  const endsEarly =
    offer.endsAt !== null && Temporal.Instant.compare(offer.endsAt, campaign.endsAt) < 0;
  if (startsLate || endsEarly) issues.push('outside-dates');
  if (offer.testMode) issues.push('test-mode');
  if (offer.funding === 'CO_FUNDED' && offer.joinedSellers === 0) issues.push('no-sellers');
  return issues;
}
