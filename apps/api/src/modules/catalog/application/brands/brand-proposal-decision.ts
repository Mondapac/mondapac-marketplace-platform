import type { CallContext } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { BrandState } from '../../domain/brand';
import {
  BrandProposalDecided,
  BrandProposalReopened,
  type BrandProposalOutcome,
} from '../../domain/events';

/**
 * Publishes `catalog.brand-proposal-decided.v1` when a decision ended a seller's proposal (brands
 * v2 phase 4): `before` was a draft a seller proposed and `after` is the brand as saved. An admin's
 * own draft, or a brand that was already live, has no seller to tell and publishes nothing. Runs
 * in the caller's unit, so the event commits with the decision.
 */
export async function publishProposalDecided(
  outbox: OutboxWriter,
  context: CallContext,
  before: BrandState,
  after: BrandState,
  outcome: BrandProposalOutcome,
): Promise<void> {
  const sellerId = before.proposedBySellerId;
  if (sellerId === null || before.status !== 'draft') return;
  await outbox.append(context, [
    BrandProposalDecided.record({
      aggregateId: after.id,
      aggregateVersion: after.version,
      occurredAt: after.updatedAt,
      payload: { brandId: after.id, sellerId, outcome },
    }),
  ]);
}

/**
 * Publishes `catalog.brand-proposal-reopened.v1` when a seller's proposal whose decision the seller
 * was told is a draft again (brands upgrade PR 2.3): `after` is the brand as saved. Anything else
 * publishes nothing. Runs in the caller's unit.
 */
export async function publishProposalReopened(
  outbox: OutboxWriter,
  context: CallContext,
  after: BrandState,
): Promise<void> {
  const sellerId = after.proposedBySellerId;
  if (sellerId === null || after.status !== 'draft') return;
  await outbox.append(context, [
    BrandProposalReopened.record({
      aggregateId: after.id,
      aggregateVersion: after.version,
      occurredAt: after.updatedAt,
      payload: { brandId: after.id, sellerId },
    }),
  ]);
}
