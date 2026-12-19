import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { pageWindow, parseListQuery, type ListPagingMode } from '../../../../platform/list-query';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import {
  DIET_REVIEW_FILTER_KEYS,
  dietReviewRows,
  parseDietReviewFilter,
  readDietReviewRowFacts,
  type AdminDietReviewRow,
  type DietReviewValidationFailure,
} from '../diet-review/diet-review-rows';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { DietReviewRepository, DietReviewSourceReader } from '../ports/diet-review';
import type { SellerNamesReader } from '../ports/seller-names.reader';

export const DIET_REVIEWS_SORTS = ['opened', 'decided'] as const;
export const DIET_REVIEWS_PAGE_DEFAULT = 25;
export const DIET_REVIEWS_PAGE_MAX = 50;
/** Page numbers stop at 1,000 rows, as the other review lists: a work list, not an archive. */
export const DIET_REVIEWS_MAX_PAGE = 20;
const PAGE_KEYS = ['sort', 'direction', 'page', 'pageSize', 'paging'] as const;

export interface AdminDietReviewsListOutput {
  readonly items: readonly AdminDietReviewRow[];
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** The rows the filters keep over every page; null in `prev-next` mode. */
  readonly total: number | null;
  /** Every open row of the Market, whatever the filters (the tab count). */
  readonly totalOpen: number;
}

export type AdminDietReviewsListFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | DietReviewValidationFailure;

export interface AdminDietReviewsListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietReviews: DietReviewRepository;
  readonly dietSources: DietReviewSourceReader;
  readonly policy: CatalogMarketPolicy;
  readonly sellerNames: SellerNamesReader;
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

/**
 * `catalog.admin-diet-reviews-list` (diet and allergen DA2): the Diet review queue. Filters `status`
 * (`open` default, `approved`, `rejected`, `superseded`, `all`), `reasons` (any of), `sellerId`,
 * `scope`; `sort` `opened` or `decided`, `direction` (asc default), `page`, `pageSize`, `paging`
 * (`total` in pages mode). `totalOpen` is the tab count. Codes, ids and the product's name only:
 * never a food value or the note. Rule: `catalog.product.view` and the admin population. One
 * read-only unit (ADR-0025); the store names after it.
 */
export class AdminDietReviewsList extends UseCase<
  Record<string, unknown>,
  AdminDietReviewsListOutput,
  AdminDietReviewsListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-diet-reviews-list',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminDietReviewsListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<AdminDietReviewsListOutput, AdminDietReviewsListFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      return invalid('query', 'type');
    }
    for (const key of Object.keys(input)) {
      const known =
        (PAGE_KEYS as readonly string[]).includes(key) ||
        (DIET_REVIEW_FILTER_KEYS as readonly string[]).includes(key);
      if (!known) return invalid(key, 'unknown');
    }
    const filter = parseDietReviewFilter(input);
    if (!filter.ok) return filter;
    const query = parseListQuery(input, {
      sorts: DIET_REVIEWS_SORTS,
      defaultSort: 'opened',
      defaultDirection: () => 'asc',
      defaultPageSize: DIET_REVIEWS_PAGE_DEFAULT,
      maxPageSize: DIET_REVIEWS_PAGE_MAX,
      maxPage: DIET_REVIEWS_MAX_PAGE,
    });
    if (!query.ok) return query;
    const { offset, limit } = pageWindow(query.value);
    let locale: string;
    try {
      locale = this.deps.policy.locales(market).default;
    } catch {
      return err({ code: 'access.unavailable' });
    }
    const pagesMode = query.value.paging === 'pages';
    const { deps } = this;
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const totalOpen = await deps.dietReviews.count(market, { status: 'open' });
        const total = pagesMode ? await deps.dietReviews.count(market, filter.value) : null;
        const rows =
          total !== null && offset >= total
            ? []
            : await deps.dietReviews.list(
                market,
                { sort: query.value.sort, direction: query.value.direction, offset, limit },
                filter.value,
              );
        const shown = rows.slice(0, query.value.pageSize);
        const facts = await readDietReviewRowFacts(deps, market, shown, locale);
        return ok({ rows, shown, facts, total, totalOpen });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { rows, shown, facts, total, totalOpen } = read.value;
    const items = await dietReviewRows(deps, context, shown, facts);
    const hasNext = pagesMode
      ? offset + query.value.pageSize < (total ?? 0)
      : rows.length > shown.length;
    return ok({
      items,
      page: query.value.page,
      pageSize: query.value.pageSize,
      paging: query.value.paging,
      hasNext,
      total,
      totalOpen,
    });
  }
}
