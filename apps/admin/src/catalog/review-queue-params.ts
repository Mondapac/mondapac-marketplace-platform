// The /review queue page: which of its lists the URL opens, and the link to one product
// version review. Pure, so server and client code share one reading of the URL.

export const QUEUE_TABS = ['revision', 'offer', 'promotion'] as const;
export type QueueTab = (typeof QUEUE_TABS)[number];

/**
 * `?type=offer` opens the Offers list (the dashboard links there), `?type=promotion` the seller
 * promotions; anything else, the revisions.
 */
export function parseQueueTab(
  raw: Readonly<Record<string, string | readonly string[] | undefined>>,
): QueueTab {
  return QUEUE_TABS.find((tab) => tab === raw['type']) ?? 'revision';
}

/** The queue page with one list open. */
export const queueHref = (tab: QueueTab): string =>
  tab === 'revision' ? '/review' : `/review?type=${tab}`;

/** The page of one product version review (server and client code both build it). */
export const revisionHref = (row: {
  readonly productId: string;
  readonly revisionId: string;
}): string => `/review/products/${row.productId}/revisions/${row.revisionId}`;
