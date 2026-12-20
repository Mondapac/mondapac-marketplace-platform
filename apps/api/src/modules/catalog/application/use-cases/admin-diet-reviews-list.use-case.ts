import { Logger } from '@nestjs/common';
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
import type {
  DietReviewFilter,
  DietReviewRepository,
  DietReviewSourceReader,
} from '../ports/diet-review';
import type { QueueTextSearch } from '../ports/own-catalog.reader';
import type { SellerNamesReader } from '../ports/seller-names.reader';
import type { StoreNameSearch } from '../ports/store-name-search';
import {
  queueSellersOf,
  REVIEW_QUEUE_SELLERS_MAX,
  type QueueSeller,
} from './review-queue-list.use-case';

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
  /** The store-name part of `q` matched more stores than can be searched: narrow the search. */
  readonly searchCapped: boolean;
  /** The stores with a row in the status view, whatever the other filters (the seller options). */
  readonly sellers: readonly QueueSeller[];
  readonly sellersCapped: boolean;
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
  readonly storeSearch: StoreNameSearch;
}

const logger = new Logger('AdminDietReviewsList');

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

/**
 * `catalog.admin-diet-reviews-list` (diet and allergen DA2): the Diet review queue. Filters `status`
 * (`open` default, `approved`, `rejected`, `superseded`, `all`), `reasons` (any of), `sellerId`,
 * `scope`, `openedFrom` / `openedTo` and `q` (product code, published name or public store name);
 * `sort` `opened` or `decided`, `direction` (asc default), `page`, `pageSize`, `paging` (`total` in
 * pages mode). `totalOpen` is the tab count; `sellers` the seller filter's options. Codes, ids and
 * the product's name only: never a food value or the note. Rule: `catalog.product.view` and the
 * admin population. One read-only unit (ADR-0025); the store-name search runs before it and the
 * names after it.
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
    const { text, ...rest } = filter.value;
    let search: QueueTextSearch | undefined;
    let searchCapped = false;
    if (text !== null) {
      try {
        const stores = await this.deps.storeSearch.sellersMatching(context, text);
        search = { text, locale, sellerIds: stores.sellerIds };
        searchCapped = stores.capped;
      } catch {
        // Never log the text or the error (it may carry the text).
        logger.warn({
          msg: 'catalog.admin-diet-reviews-list.store-search-failed',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'access.unavailable' });
      }
    }
    const where: DietReviewFilter = { ...rest, ...(search === undefined ? {} : { search }) };
    const pagesMode = query.value.paging === 'pages';
    const { deps } = this;
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const totalOpen = await deps.dietReviews.count(market, { status: 'open' });
        const sellerIds = await deps.dietReviews.sellerIds(
          market,
          rest.status,
          REVIEW_QUEUE_SELLERS_MAX + 1,
        );
        const total = pagesMode ? await deps.dietReviews.count(market, where) : null;
        const rows =
          total !== null && offset >= total
            ? []
            : await deps.dietReviews.list(
                market,
                { sort: query.value.sort, direction: query.value.direction, offset, limit },
                where,
              );
        const shown = rows.slice(0, query.value.pageSize);
        const facts = await readDietReviewRowFacts(deps, market, shown, locale);
        return ok({ rows, shown, facts, total, totalOpen, sellerIds });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { rows, shown, facts, total, totalOpen, sellerIds } = read.value;
    const items = await dietReviewRows(deps, context, shown, facts);
    const sellers = await queueSellersOf(
      context,
      deps.sellerNames,
      sellerIds.slice(0, REVIEW_QUEUE_SELLERS_MAX),
    );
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
      searchCapped,
      sellers,
      sellersCapped: sellerIds.length > REVIEW_QUEUE_SELLERS_MAX,
    });
  }
}
