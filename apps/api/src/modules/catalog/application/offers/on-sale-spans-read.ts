import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_FACADE_BATCH,
  sellUnitKey,
  type OnSaleSpansMap,
  type SellUnitKey,
} from '../../contracts/catalog.facade';
import type { OnSaleSpansReader } from '../ports/on-sale-spans.reader';
import type { OfferSellUnitsFailure } from './offer-sell-units-request';

export interface OnSaleSpansInput {
  readonly keys: readonly { readonly offerId: string; readonly variantId: string }[];
  readonly from: Temporal.Instant;
}

export interface OnSaleSpansDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly onSaleSpansReader: OnSaleSpansReader;
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

/**
 * The read shared by the pair of `onSaleSpans`: the request is checked whole before any read (at
 * most 200 keys, duplicates collapse), then one read-only unit asks the store.
 */
export async function readOnSaleSpans(
  deps: OnSaleSpansDependencies,
  context: CallContext,
  input: OnSaleSpansInput,
): Promise<Result<OnSaleSpansMap, OfferSellUnitsFailure>> {
  const raw = input as Partial<OnSaleSpansInput> | null;
  if (!Array.isArray(raw?.keys)) return invalid('keys', 'type');
  if (raw.keys.length > MAX_FACADE_BATCH) return err({ code: 'batch.too-large' });
  const { from } = raw as { from: unknown };
  if (!(from instanceof Temporal.Instant)) return invalid('from', 'type');
  const distinct = new Map<string, SellUnitKey>();
  for (const item of raw.keys as readonly ({ offerId?: unknown; variantId?: unknown } | null)[]) {
    const offer = typeof item?.offerId === 'string' ? parseId<'Offer'>(item.offerId) : null;
    const variant = typeof item?.variantId === 'string' ? parseId<'Variant'>(item.variantId) : null;
    if (offer === null || !offer.ok || variant === null || !variant.ok) {
      return invalid('keys', 'format');
    }
    const key = { offerId: offer.value, variantId: variant.value };
    distinct.set(sellUnitKey(key), key);
  }
  if (distinct.size === 0) return ok(new Map());
  return deps.unitOfWork.run<OnSaleSpansMap, OfferSellUnitsFailure>(
    context.market,
    async () => ok(await deps.onSaleSpansReader.read(context.market, [...distinct.values()], from)),
    { readOnly: true },
  );
}
