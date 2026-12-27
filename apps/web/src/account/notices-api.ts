import { call, isRecord, type ApiResult } from './customer-api.ts';

// The buyer's notices (reviews v2 phase 5): what happened to the buyer's own reviews, read from the
// browser through the same-origin relay. A notice holds ids and codes only; the page words it.

/** The kinds the storefront words; any other kind the API may add later is left out. */
export const NOTICE_KINDS = [
  'customer.review-published',
  'customer.review-held',
  'customer.review-held-disputed',
  'customer.review-hidden',
  'customer.review-removed',
  'customer.review-restored',
  'customer.review-replied',
  'customer.review-helpful',
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export interface BuyerNotice {
  readonly id: string;
  readonly kind: NoticeKind;
  readonly reviewId: string;
  readonly productId: string;
  /** The moderator's reason code of a hide or removal, else null. */
  readonly reason: string | null;
  /** How many shoppers marked the review helpful (`customer.review-helpful` only), else null. */
  readonly count: number | null;
  /** ISO 8601 instant. */
  readonly createdAt: string;
  readonly read: boolean;
}

export interface NoticePage {
  readonly items: readonly BuyerNotice[];
  /** The `before` of the next page; null on the last page. */
  readonly next: string | null;
}

const string = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const countOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

/** One notice of the API's answer, or null when it is not one the page can word. */
export function noticeOf(value: unknown): BuyerNotice | null {
  if (!isRecord(value) || !isRecord(value.params)) return null;
  const kind = string(value.kind);
  if (kind === null || !(NOTICE_KINDS as readonly string[]).includes(kind)) return null;
  const id = string(value.id);
  const reviewId = string(value.params.reviewId);
  const productId = string(value.params.productId);
  const createdAt = string(value.createdAt);
  if (id === null || reviewId === null || productId === null || createdAt === null) return null;
  // The helpful notice is worded with its count; without one it cannot be.
  if (kind === 'customer.review-helpful' && countOf(value.params.count) === null) return null;
  return {
    id,
    kind: kind as NoticeKind,
    reviewId,
    productId,
    reason: string(value.params.reason),
    count: countOf(value.params.count),
    createdAt,
    read: value.read === true,
  };
}

export function noticePageOf(json: Record<string, unknown>): NoticePage | undefined {
  if (!Array.isArray(json.items)) return undefined;
  const items = json.items.map(noticeOf).filter((item): item is BuyerNotice => item !== null);
  return { items, next: string(json.next) };
}

/** `GET notifications/me/notices?show=all`: every notice of the buyer, newest first, a page. */
export function readNotices(before: string | null): Promise<ApiResult<NoticePage>> {
  const query = new URLSearchParams({ show: 'all' });
  if (before !== null) query.set('before', before);
  return call('GET', `notifications/me/notices?${query.toString()}`, undefined, noticePageOf);
}

/** `GET notifications/me/notices/unread-count`: how many the buyer has not read. */
export function readUnreadNotices(): Promise<ApiResult<number>> {
  return call('GET', 'notifications/me/notices/unread-count', undefined, (json) =>
    typeof json.unread === 'number' && Number.isSafeInteger(json.unread) && json.unread >= 0
      ? json.unread
      : undefined,
  );
}

/** `POST notifications/me/notices/read-all`: the buyer has seen them all. */
export function markNoticesRead(): Promise<ApiResult<number>> {
  return call('POST', 'notifications/me/notices/read-all', {}, (json) =>
    typeof json.marked === 'number' ? json.marked : undefined,
  );
}
