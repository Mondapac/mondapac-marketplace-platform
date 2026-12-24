import {
  subscription,
  type ConsumedEvent,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import { BrandMerged, BrandMergeUndone } from '../../../catalog';
import type { MoveStorefrontBrandReferences } from '../../application/use-cases/move-brand-references.use-case';

/** The subscriber names. */
export const MOVE_BRAND_REFERENCES = 'storefront.move-brand-references';
export const RETURN_BRAND_REFERENCES = 'storefront.return-brand-references';

/**
 * Storefront's subscriptions to catalog's brand merges and their Undo (brands upgrade PR 2.2). No
 * inbox: the use case keeps each merge run it was told about, so a repeated delivery changes
 * nothing, and an Undo delivered before its merge cancels it. A refusal throws, so the delivery is
 * retried and, after its last attempt, dead-lettered with an alert.
 */
export function brandMergeSubscriptions(
  move: MoveStorefrontBrandReferences,
): RegisteredSubscription[] {
  const handler =
    (name: string, undone: boolean) =>
    async (
      event: ConsumedEvent<typeof BrandMerged.fields>,
      _delivery: unknown,
      context: SubscriberContext,
    ): Promise<void> => {
      const result = await move.execute(context, {
        runId: event.aggregateId,
        sourceBrandId: event.payload.sourceBrandId,
        targetBrandId: event.payload.targetBrandId,
        undone,
        at: event.occurredAt,
      });
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
    };
  return [
    subscription({
      name: MOVE_BRAND_REFERENCES,
      event: BrandMerged,
      inbox: 'none',
      handle: handler(MOVE_BRAND_REFERENCES, false),
    }),
    subscription({
      name: RETURN_BRAND_REFERENCES,
      event: BrandMergeUndone,
      inbox: 'none',
      handle: handler(RETURN_BRAND_REFERENCES, true),
    }),
  ];
}
