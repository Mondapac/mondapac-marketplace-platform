import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  DIET_REVIEW_REASONS,
  DIET_REVIEW_STATUSES,
  fingerprintFactsOf,
  type DietReview,
  type DietReviewReason,
  type DietReviewRejectReason,
  type DietReviewStatus,
} from '../../domain/diet-review';
import { checkFoodFacts, type NutrientKey } from '../../domain/food-facts';
import { ALLERGEN_CODES, parseId } from '@mondapac/shared-kernel';
import type {
  DietReviewFilter,
  DietReviewProductFacts,
  DietReviewSourceReader,
} from '../ports/diet-review';
import type { SellerNamesReader } from '../ports/seller-names.reader';
import { parseNamedInstantRange } from '../../../../platform/list-query';
import { parseQueueSearch } from '../use-cases/review-queue-list.use-case';

/** One row of the Diet review list as an admin sees it: codes, ids and the product's name. */
export interface AdminDietReviewRow {
  readonly id: Id<'DietReview'>;
  readonly productId: Id<'Product'>;
  readonly productCode: string | null;
  readonly productName: string | null;
  readonly scope: 'platform' | 'seller';
  readonly sellerId: Id<'Seller'> | null;
  readonly storeName: string | null;
  readonly status: DietReviewStatus;
  readonly reasons: readonly DietReviewReason[];
  readonly openedAt: string;
  readonly decidedAt: string | null;
  readonly rejectReason: DietReviewRejectReason | null;
  readonly version: number;
}

/** The food facts of the row's revision, as the admin checks them against the label. */
export interface AdminDietReviewFacts {
  readonly diet: readonly string[];
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
  readonly statementComplete: boolean;
  readonly basis: string | null;
  readonly nutrition: Readonly<Partial<Record<NutrientKey, number>>>;
  readonly ingredients: string | null;
  /** The energy does not read against the macros (a typo or kcal typed as kJ). */
  readonly energyMismatch: boolean;
}

export const DIET_REVIEW_FILTER_KEYS = [
  'status',
  'reasons',
  'sellerId',
  'scope',
  'openedFrom',
  'openedTo',
  'q',
] as const;

/** The parsed filters; `text` is the `q` search before the store names are resolved. */
export interface ParsedDietReviewFilter extends Omit<DietReviewFilter, 'search'> {
  readonly text: string | null;
}

export type DietReviewValidationFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
};

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

/**
 * The filters of the list and its export from a query: `status` (`open` default, any status, or
 * `all`), `reasons` (comma-separated, any of), `sellerId`, `scope` (`platform` | `seller`),
 * `openedFrom` / `openedTo` (ISO 8601 instants, from inclusive, to exclusive) and `q` (2 to 100
 * characters: product code, published name or public store name).
 */
export function parseDietReviewFilter(
  input: Readonly<Record<string, unknown>>,
): Result<ParsedDietReviewFilter, DietReviewValidationFailure> {
  const status = input['status'] ?? 'open';
  if (status !== 'all' && !(DIET_REVIEW_STATUSES as readonly unknown[]).includes(status)) {
    return invalid('status', 'value');
  }
  let reasons: DietReviewReason[] | undefined;
  if (input['reasons'] !== undefined) {
    if (typeof input['reasons'] !== 'string' || input['reasons'].length > 200) {
      return invalid('reasons', 'type');
    }
    const parts = input['reasons'].split(',');
    if (!parts.every((part) => (DIET_REVIEW_REASONS as readonly string[]).includes(part))) {
      return invalid('reasons', 'value');
    }
    reasons = [...new Set(parts)] as DietReviewReason[];
  }
  let sellerId: Id<'Seller'> | undefined;
  if (input['sellerId'] !== undefined) {
    const parsed =
      typeof input['sellerId'] === 'string' ? parseId<'Seller'>(input['sellerId']) : null;
    if (parsed === null || !parsed.ok) return invalid('sellerId', 'format');
    sellerId = parsed.value;
  }
  const scope = input['scope'];
  if (scope !== undefined && scope !== 'platform' && scope !== 'seller') {
    return invalid('scope', 'value');
  }
  const opened = parseNamedInstantRange(input, 'openedFrom', 'openedTo');
  if (!opened.ok) return opened;
  const text = parseQueueSearch(input['q']);
  if (!text.ok) return text;
  return ok({
    ...(status === 'all' ? {} : { status: status as DietReviewStatus }),
    ...(reasons === undefined ? {} : { reasons }),
    ...(sellerId === undefined ? {} : { sellerId }),
    ...(scope === undefined ? {} : { scope }),
    openedFrom: opened.value.from,
    openedTo: opened.value.to,
    text: text.value,
  });
}

/** The product facts of the shown rows (in the caller's unit). */
export function readDietReviewRowFacts(
  deps: { readonly dietSources: DietReviewSourceReader },
  market: MarketContext,
  rows: readonly DietReview[],
  locale: string,
): Promise<ReadonlyMap<Id<'ProductRevision'>, DietReviewProductFacts>> {
  return deps.dietSources.rowFacts(
    market,
    rows.map((row) => ({ productId: row.state.productId, revisionId: row.state.revisionId })),
    locale,
  );
}

/** The rows as the admin list answers them, with the store names (after the unit). */
export async function dietReviewRows(
  deps: { readonly sellerNames: SellerNamesReader },
  context: CallContext,
  rows: readonly DietReview[],
  facts: ReadonlyMap<Id<'ProductRevision'>, DietReviewProductFacts>,
): Promise<readonly AdminDietReviewRow[]> {
  const sellerIds = [
    ...new Set(
      rows.flatMap((row) => (row.state.ownerSellerId === null ? [] : [row.state.ownerSellerId])),
    ),
  ];
  const names =
    sellerIds.length === 0
      ? new Map<Id<'Seller'>, string>()
      : await deps.sellerNames.storeNames(context, sellerIds);
  return rows.map(({ state }) => {
    const product = facts.get(state.revisionId);
    return {
      id: state.id,
      productId: state.productId,
      productCode: product?.productCode ?? null,
      productName: product?.name ?? null,
      scope: state.ownerSellerId === null ? 'platform' : 'seller',
      sellerId: state.ownerSellerId,
      storeName: state.ownerSellerId === null ? null : (names.get(state.ownerSellerId) ?? null),
      status: state.status,
      reasons: state.reasons,
      openedAt: state.openedAt.toString(),
      decidedAt: state.decidedAt === null ? null : state.decidedAt.toString(),
      rejectReason: state.rejectReason,
      version: state.version,
    };
  });
}

/** The facts of a revision for the view; null when the values could not be read. */
export function adminDietReviewFactsOf(
  product: DietReviewProductFacts | undefined,
): AdminDietReviewFacts | null {
  if (product === undefined || product.attributeValues === null) return null;
  const facts = fingerprintFactsOf(product.attributeValues);
  return {
    diet: facts.diet,
    contains: facts.contains,
    mayContain: facts.mayContain,
    statementComplete: facts.statementComplete,
    basis: facts.basis,
    nutrition: facts.nutrition,
    ingredients: facts.ingredients,
    energyMismatch: checkFoodFacts(facts, ALLERGEN_CODES).warnings.some(
      (warning) => warning.code === 'food-facts.energy-mismatch',
    ),
  };
}
