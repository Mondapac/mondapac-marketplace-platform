import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  heldKeys,
  listQueryInvalid,
  MAX_LIST_PAGE,
  pageWindow,
  parseListQuery,
  parseNamedInstantRange,
  rowActions,
  type ListPagingMode,
  type PermissionProbe,
  type RowActionRule,
} from '../../../../platform/list-query';
import { CATALOG_PRODUCT_APPROVE, CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import type { OfferHandling } from '../../domain/offer';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { OfferReviewQueueFacts } from '../ports/offer-review';
import type { OfferRepository } from '../ports/offer.repository';
import type { OwnCatalogReader, QueueTextSearch } from '../ports/own-catalog.reader';
import type { VariantGtinRegistry } from '../ports/variant-gtin.registry';
import type { SellerNamesReader } from '../ports/seller-names.reader';
import type { StoreNameSearch } from '../ports/store-name-search';
import { parseOfferReviewReasons } from '../offer-changes/review-reasons-filter';
import type { OfferReviewReason } from '../../domain/offer-review-policy';
import { requiredChecksOf } from '../revisions/review-checks';
import { invalid, parsePage, isoOf, type ValidationFailure } from '../own-reads/own-reads.shared';

export const REVIEW_QUEUE_SORTS = ['submitted'] as const;
export const REVIEW_QUEUE_PAGE_DEFAULT = 25;
export const REVIEW_QUEUE_PAGE_MAX = 50;
/** The search text `q`, after trimming, in code points. */
export const REVIEW_QUEUE_SEARCH_MIN_LENGTH = 2;
export const REVIEW_QUEUE_SEARCH_MAX_LENGTH = 100;
/** The most stores the seller filter offers (one page of the store-name read). */
export const REVIEW_QUEUE_SELLERS_MAX = 100;

/** What each row action needs: the approve key (the single decisions check it again). */
export const REVIEW_ROW_ACTION_RULES: readonly RowActionRule<unknown>[] = [
  { id: 'approve', permission: CATALOG_PRODUCT_APPROVE.key },
  { id: 'request-changes', permission: CATALOG_PRODUCT_APPROVE.key },
];

export interface ReviewQueueListInput {
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  readonly paging?: unknown;
  readonly afterId?: unknown;
  readonly limit?: unknown;
  /** `product-revision` or `offer-first-publication`: one kind of row only. */
  readonly kind?: unknown;
  /** One seller's rows only. */
  readonly sellerId?: unknown;
  /** Product revisions only: a first publication (true) or an update (false). */
  readonly firstPublication?: unknown;
  /** Product revisions only: the pending revision has a photo (true) or none (false). */
  readonly hasImages?: unknown;
  /**
   * Offers only: review reason codes (an array, or one comma-separated text); Offers whose latest
   * first-publication decision carries any of them.
   */
  readonly reasons?: unknown;
  /** Offers only: the product's published revision names this platform category. */
  readonly categoryId?: unknown;
  /** Submitted at or after this ISO 8601 instant (inclusive); both kinds of row. */
  readonly submittedFrom?: unknown;
  /** Submitted before this ISO 8601 instant (exclusive); both kinds of row. */
  readonly submittedTo?: unknown;
  /**
   * Search text, 2 to 100 characters after trimming: rows whose product name, product code or
   * seller store name contains it (any case); both kinds of row.
   */
  readonly q?: unknown;
}

/** The two kinds of row in the queue. */
export const REVIEW_QUEUE_KINDS = ['product-revision', 'offer-first-publication'] as const;
export type ReviewQueueKind = (typeof REVIEW_QUEUE_KINDS)[number];

/** One Offer waiting for its first publication (catalog design 9.2 `review-queue.list`). */
export interface OfferReviewRow {
  readonly kind: 'offer-first-publication';
  readonly offerId: string;
  /** The version a decision must name. */
  readonly version: number;
  readonly sellerId: string;
  /** The seller's public store name; null when `sellers` cannot say. */
  readonly storeName: string | null;
  readonly productId: string;
  readonly product: {
    readonly productCode: string | null;
    readonly typeCode: string | null;
    readonly name: string | null;
  };
  readonly sellerSku: string;
  readonly conditionCode: string;
  readonly description: Readonly<Record<string, string>>;
  readonly handling: OfferHandling | null;
  /**
   * The review reasons of the Offer's latest first-publication decision (the reason chips; slice
   * 5), in policy order; empty when none is stored (an Offer queued before the policy).
   */
  readonly reasons: readonly string[];
  /** The certification type codes of the Offer's open tags, sorted (the R2 bulk check). */
  readonly tagTypes: readonly string[];
  /** The instant the seller submitted; the queue is oldest first. */
  readonly submittedAt: string | null;
  /** The row actions of the Actions menu the caller may run: `approve`, `request-changes`. */
  readonly actions: readonly string[];
}

/** One seller product whose pending revision waits for a decision (design 8.2, 9.2 item 8). */
export interface ProductRevisionReviewRow {
  readonly kind: 'product-revision';
  readonly productId: string;
  /** The pending revision a decision must name. */
  readonly revisionId: string;
  readonly revisionNo: number;
  /** The product version a decision must name. */
  readonly version: number;
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly product: {
    readonly productCode: string;
    readonly typeCode: string;
    /** The pending revision's name, default locale. */
    readonly name: string | null;
  };
  readonly firstPublication: boolean;
  /** What changed, as classification codes (design 4.3). */
  readonly reasons: readonly string[];
  /** The named checks an approval must confirm (design 8.3a), derived by the server. */
  readonly requiredChecks: readonly string[];
  readonly hasImages: boolean;
  /**
   * Warnings for the reviewer (V4): `gtin.duplicate-platform` when a GTIN of the revision is already
   * carried by a published PLATFORM product (the seller can sell on it), `gtin.duplicate` when it is
   * carried by any other product. Advice only; it never blocks a decision.
   */
  readonly warnings: readonly string[];
  readonly submittedAt: string;
  /** The row actions of the Actions menu the caller may run: `approve`, `request-changes`. */
  readonly actions: readonly string[];
}

export type ReviewQueueRow = OfferReviewRow | ProductRevisionReviewRow;

export interface ReviewQueueListOutput {
  readonly items: readonly ReviewQueueRow[];
  /** The `afterId` of the next page; null on the last page (and on a descending read). */
  readonly nextAfterId: string | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** The rows the filters keep, over every page. With no filter, the whole queue; null in `prev-next` mode. */
  readonly total: number | null;
  /** Every row of each kind in the Market's queue, whatever the filters (the tab counts). */
  readonly totals: Readonly<Record<ReviewQueueKind, number>>;
  /**
   * The store-name part of `q` matched more stores than `sellers` answers (200): the rows of the
   * stores left out are missing, so the search must be narrowed. False with no `q`.
   */
  readonly searchCapped: boolean;
  /**
   * The stores with a row of the kinds `kind` keeps, whatever the other filters (the seller
   * filter's options), by store name; a store `sellers` cannot name has a null name.
   */
  readonly sellers: readonly QueueSeller[];
  /** More stores have rows than {@link REVIEW_QUEUE_SELLERS_MAX}: the others are not offered. */
  readonly sellersCapped: boolean;
}

/** One store of the seller filter's options. */
export interface QueueSeller {
  readonly sellerId: string;
  readonly storeName: string | null;
}

/** The seller filter's options: names read for the ids, named stores first by name, then by id. */
export async function queueSellersOf(
  context: CallContext,
  sellerNames: SellerNamesReader,
  ids: readonly Id<'Seller'>[],
): Promise<readonly QueueSeller[]> {
  if (ids.length === 0) return [];
  const names = await sellerNames.storeNames(context, ids);
  return ids
    .map((sellerId): QueueSeller => ({ sellerId, storeName: names.get(sellerId) ?? null }))
    .sort((a, b) =>
      a.storeName !== null && b.storeName !== null
        ? a.storeName.localeCompare(b.storeName) || (a.sellerId < b.sellerId ? -1 : 1)
        : a.storeName !== null
          ? -1
          : b.storeName !== null
            ? 1
            : a.sellerId < b.sellerId
              ? -1
              : 1,
    );
}

export type ReviewQueueListFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface ReviewQueueListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly offers: OfferRepository;
  readonly ownReader: OwnCatalogReader;
  readonly policy: CatalogMarketPolicy;
  readonly sellerNames: SellerNamesReader;
  readonly storeSearch: StoreNameSearch;
  readonly gtinRegistry: VariantGtinRegistry;
  readonly productApproveProbe: PermissionProbe;
  readonly queueFacts: OfferReviewQueueFacts;
}

interface Position {
  readonly submittedAt: Temporal.Instant;
  readonly id: string;
}

/** The most rows a source gives in one call (the revision reader clamps its page at 100). */
const SOURCE_CHUNK = 100;

/** Reads `count` rows of one source, oldest first, in calls of at most {@link SOURCE_CHUNK}. */
export async function readChunks<T>(
  read: (after: Position | null, take: number) => Promise<readonly T[]>,
  positionOf: (row: T) => Position,
  start: Position | null,
  count: number,
): Promise<T[]> {
  const rows: T[] = [];
  let after = start;
  while (rows.length < count) {
    const take = Math.min(SOURCE_CHUNK, count - rows.length);
    const chunk = await read(after, take);
    rows.push(...chunk);
    const last = chunk[chunk.length - 1];
    if (chunk.length < take || last === undefined) break;
    after = positionOf(last);
  }
  return rows;
}

const CURSOR = /^(\d{1,15})_([0-9a-f-]{36})$/;

interface QueueFilter {
  readonly kind: ReviewQueueKind | null;
  readonly sellerId?: Id<'Seller'>;
  readonly firstPublication?: boolean;
  readonly hasImages?: boolean;
  readonly reasons?: readonly OfferReviewReason[];
  readonly categoryId?: Id<'Category'>;
  readonly submittedFrom?: Temporal.Instant | null;
  readonly submittedTo?: Temporal.Instant | null;
  /** The trimmed search text; absent for none. */
  readonly text?: string;
}

const FILTER_KEYS = [
  'kind',
  'sellerId',
  'firstPublication',
  'hasImages',
  'reasons',
  'categoryId',
  'submittedFrom',
  'submittedTo',
  'q',
] as const;

const logger = new Logger('ReviewQueueList');

/**
 * The search text `q`: absent (`undefined`, `null` or `''`) for none, else a string that holds 2 to
 * 100 code points once trimmed and no control character. The text is matched as typed: the
 * repository escapes the LIKE wildcards.
 */
export function parseQueueSearch(value: unknown): Result<string | null, ValidationFailure> {
  if (value === undefined || value === null || value === '') return ok(null);
  if (typeof value !== 'string') return invalid('q', 'type');
  // Control characters are never part of a name, a code or a store name (format characters such as
  // the zero-width non-joiner are, so only `Cc` is refused).
  if (/\p{Cc}/u.test(value)) return invalid('q', 'format');
  const text = value.trim();
  const length = [...text].length;
  if (length < REVIEW_QUEUE_SEARCH_MIN_LENGTH || length > REVIEW_QUEUE_SEARCH_MAX_LENGTH) {
    return invalid('q', 'length');
  }
  return ok(text);
}

/**
 * The filters of the queue. `firstPublication` and `hasImages` are product revision fields: given,
 * they keep revisions only, and asking them of Offers is refused. `reasons` and `categoryId` are
 * Offer fields: given, they keep Offers only, and asking them of revisions (or with a revision
 * field) is refused.
 */
function parseFilter(record: Record<string, unknown>): Result<QueueFilter, ValidationFailure> {
  const kind = record['kind'];
  if (
    kind !== undefined &&
    (typeof kind !== 'string' || !(REVIEW_QUEUE_KINDS as readonly string[]).includes(kind))
  ) {
    return invalid('kind', 'unknown');
  }
  let sellerId: Id<'Seller'> | undefined;
  if (record['sellerId'] !== undefined) {
    const parsed =
      typeof record['sellerId'] === 'string' ? parseId<'Seller'>(record['sellerId']) : null;
    if (parsed === null || !parsed.ok) return invalid('sellerId', 'format');
    sellerId = parsed.value;
  }
  const flags: { firstPublication?: boolean; hasImages?: boolean } = {};
  for (const key of ['firstPublication', 'hasImages'] as const) {
    const value = record[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') return invalid(key, 'type');
    if (kind === 'offer-first-publication') return invalid(key, 'not-allowed');
    flags[key] = value;
  }
  const reasons = parseOfferReviewReasons(record['reasons']);
  if (!reasons.ok) return reasons;
  let categoryId: Id<'Category'> | undefined;
  if (record['categoryId'] !== undefined) {
    const parsed =
      typeof record['categoryId'] === 'string' ? parseId<'Category'>(record['categoryId']) : null;
    if (parsed === null || !parsed.ok) return invalid('categoryId', 'format');
    categoryId = parsed.value;
  }
  const revisionField = flags.firstPublication !== undefined || flags.hasImages !== undefined;
  for (const [key, given] of [
    ['reasons', reasons.value !== null],
    ['categoryId', categoryId !== undefined],
  ] as const) {
    if (given && (kind === 'product-revision' || revisionField)) return invalid(key, 'not-allowed');
  }
  const submitted = parseNamedInstantRange(record, 'submittedFrom', 'submittedTo');
  if (!submitted.ok) return submitted;
  const text = parseQueueSearch(record['q']);
  if (!text.ok) return text;
  return ok({
    kind: (kind as ReviewQueueKind | undefined) ?? null,
    ...(sellerId === undefined ? {} : { sellerId }),
    ...flags,
    ...(reasons.value === null ? {} : { reasons: reasons.value }),
    ...(categoryId === undefined ? {} : { categoryId }),
    submittedFrom: submitted.value.from,
    submittedTo: submitted.value.to,
    ...(text.value === null ? {} : { text: text.value }),
  });
}

/** The cursor of a page: the submit instant (ms) and id of its last row. */
const cursorOf = (position: Position): string =>
  `${position.submittedAt.epochMilliseconds}_${position.id}`;

function parseCursor(value: unknown): Result<Position | null, ValidationFailure> {
  if (value === undefined || value === null) return ok(null);
  const match = typeof value === 'string' ? CURSOR.exec(value) : null;
  const id = match?.[2] === undefined ? null : parseId(match[2]);
  if (match === null || id === null || !id.ok) return invalid('afterId', 'format');
  return ok({
    submittedAt: Temporal.Instant.fromEpochMilliseconds(Number(match[1])),
    id: id.value,
  });
}

/**
 * `review-queue.list` (catalog design 8.2, 9.2): what waits for a reviewer, oldest submit first
 * (then by id), keyset-paged: Offers waiting for their first publication and seller products with
 * a pending revision, in one list. Each row carries its `kind`, the seller's public store name
 * (`sellerSummaries`; absent when `sellers` cannot say) and the label of its product; a product
 * revision row also carries what changed and the checks an approval must confirm. Rule: the key
 * `catalog.product.view` and the admin population. `afterId` is the opaque `nextAfterId` of the
 * previous page; the filters (`kind`, `sellerId`, `submittedFrom`, `submittedTo`, `q`, for
 * revisions `firstPublication` and `hasImages`, for Offers `reasons` (the latest first-publication
 * decision's) and `categoryId`) keep the same order, so a cursor stays valid under
 * the same filters. `q` keeps the rows whose product code, product name (the one the row shows) or
 * store name contains the text; the store names are matched by `sellers` before the read unit, and a
 * failed match fails the read (`access.unavailable`) rather than drop the store matches. `total`
 * counts what the filters keep, `totals` the whole queue per kind. One read-only unit (ADR-0025);
 * the store-name call follows it.
 */
export class ReviewQueueList extends UseCase<
  ReviewQueueListInput,
  ReviewQueueListOutput,
  ReviewQueueListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.review-queue-list',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewQueueListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewQueueListInput,
  ): Promise<Result<ReviewQueueListOutput, ReviewQueueListFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const record: Record<string, unknown> =
      typeof input === 'object' && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    const present = (key: string): boolean =>
      record[key] !== undefined && record[key] !== null && record[key] !== '';
    // The older cursor read (`afterId`, `limit`) stays for the current panel; it cannot be mixed
    // with the page keys. Every other call is a page read.
    const PAGE_KEYS = ['sort', 'direction', 'page', 'pageSize', 'paging'] as const;
    const cursorMode = present('afterId') || present('limit');
    if (cursorMode) {
      const mixed = PAGE_KEYS.find((key) => record[key] !== undefined);
      if (mixed !== undefined) return listQueryInvalid(mixed, 'conflict');
    }
    const filter = parseFilter(record);
    if (!filter.ok) return filter;
    let cursor: Position | null = null;
    let limit: number;
    let offset = 0;
    let descending = false;
    let paged: ReturnType<typeof parseListQuery<'submitted'>> | null = null;
    if (cursorMode) {
      const parsedCursor = parseCursor(record['afterId']);
      if (!parsedCursor.ok) return parsedCursor;
      cursor = parsedCursor.value;
      const pageInput = Object.fromEntries(
        Object.entries(record).filter(
          ([key]) => key !== 'afterId' && !(FILTER_KEYS as readonly string[]).includes(key),
        ),
      );
      const page = parsePage<'Offer'>(pageInput);
      if (!page.ok) return page;
      limit = page.value.limit;
    } else {
      const pageInput = Object.fromEntries(
        Object.entries(record).filter(([key]) => !(FILTER_KEYS as readonly string[]).includes(key)),
      );
      const unknownKey = Object.keys(pageInput).find(
        (key) => !(PAGE_KEYS as readonly string[]).includes(key),
      );
      if (unknownKey !== undefined) return invalid(unknownKey, 'unknown');
      paged = parseListQuery(pageInput, {
        sorts: REVIEW_QUEUE_SORTS,
        defaultSort: 'submitted',
        defaultDirection: () => 'asc',
        defaultPageSize: REVIEW_QUEUE_PAGE_DEFAULT,
        maxPageSize: REVIEW_QUEUE_PAGE_MAX,
        maxPage: MAX_LIST_PAGE,
      });
      if (!paged.ok) return paged;
      const window = pageWindow(paged.value);
      offset = window.offset;
      limit = window.limit;
      descending = paged.value.direction === 'desc';
    }
    const after = cursor;
    const {
      kind,
      sellerId,
      firstPublication,
      hasImages,
      reasons,
      categoryId,
      submittedFrom,
      submittedTo,
      text,
    } = filter.value;
    const submittedFilter = {
      ...(submittedFrom === null || submittedFrom === undefined ? {} : { submittedFrom }),
      ...(submittedTo === null || submittedTo === undefined ? {} : { submittedTo }),
    };
    const ranged = (submittedFrom ?? null) !== null || (submittedTo ?? null) !== null;
    const revisionOnly = firstPublication !== undefined || hasImages !== undefined;
    const offerOnly = reasons !== undefined || categoryId !== undefined;
    const withOffers = kind !== 'product-revision' && !revisionOnly;
    const withRevisions = kind !== 'offer-first-publication' && !offerOnly;
    let locale: string;
    try {
      locale = this.deps.policy.locales(market).default;
    } catch {
      return err({ code: 'access.unavailable' });
    }
    let search: QueueTextSearch | undefined;
    let searchCapped = false;
    if (text !== undefined) {
      try {
        const stores = await this.deps.storeSearch.sellersMatching(context, text);
        search = { text, locale, sellerIds: stores.sellerIds };
        searchCapped = stores.capped;
      } catch {
        // Never log the text or the error (it may carry the text).
        logger.warn({
          msg: 'catalog.review-queue-list.store-search-failed',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'access.unavailable' });
      }
    }
    const baseFilter = {
      ...(sellerId === undefined ? {} : { sellerId }),
      ...submittedFilter,
      ...(search === undefined ? {} : { search }),
    };
    const revisionFilter = {
      ...baseFilter,
      ...(firstPublication === undefined ? {} : { firstPublication }),
      ...(hasImages === undefined ? {} : { hasImages }),
    };
    const pagesMode = paged !== null && paged.value.paging === 'pages';
    const pageSize = paged === null ? limit : paged.value.pageSize;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        // The `reasons` filter resolves to the waiting Offers whose latest decision carries one.
        const offerIds =
          reasons === undefined
            ? undefined
            : await this.deps.queueFacts.pendingFirstPublicationsWithReasons(market, reasons);
        const offerFilter = {
          ...baseFilter,
          ...(categoryId === undefined ? {} : { categoryId }),
          ...(offerIds === undefined ? {} : { offerIds }),
        };
        const sellerIds = await this.deps.ownReader.pendingQueueSellerIds(
          market,
          { offers: kind !== 'product-revision', revisions: kind !== 'offer-first-publication' },
          REVIEW_QUEUE_SELLERS_MAX + 1,
        );
        const totals = {
          'product-revision': await this.deps.ownReader.pendingRevisionCount(market),
          'offer-first-publication': await this.deps.ownReader.pendingReviewCount(market),
        };
        const filtered =
          sellerId !== undefined || revisionOnly || offerOnly || ranged || search !== undefined;
        const offerTotal = withOffers
          ? filtered
            ? await this.deps.ownReader.pendingReviewCount(market, offerFilter)
            : totals['offer-first-publication']
          : 0;
        const revisionTotal = withRevisions
          ? filtered
            ? await this.deps.ownReader.pendingRevisionCount(market, revisionFilter)
            : totals['product-revision']
          : 0;
        const total = offerTotal + revisionTotal;
        // The sources walk oldest first, so a page is a window of that order: from `start`, and a
        // descending page is the window counted from the end, turned around. The full rows are read
        // from after the row before the window, so a deep page never loads the rows above it.
        const end = descending ? Math.max(0, total - offset) : offset + limit;
        const start = descending ? Math.max(0, end - limit) : offset;
        const fetchCount = cursorMode ? limit + 1 : end - start;
        const inQueue = cursorMode || offset < total;
        const fromEnd = start > total / 2;
        const before =
          cursorMode || !inQueue || start === 0
            ? null
            : await this.deps.ownReader.pendingQueuePositionAt(
                market,
                {
                  offers: withOffers ? offerFilter : null,
                  revisions: withRevisions ? revisionFilter : null,
                },
                fromEnd ? total - start + 1 : start,
                fromEnd,
              );
        // Decisions made since the count can leave the queue shorter than `start`: the page is then
        // empty, never the first rows again.
        const beyond = !inQueue || (!cursorMode && start > 0 && before === null);
        const from = cursorMode ? after : before;
        const offers =
          withOffers && !beyond
            ? await readChunks(
                (position, take) =>
                  this.deps.offers.listPendingReview(
                    market,
                    { after: position, limit: take },
                    offerFilter,
                  ),
                (offer) => ({
                  submittedAt: offer.state.submittedAt ?? Temporal.Instant.fromEpochMilliseconds(0),
                  id: offer.state.id,
                }),
                from,
                fetchCount,
              )
            : [];
        const revisions =
          withRevisions && !beyond
            ? await readChunks(
                (position, take) =>
                  this.deps.ownReader.listPendingRevisions(
                    market,
                    { after: position, limit: take },
                    locale,
                    revisionFilter,
                  ),
                (row) => ({ submittedAt: row.submittedAt, id: row.productId }),
                from,
                fetchCount,
              )
            : [];
        // Merge the two sources into one order: submit instant, then id.
        const ordered = [
          ...offers.map((offer) => ({
            kind: 'offer' as const,
            at: offer.state.submittedAt?.epochMilliseconds ?? 0,
            position: {
              submittedAt: offer.state.submittedAt ?? Temporal.Instant.fromEpochMilliseconds(0),
              id: offer.state.id,
            },
            offer,
          })),
          ...revisions.map((row) => ({
            kind: 'revision' as const,
            at: row.submittedAt.epochMilliseconds,
            position: { submittedAt: row.submittedAt, id: row.productId },
            row,
          })),
        ].sort((a, b) => a.at - b.at || (a.position.id < b.position.id ? -1 : 1));
        const window = cursorMode ? ordered : ordered.slice(0, fetchCount);
        const found = descending ? window.reverse() : window;
        const shown = found.slice(0, pageSize);
        const labels = await this.deps.ownReader.productLabels(
          market,
          [
            ...new Set(
              shown.flatMap((entry) =>
                entry.kind === 'offer' ? [entry.offer.state.productId] : [],
              ),
            ),
          ],
          locale,
        );
        const shownOffers = shown.flatMap((entry) =>
          entry.kind === 'offer' ? [entry.offer.state.id] : [],
        );
        const offerReasons = await this.deps.queueFacts.firstPublicationReasons(
          market,
          shownOffers,
        );
        const offerTagTypes = await this.deps.queueFacts.openTagTypes(market, shownOffers);
        const warnings = new Map<string, readonly string[]>();
        for (const entry of shown) {
          if (entry.kind !== 'revision') continue;
          const { row } = entry;
          const duplicates =
            row.variantGtins.length === 0
              ? []
              : await this.deps.gtinRegistry.duplicatesOf(market, row.productId, [
                  ...new Set(row.variantGtins),
                ]);
          warnings.set(
            row.revisionId,
            duplicates.length === 0
              ? []
              : [
                  duplicates.some((d) => d.scope === 'PLATFORM')
                    ? 'gtin.duplicate-platform'
                    : 'gtin.duplicate',
                ],
          );
        }
        return ok({
          found,
          shown,
          labels,
          total,
          totals,
          warnings,
          offerReasons,
          offerTagTypes,
          sellerIds,
        });
      },
      { readOnly: true },
    );
    if (!read.ok) {
      return err({ code: 'access.unavailable' });
    }
    const {
      found,
      shown,
      labels,
      total,
      totals,
      warnings,
      offerReasons,
      offerTagTypes,
      sellerIds,
    } = read.value;
    const labelOf = new Map(labels.map((label) => [label.productId, label]));
    const last = shown[shown.length - 1];
    const granted = await heldKeys(context, {
      [CATALOG_PRODUCT_APPROVE.key]: this.deps.productApproveProbe,
    });
    const actions = rowActions({}, REVIEW_ROW_ACTION_RULES, granted);

    const names = await this.deps.sellerNames.storeNames(context, [
      ...new Set(
        shown.map((entry) =>
          entry.kind === 'offer' ? entry.offer.state.sellerId : entry.row.sellerId,
        ),
      ),
    ] as Id<'Seller'>[]);

    const sellersCapped = sellerIds.length > REVIEW_QUEUE_SELLERS_MAX;
    const sellers = await queueSellersOf(
      context,
      this.deps.sellerNames,
      sellerIds.slice(0, REVIEW_QUEUE_SELLERS_MAX),
    );

    const items = shown.map((entry): ReviewQueueRow => {
      if (entry.kind === 'revision') {
        const { row } = entry;
        return {
          kind: 'product-revision',
          productId: row.productId,
          revisionId: row.revisionId,
          revisionNo: row.revisionNo,
          version: row.productVersion,
          sellerId: row.sellerId,
          storeName: names.get(row.sellerId) ?? null,
          product: { productCode: row.productCode, typeCode: row.typeCode, name: row.name },
          firstPublication: row.firstPublication,
          reasons: row.sensitiveReasons,
          requiredChecks: requiredChecksOf({
            firstPublication: row.firstPublication,
            reasons: row.sensitiveReasons,
          }),
          hasImages: row.hasImages,
          warnings: warnings.get(row.revisionId) ?? [],
          submittedAt: row.submittedAt.toString(),
          actions,
        };
      }
      const { state } = entry.offer;
      const label = labelOf.get(state.productId);
      return {
        kind: 'offer-first-publication',
        offerId: state.id,
        version: state.version,
        sellerId: state.sellerId,
        storeName: names.get(state.sellerId) ?? null,
        productId: state.productId,
        product: {
          productCode: label?.productCode ?? null,
          typeCode: label?.typeCode ?? null,
          name: label?.name ?? null,
        },
        sellerSku: state.sellerSku,
        conditionCode: state.conditionCode,
        description: state.description,
        handling: state.handling,
        reasons: offerReasons.get(state.id)?.reasons ?? [],
        tagTypes: offerTagTypes.get(state.id) ?? [],
        submittedAt: isoOf(state.submittedAt),
        actions,
      };
    });
    const hasMore = found.length > shown.length;
    if (paged === null) {
      return ok({
        items,
        nextAfterId: hasMore && last !== undefined ? cursorOf(last.position) : null,
        page: 1,
        pageSize: limit,
        paging: 'prev-next',
        hasNext: hasMore,
        total,
        totals,
        searchCapped,
        sellers,
        sellersCapped,
      });
    }
    const hasNext = pagesMode ? offset + pageSize < total : hasMore;
    return ok({
      items,
      // The current panel walks the default order by cursor; a descending read has none.
      nextAfterId: !descending && hasNext && last !== undefined ? cursorOf(last.position) : null,
      page: paged.value.page,
      pageSize,
      paging: paged.value.paging,
      hasNext,
      total: pagesMode ? total : null,
      totals,
      searchCapped,
      sellers,
      sellersCapped,
    });
  }
}
