import { createHash } from 'node:crypto';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import {
  taxCorrectionText,
  type TaxCorrectionLine,
  type TaxCorrectionSkip,
  type TaxCorrectionState,
} from '../../domain/product-tax-correction';
import type { TaxSecondAdminMissing, TaxStepUpFailure } from '../categories/category-tax-rules';
import type { ValidationFailure } from '../own-reads/own-reads.shared';
import type { TaxCorrectionBatch, TaxCorrectionItem } from '../ports/product-tax-correction.store';

export type TaxCorrectionFailure =
  | TaxStepUpFailure
  | TaxSecondAdminMissing
  | ValidationFailure
  | { readonly code: 'product.not-found' }
  | { readonly code: 'conflict.retry' }
  | { readonly code: 'batch.too-large'; readonly max: number }
  /** The batch is unknown, another admin's, confirmed already or too old. */
  | { readonly code: 'tax-correction.not-found' };

export interface TaxCorrectionGroup {
  readonly fromTaxCode: string;
  readonly toTaxCode: string;
  readonly products: number;
}

export interface TaxCorrectionSkipped {
  readonly code: TaxCorrectionSkip;
  readonly products: number;
}

/** A prepared batch: what it will do, and what the two-step code must be asked for. */
export interface TaxCorrectionDraftView {
  /** Null when every product was left out. */
  readonly draft: {
    readonly id: string;
    /** The `subject` of the two-step code (action `catalog.tax-category.override`). */
    readonly subject: string;
    readonly expiresAt: string;
  } | null;
  /** How many products it corrects. */
  readonly products: number;
  readonly groups: readonly TaxCorrectionGroup[];
  readonly skipped: readonly TaxCorrectionSkipped[];
  /** The sellers who get a mail. */
  readonly sellers: number;
  /** Products that will have another tax category than their category gives: accepted as such. */
  readonly differ: number;
  /** Products with a seller's version waiting for review: the seller has to send it again. */
  readonly pending: number;
}

/** How far a confirmed batch is. */
export interface TaxCorrectionView {
  readonly id: string;
  readonly state: Exclude<TaxCorrectionState, 'draft'>;
  readonly waiting: number;
  readonly corrected: number;
  readonly failed: number;
  readonly skipped: readonly TaxCorrectionSkipped[];
}

export const taxCorrectionDigest = (reason: string, lines: readonly TaxCorrectionLine[]): string =>
  createHash('sha256').update(taxCorrectionText(reason, lines), 'utf8').digest('hex');

export function taxCorrectionGroups(
  lines: readonly TaxCorrectionLine[],
): readonly TaxCorrectionGroup[] {
  const groups = new Map<string, TaxCorrectionGroup>();
  for (const { fromTaxCode, toTaxCode } of lines) {
    const key = `${fromTaxCode}/${toTaxCode}`;
    const products = (groups.get(key)?.products ?? 0) + 1;
    groups.set(key, { fromTaxCode, toTaxCode, products });
  }
  return [...groups.values()].sort((a, b) => b.products - a.products);
}

export function countSkips(codes: Iterable<TaxCorrectionSkip>): readonly TaxCorrectionSkipped[] {
  const counts = new Map<TaxCorrectionSkip, number>();
  for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
  return [...counts]
    .map(([code, products]) => ({ code, products }))
    .sort((a, b) => b.products - a.products);
}

export function taxCorrectionView(
  batch: Pick<TaxCorrectionBatch, 'id' | 'state'>,
  items: readonly TaxCorrectionItem[],
): TaxCorrectionView {
  const count = (state: TaxCorrectionItem['state']): number =>
    items.filter((item) => item.state === state).length;
  return {
    id: batch.id,
    state: batch.state as TaxCorrectionView['state'],
    waiting: count('waiting'),
    corrected: count('corrected'),
    failed: count('failed'),
    skipped: countSkips(items.flatMap((item) => (item.skip === null ? [] : [item.skip]))),
  };
}

export function taxCorrectionIdOf(
  raw: unknown,
): Result<Id<'ProductTaxCorrection'>, { readonly code: 'tax-correction.not-found' }> {
  const parsed = typeof raw === 'string' ? parseId<'ProductTaxCorrection'>(raw) : null;
  return parsed?.ok === true ? ok(parsed.value) : err({ code: 'tax-correction.not-found' });
}
