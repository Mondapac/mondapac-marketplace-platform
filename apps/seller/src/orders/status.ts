import type { BadgeTone } from '@mondapac/ui';
import type { OrderStage, SellerOrderView } from './types.ts';

export const TONE: Record<OrderStage | 'to-ship', BadgeTone> = {
  'awaiting-acceptance': 'attention',
  'to-ship': 'attention',
  preparing: 'attention',
  ready: 'info',
  // Handed over and out of the seller's hands: neutral, so it reads apart from Ready (info).
  shipped: 'neutral',
  delivered: 'success',
  rejected: 'neutral',
  expired: 'neutral',
  cancelled: 'neutral',
};

/** The end of an id in capitals: a short label for an offer or line (an order shows its reference). */
export const shortId = (id: string): string => id.slice(-8).toUpperCase();

/**
 * The status shown for an order: the stage the API derived from its times (awaiting acceptance,
 * preparing, ready, shipped, delivered, or a final rejected, expired or cancelled). The list
 * filter still groups the first three under "To ship", which is the fulfilment step.
 */
export const statusOf = (order: Pick<SellerOrderView, 'stage'>): OrderStage => order.stage;
