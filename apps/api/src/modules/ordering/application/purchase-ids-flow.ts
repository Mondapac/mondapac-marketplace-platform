import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  MAX_PURCHASE_IDS,
  type PurchaseIds,
  type PurchaseIdsFailure,
  type PurchaseIdsRequest,
} from '../contracts/ordering-purchases.facade';
import type { PurchaseIdsReader } from './ports/purchase-ids.reader';

export interface PurchaseIdsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly purchases: PurchaseIdsReader;
}

export const isInstant = (value: unknown): boolean =>
  typeof (value as { epochNanoseconds?: unknown } | null | undefined)?.epochNanoseconds ===
  'bigint';

function isValid({ from, to, after, limit }: PurchaseIdsRequest): boolean {
  if (!isInstant(from) || !isInstant(to) || from.epochNanoseconds >= to.epochNanoseconds) {
    return false;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PURCHASE_IDS) return false;
  return after === null || (typeof after === 'string' && parseId<'Order'>(after).ok);
}

/** One page of ids in a read-only unit; refuses a window, cursor or limit that is not valid. */
export async function pageOfIds<K extends string>(
  { unitOfWork }: PurchaseIdsDependencies,
  market: MarketContext,
  request: PurchaseIdsRequest,
  read: () => Promise<PurchaseIds<K>>,
): Promise<Result<PurchaseIds<K>, PurchaseIdsFailure>> {
  if (!isValid(request)) return err({ code: 'validation.failed' });
  return unitOfWork.run<PurchaseIds<K>, PurchaseIdsFailure>(market, async () => ok(await read()), {
    readOnly: true,
  });
}
