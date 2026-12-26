import type { Id } from '@mondapac/shared-kernel';

/**
 * An admin corrects the tax category of sellers' products (catalog design 4.3; ADR-0073 decisions 8
 * and 10.1; tax section PR 1.6). One product or many, it is always a stored batch: the products, the
 * published revision and the tax category the admin saw on each, and the tax category each gets. A
 * two-step code covers exactly that stored batch.
 */

/** The most products one batch corrects (tax section design v7). */
export const TAX_CORRECTION_MAX = 200;

/** How long a prepared batch can still be confirmed. */
export const TAX_CORRECTION_DRAFT_MINUTES = 30;

/** Failed units of one product before it is given up; the turns are a lease apart. */
export const TAX_CORRECTION_ATTEMPTS = 5;

/** draft: prepared, waits for its code; queued, running, done: the worker's. */
export const TAX_CORRECTION_STATES = ['draft', 'queued', 'running', 'done'] as const;
export type TaxCorrectionState = (typeof TAX_CORRECTION_STATES)[number];

export const TAX_CORRECTION_ITEM_STATES = ['waiting', 'corrected', 'skipped', 'failed'] as const;
export type TaxCorrectionItemState = (typeof TAX_CORRECTION_ITEM_STATES)[number];

/** Why a product is left out, when the batch is prepared or when its turn comes. */
export const TAX_CORRECTION_SKIPS = [
  /** A Mondapac product: its own page changes it. */
  'product.seller-only',
  'product.not-published',
  /** It has this tax category already. */
  'tax.unchanged',
  /** Its category gives no tax category to take. */
  'tax.no-category-value',
  /** Its published version is not the one the admin saw. */
  'product.changed',
  /** The Market stopped offering the tax category. */
  'tax.not-offered',
] as const;
export type TaxCorrectionSkip = (typeof TAX_CORRECTION_SKIPS)[number];

/** One product of a batch, as the admin saw it and as it will be. */
export interface TaxCorrectionLine {
  readonly productId: Id<'Product'>;
  readonly sellerId: Id<'Seller'>;
  /** The published revision the correction is built on. */
  readonly fromRevisionId: Id<'ProductRevision'>;
  readonly fromTaxCode: string;
  readonly toTaxCode: string;
  /** What its category gave when the batch was prepared; null for none. */
  readonly categoryTaxCode: string | null;
}

/** The text whose SHA-256 is the digest of a batch: its reason and every line, in product order. */
export function taxCorrectionText(reason: string, lines: readonly TaxCorrectionLine[]): string {
  const ordered = [...lines].sort((a, b) =>
    a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0,
  );
  return JSON.stringify([
    reason,
    ordered.map((line) => [
      line.productId,
      line.sellerId,
      line.fromRevisionId,
      line.fromTaxCode,
      line.toTaxCode,
      line.categoryTaxCode,
    ]),
  ]);
}

/** The `subject` a two-step code is given for: this batch, at this version, with this content. */
export const taxCorrectionSubject = (batch: {
  readonly id: string;
  readonly version: number;
  readonly digest: string;
}): string => `${batch.id}:${batch.version}:${batch.digest}`;

/** Abbreviations that stay in capitals when a code is shown as words. */
const ACRONYMS: ReadonlySet<string> = new Set(['gst', 'vat']);

/** A tax category code as words for a mail (`gst_free` is `GST-free`, as in the panels); the panels hold the labels. */
export function taxCodeWords(code: string): string {
  const words = code
    .split(/[-_]+/)
    .filter((word) => word !== '')
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word))
    .join(' ')
    .replace(/ free$/, '-free');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
