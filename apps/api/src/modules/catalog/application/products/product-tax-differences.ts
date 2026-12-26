import type { Id } from '@mondapac/shared-kernel';
import type { ValidationFailure } from '../own-reads/own-reads.shared';

/** The most products one request accepts or takes back (tax section design v7). */
export const TAX_DIFFERENCE_MAX = 200;

/** What happened to one product: a stable code, never text. */
export interface TaxDifferenceResult {
  readonly productId: string;
  readonly outcome: 'done' | 'skipped';
  readonly reason?: string;
}

export interface TaxDifferenceOutput {
  readonly counts: { readonly done: number; readonly skipped: number };
  /** Every product, in the order given. */
  readonly results: readonly TaxDifferenceResult[];
}

export type TaxDifferenceFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'product.not-found' }
  | { readonly code: 'conflict.retry' }
  | { readonly code: 'batch.too-large'; readonly max: number }
  | ValidationFailure;

/** The answer: a product with a reason was skipped, every other one is done. */
export function taxDifferenceOutput(
  ids: readonly Id<'Product'>[],
  skipped: ReadonlyMap<string, string>,
): TaxDifferenceOutput {
  const results = ids.map((productId): TaxDifferenceResult => {
    const reason = skipped.get(productId);
    return reason === undefined
      ? { productId, outcome: 'done' }
      : { productId, outcome: 'skipped', reason };
  });
  const done = results.filter((result) => result.outcome === 'done').length;
  return { counts: { done, skipped: results.length - done }, results };
}
