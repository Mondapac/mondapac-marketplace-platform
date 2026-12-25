import 'server-only';
import { headers } from 'next/headers';
import { cache } from 'react';
import { apiGet } from '../storefront/api.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import { storeHoursAnswerOf, storeHoursIds, type StoreHoursAnswer } from './store-hours.ts';

// The server's read of `GET sellers/store-openings`. An answer is never kept (a store can close at any
// moment), only that a Market does not use store hours: until then the site makes no extra read.

/** How long "this Market does not use store hours" is remembered by this process. */
export const HOURS_OFF_MS = 60_000;
/** The store page waits no longer than this: the hours must not slow it. */
export const PAGE_HOURS_TIMEOUT_MS = 800;

const offUntil = new Map<string, number>();

/** For tests. */
export const forgetHoursOff = (): void => offUntil.clear();

const OFF: StoreHoursAnswer = { enabled: false };

/** The hours of 1 to 20 sellers, or that the Market has none; `undefined` when they cannot be read. */
export async function readStoreHours(
  sellerIds: readonly string[],
  timeoutMs?: number,
): Promise<StoreHoursAnswer | undefined> {
  const config = storefrontApiConfig();
  const ids = storeHoursIds(sellerIds);
  if (config === null || ids.length === 0) return OFF;
  const marketId = storefrontHostFor(config, (await headers()).get('host'))?.marketId;
  if (marketId === undefined) return undefined;
  if ((offUntil.get(marketId) ?? 0) > Date.now()) return OFF;
  const read = await apiGet<unknown>(
    `sellers/store-openings?sellerIds=${ids.join(',')}`,
    timeoutMs === undefined ? {} : { timeoutMs },
  );
  // An API from before the store hours has no such route: a bare 404.
  const missing = read.kind === 'failed' && read.status === 404 && read.code === undefined;
  const answer = read.kind === 'ok' ? storeHoursAnswerOf(read.body) : missing ? OFF : undefined;
  if (answer?.enabled === false) offUntil.set(marketId, Date.now() + HOURS_OFF_MS);
  return answer;
}

/** The store page's read, once per request (the page's head and body both load the store). */
export const loadPageStoreHours = cache((sellerId: string) =>
  readStoreHours([sellerId], PAGE_HOURS_TIMEOUT_MS),
);
