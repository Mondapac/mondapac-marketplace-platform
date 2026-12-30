import { err, ok, parseId, hasHiddenCharacter } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import { PRODUCT_SCOPES, type ProductScope } from '../../domain/product';
import { nameKeyOf } from '../brands/unlinked-names';
import {
  ADMIN_PRODUCT_BRAND_STATES,
  ADMIN_PRODUCT_PHOTO_FILTERS,
  ADMIN_PRODUCT_SORTS,
  ADMIN_PRODUCT_TAX_FILTERS,
  type AdminProductBrandState,
  type AdminProductPhotoFilter,
  type AdminProductSort,
  type AdminProductStatus,
  type AdminProductTax,
  type AdminProductTaxFilter,
  type AdminProductsFilter,
  type AdminProductsReader,
  type SortDirection,
  type StateMatch,
} from '../ports/admin-products.reader';
import { lookupIdsOf } from '../lists/lookup-ids';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { SellerNamesReader } from '../ports/seller-names.reader';
import { invalid, type ValidationFailure } from '../own-reads/own-reads.shared';
import {
  MAX_LIST_PAGE,
  heldKeys,
  listPage,
  pageWindow,
  parseListQuery,
  rowActions,
  type ListPagingMode,
  type PermissionProbe,
  type RowActionRule,
} from '../../../../platform/list-query';
import {
  CATALOG_PLATFORM_PRODUCT_EDIT,
  CATALOG_PLATFORM_PRODUCT_RETIRE,
  CATALOG_PRODUCT_DELETE,
  CATALOG_PRODUCT_PAUSE,
} from '../../contracts/permissions';

export {
  ADMIN_PRODUCT_BRAND_STATES,
  ADMIN_PRODUCT_PHOTO_FILTERS,
  ADMIN_PRODUCT_SORTS,
  ADMIN_PRODUCT_TAX_FILTERS,
};

/** The tabs of the list: what each shows, by product status (catalog design 9.2). */
export const ADMIN_PRODUCT_VIEWS = ['active', 'all', 'inactive'] as const;
export type AdminProductView = (typeof ADMIN_PRODUCT_VIEWS)[number];

/**
 * `active` is published and not paused; `inactive` is unpublished, withdrawn and paused (a paused
 * product is a published one the admin took off sale, design 4.1a); `all` is every listed state.
 */
export const VIEW_MATCHES: Readonly<Record<AdminProductView, readonly StateMatch[]>> =
  Object.freeze({
    active: [{ status: 'published', paused: false }],
    inactive: [
      { status: 'unpublished', paused: null },
      { status: 'withdrawn', paused: null },
      { status: 'published', paused: true },
    ],
    all: [
      { status: 'unpublished', paused: null },
      { status: 'published', paused: false },
      { status: 'published', paused: true },
      { status: 'matched', paused: null },
      { status: 'withdrawn', paused: null },
      { status: 'retired', paused: null },
    ],
  });

/** The status a state shows: `published` with the pause on is `paused`. */
const shownStatus = (match: StateMatch): AdminProductStatus =>
  match.status === 'published' && match.paused === true ? 'paused' : match.status;

/** The statuses a row of the list can have, for the status filter (`published` is not paused). */
export const LISTED_STATUSES: readonly AdminProductStatus[] = VIEW_MATCHES.all.map(shownStatus);

export const DEFAULT_ADMIN_PAGE_SIZE = 25;
export const MAX_ADMIN_PAGE_SIZE = 100;
export const SEARCH_MAX_LENGTH = 100;

export interface AdminProductsListInput {
  readonly view?: unknown;
  readonly q?: unknown;
  readonly scope?: unknown;
  readonly status?: unknown;
  readonly categoryId?: unknown;
  /** `true`: with `categoryId`, its subcategories too (and what was merged into them). */
  readonly includeSubcategories?: unknown;
  readonly typeCode?: unknown;
  readonly sellerId?: unknown;
  /** A brand id: only products whose brand is this brand. */
  readonly brandId?: unknown;
  /** `none`: no brand and none typed; `unlinked`: a brand typed that names no brand. */
  readonly brandState?: unknown;
  /** The `nameKey` of an Unlinked names row: only the products that typed that name. */
  readonly brandTextKey?: unknown;
  /** `needs-attention`: published products whose shop photos carry a quality warning (photo studio 3d). */
  readonly photo?: unknown;
  /**
   * `differs`: published products (paused too) whose tax category is not the one their main
   * category gives, and no admin accepted that; `accepted`: the ones an admin accepted.
   */
  readonly tax?: unknown;
  /** Product ids, comma separated: only these products (at most 100). */
  readonly ids?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  /** `pages` (default) or `prev-next`: the Market's "List paging" setting as the panel read it. */
  readonly paging?: unknown;
}

export interface AdminProductListItem {
  readonly productId: string;
  readonly productCode: string;
  /** The name in the Market's default locale; null when the product has none in it. */
  readonly name: string | null;
  readonly primaryImageId: string | null;
  readonly scope: ProductScope;
  readonly ownerSellerId: string | null;
  /** The owner's public store name; null for PLATFORM, or when `sellers` cannot say. */
  readonly ownerStoreName: string | null;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  /** The topics of the shown revision in the order entered, named in the default locale. */
  readonly topics: readonly {
    readonly id: string;
    readonly slug: string;
    readonly status: 'active' | 'archived';
    readonly name: string | null;
  }[];
  readonly typeCode: string;
  readonly status: AdminProductStatus;
  readonly offerCount: number;
  /** The product's tax category against its main category's; null when it is not published. */
  readonly tax: AdminProductTax | null;
  readonly updatedAt: string;
  readonly createdAt: string;
  /**
   * The row actions the caller may run on this product, from their permissions and its state:
   * `open`, `edit`, `pause`, `resume`, `delete`. The Actions menu shows exactly these.
   */
  readonly actions: readonly string[];
}

export interface AdminProductViewCounts {
  readonly active: number;
  readonly all: number;
  readonly inactive: number;
}

export interface AdminProductsListOutput {
  readonly items: readonly AdminProductListItem[];
  /** Products matching the view and the filters, over all pages; null in `prev-next` mode. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  /** Whether a page after this one exists. */
  readonly hasNext: boolean;
  /** Per tab, for the same search and filters (the status filter included); null in `prev-next`. */
  readonly counts: AdminProductViewCounts | null;
}

export type AdminProductsListFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface AdminProductsListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly adminProductsReader: AdminProductsReader;
  readonly policy: CatalogMarketPolicy;
  readonly sellerNames: SellerNamesReader;
  /** The gate's answer to "does the caller hold this key", for the row actions. */
  readonly pauseProbe: PermissionProbe;
  readonly deleteProbe: PermissionProbe;
  readonly retireProbe: PermissionProbe;
  readonly platformEditProbe: PermissionProbe;
}

/** What each row action needs: the key its use case checks and the state it can run on. */
export const ADMIN_PRODUCT_ACTION_RULES: readonly RowActionRule<
  Pick<AdminProductListItem, 'scope' | 'status'>
>[] = [
  { id: 'open', permission: null },
  {
    id: 'edit',
    permission: CATALOG_PLATFORM_PRODUCT_EDIT.key,
    when: (row) => row.scope === 'PLATFORM',
  },
  {
    id: 'pause',
    permission: CATALOG_PRODUCT_PAUSE.key,
    when: (row) => row.status === 'published',
  },
  {
    id: 'resume',
    permission: CATALOG_PRODUCT_PAUSE.key,
    when: (row) => row.status === 'paused',
  },
  // Delete is `retire` for a PLATFORM product (published, paused or not) and `withdraw` for a
  // SELLER one (published or unpublished), the same guards as the bulk Delete. The list shows a
  // paused published product as `paused`, so that status counts as published here.
  {
    id: 'delete',
    permission: (row) =>
      row.scope === 'PLATFORM' ? CATALOG_PLATFORM_PRODUCT_RETIRE.key : CATALOG_PRODUCT_DELETE.key,
    when: (row) =>
      row.status === 'published' ||
      row.status === 'paused' ||
      (row.scope === 'SELLER' && row.status === 'unpublished'),
  },
];

const KEYS = new Set<string>([
  'view',
  'q',
  'scope',
  'status',
  'categoryId',
  'includeSubcategories',
  'typeCode',
  'sellerId',
  'brandId',
  'brandState',
  'brandTextKey',
  'photo',
  'tax',
  'ids',
  'sort',
  'direction',
  'page',
  'pageSize',
  'paging',
]);
const TYPE_CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** What picks products: a tab, a search and the filters (also the selector of a bulk action). */
export interface ProductSelector {
  readonly view: AdminProductView;
  readonly text: string | null;
  readonly scope: ProductScope | null;
  readonly status: AdminProductStatus | null;
  readonly categoryId: Id<'Category'> | null;
  /** With `categoryId`: its subcategories too (category editor design section 4, Products tab). */
  readonly includeSubcategories: boolean;
  readonly typeCode: string | null;
  readonly sellerId: Id<'Seller'> | null;
  readonly brandId: Id<'Brand'> | null;
  readonly brandState: AdminProductBrandState | null;
  readonly brandTextKey: string | null;
  readonly photo: AdminProductPhotoFilter | null;
  readonly tax: AdminProductTaxFilter | null;
}

interface Parsed extends ProductSelector {
  readonly productIds: readonly Id<'Product'>[] | null;
  readonly sort: AdminProductSort;
  readonly direction: SortDirection;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
}

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

/**
 * A filter that is there without a value (null or empty). The list reads it as "no filter"; a bulk
 * action or an export would then cover every product of the tab, so they refuse it.
 */
export const isBlank = (value: unknown): boolean => value === null || value === '';

function oneOf<T extends string>(
  path: string,
  value: unknown,
  allowed: readonly T[],
  fallback: T | null,
): Result<T | null, ValidationFailure> {
  if (absent(value)) return ok(fallback);
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? ok(value as T)
    : invalid(path, 'value');
}

function idOf<K extends string>(
  path: string,
  value: unknown,
): Result<Id<K> | null, ValidationFailure> {
  if (absent(value)) return ok(null);
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed === null || !parsed.ok ? invalid(path, 'format') : ok(parsed.value);
}

/**
 * The selector part of a closed record: `view`, `q`, `scope`, `status`, `categoryId`,
 * `includeSubcategories` (`true` or `false`, only with `categoryId`), `typeCode`, `sellerId`,
 * `brandId`, `brandState`, `brandTextKey`, `photo` and `tax`, each checked as the list checks it. A product
 * has one brand condition: `brandId` goes with neither of the other two, and `brandTextKey` (the
 * products of one unlinked name) not with `brandState` `none`; those are `conflict`. Keys of the record that are not selector
 * keys are ignored here (the caller owns them).
 */
export function parseSelector(
  record: Record<string, unknown>,
  prefix = '',
): Result<ProductSelector, ValidationFailure> {
  const at = (name: string) => `${prefix}${name}`;
  const view = oneOf(at('view'), record['view'], ADMIN_PRODUCT_VIEWS, 'active');
  if (!view.ok) return view;
  const scope = oneOf(at('scope'), record['scope'], PRODUCT_SCOPES, null);
  if (!scope.ok) return scope;
  const status = oneOf(at('status'), record['status'], LISTED_STATUSES, null);
  if (!status.ok) return status;
  const categoryId = idOf<'Category'>(at('categoryId'), record['categoryId']);
  if (!categoryId.ok) return categoryId;
  const rawSubtree = record['includeSubcategories'];
  let includeSubcategories = false;
  if (!absent(rawSubtree)) {
    if (
      rawSubtree !== true &&
      rawSubtree !== false &&
      rawSubtree !== 'true' &&
      rawSubtree !== 'false'
    ) {
      return invalid(at('includeSubcategories'), 'value');
    }
    includeSubcategories = rawSubtree === true || rawSubtree === 'true';
    if (includeSubcategories && categoryId.value === null)
      return invalid(at('categoryId'), 'required');
  }
  const sellerId = idOf<'Seller'>(at('sellerId'), record['sellerId']);
  if (!sellerId.ok) return sellerId;
  const brandId = idOf<'Brand'>(at('brandId'), record['brandId']);
  if (!brandId.ok) return brandId;
  const brandState = oneOf(
    at('brandState'),
    record['brandState'],
    ADMIN_PRODUCT_BRAND_STATES,
    null,
  );
  if (!brandState.ok) return brandState;
  if (brandState.value !== null && brandId.value !== null) {
    return invalid(at('brandState'), 'conflict');
  }
  let brandTextKey: string | null = null;
  if (!absent(record['brandTextKey'])) {
    brandTextKey = nameKeyOf(record['brandTextKey']);
    if (brandTextKey === null) return invalid(at('brandTextKey'), 'format');
    if (brandId.value !== null || brandState.value === 'none') {
      return invalid(at('brandTextKey'), 'conflict');
    }
  }
  const photo = oneOf(at('photo'), record['photo'], ADMIN_PRODUCT_PHOTO_FILTERS, null);
  if (!photo.ok) return photo;
  const tax = oneOf(at('tax'), record['tax'], ADMIN_PRODUCT_TAX_FILTERS, null);
  if (!tax.ok) return tax;
  let text: string | null = null;
  if (!absent(record['q'])) {
    const q = record['q'];
    if (typeof q !== 'string' || Array.from(q).length > SEARCH_MAX_LENGTH) {
      return invalid(at('q'), 'length');
    }
    // Hidden characters are never part of a name or a code.
    if (hasHiddenCharacter(q)) return invalid(at('q'), 'format');
    text = q.trim() === '' ? null : q.trim();
  }
  let typeCode: string | null = null;
  if (!absent(record['typeCode'])) {
    const code = record['typeCode'];
    if (typeof code !== 'string' || !TYPE_CODE.test(code)) return invalid(at('typeCode'), 'format');
    typeCode = code;
  }
  return ok({
    view: view.value as AdminProductView,
    text,
    scope: scope.value,
    status: status.value,
    categoryId: categoryId.value,
    includeSubcategories,
    typeCode,
    sellerId: sellerId.value,
    brandId: brandId.value,
    brandState: brandState.value,
    brandTextKey,
    photo: photo.value,
    tax: tax.value,
  });
}

/** The filter of one tab for a selector: the tab's states, narrowed by a status filter. */
export function filterOfSelector(
  selector: ProductSelector,
  view: AdminProductView,
  locale: string,
): AdminProductsFilter {
  return {
    matches: VIEW_MATCHES[view].filter(
      (match) => selector.status === null || shownStatus(match) === selector.status,
    ),
    scope: selector.scope,
    categoryId: selector.categoryId,
    includeSubcategories: selector.includeSubcategories,
    typeCode: selector.typeCode,
    sellerId: selector.sellerId,
    brandId: selector.brandId,
    brandState: selector.brandState,
    brandTextKey: selector.brandTextKey,
    photo: selector.photo,
    tax: selector.tax,
    text: selector.text,
    locale,
  };
}

/** The closed query of the list: unknown keys, bad values and out-of-range numbers are refused. */
function parse(input: unknown): Result<Parsed, ValidationFailure> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return invalid('query', 'type');
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!KEYS.has(key)) return invalid(key, 'unknown');

  const selector = parseSelector(record);
  if (!selector.ok) return selector;
  const productIds = lookupIdsOf<'Product'>(record['ids']);
  if (!productIds.ok) return invalid('ids', productIds.error);
  const paged = parseListQuery(record, {
    sorts: ADMIN_PRODUCT_SORTS,
    defaultSort: 'updated',
    defaultDirection: (sort) => (sort === 'name' ? 'asc' : 'desc'),
    defaultPageSize: DEFAULT_ADMIN_PAGE_SIZE,
    maxPageSize: MAX_ADMIN_PAGE_SIZE,
    maxPage: MAX_LIST_PAGE,
  });
  if (!paged.ok) return paged;
  return ok({ ...selector.value, productIds: productIds.value, ...paged.value });
}

/**
 * `admin-products.list` (catalog design 8.2, 9.2): the products of the caller's Market, PLATFORM
 * and SELLER scope, for the admin Catalogue page. A tab (`view`) narrows by state (`active` is
 * published and not paused, `inactive` is unpublished, withdrawn and paused, `all` every status
 * but draft and discarded); free text matches the name in the Market's default locale or the product code;
 * filters narrow by scope, status, category, product type, owner seller, brand (or the lack of one)
 * photo warnings and the tax difference from the category (ADR-0073 decision 8); `ids`
 * reads the products a panel already holds the ids of (their name, code and photo); paged by `page` and
 * `pageSize`. The answer carries the three tab counts for the same search and filters. Rule: the
 * key `catalog.product.view` and the admin population; the Market comes from the context, so
 * another Market's product is never read. No price and no stock: catalog does not import
 * `pricing` or `inventory`. One read-only unit (ADR-0025); the store-name call follows it.
 */
export class AdminProductsList extends UseCase<
  AdminProductsListInput,
  AdminProductsListOutput,
  AdminProductsListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-products-list',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminProductsListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AdminProductsListInput,
  ): Promise<Result<AdminProductsListOutput, AdminProductsListFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const query = parse(input);
    if (!query.ok) return query;
    const q = query.value;
    let locale: string;
    try {
      locale = this.deps.policy.locales(market).default;
    } catch {
      return err({ code: 'access.unavailable' });
    }
    // A tab shows its states; a status filter narrows them further (maybe to none).
    const filterFor = (view: AdminProductView): AdminProductsFilter =>
      q.productIds === null
        ? filterOfSelector(q, view, locale)
        : { ...filterOfSelector(q, view, locale), productIds: q.productIds };
    const window = pageWindow(q);
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const reader = this.deps.adminProductsReader;
        // Previous and Next never counts (a count over a large list is what that mode avoids).
        let counts: AdminProductViewCounts | null = null;
        let total: number | null = null;
        if (q.paging === 'pages') {
          const [active = 0, all = 0, inactive = 0] = await reader.counts(
            market,
            ADMIN_PRODUCT_VIEWS.map(filterFor),
          );
          counts = { active, all, inactive };
          total = counts[q.view];
        }
        const result =
          total !== null && window.offset >= total
            ? ({ kind: 'rows', rows: [] } as const)
            : await reader.list(
                market,
                filterFor(q.view),
                { sort: q.sort, direction: q.direction },
                window,
              );
        return ok({ counts, total, result });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { counts, total, result } = read.value;
    if (result.kind === 'too-broad') return invalid('sort', 'too-broad');

    const paged = listPage(result.rows, q, total);
    const owners = [
      ...new Set(
        paged.items.flatMap((row) => (row.ownerSellerId === null ? [] : [row.ownerSellerId])),
      ),
    ];
    const names = await this.deps.sellerNames.storeNames(context, owners);
    const granted = await heldKeys(context, {
      [CATALOG_PRODUCT_PAUSE.key]: this.deps.pauseProbe,
      [CATALOG_PRODUCT_DELETE.key]: this.deps.deleteProbe,
      [CATALOG_PLATFORM_PRODUCT_RETIRE.key]: this.deps.retireProbe,
      [CATALOG_PLATFORM_PRODUCT_EDIT.key]: this.deps.platformEditProbe,
    });
    const items = paged.items.map((row): AdminProductListItem => ({
      productId: row.productId,
      productCode: row.productCode,
      name: row.name,
      primaryImageId: row.primaryImageId,
      scope: row.scope,
      ownerSellerId: row.ownerSellerId,
      ownerStoreName: row.ownerSellerId === null ? null : (names.get(row.ownerSellerId) ?? null),
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      topics: row.topics.map((topic) => ({
        id: topic.id,
        slug: topic.slug,
        status: topic.status,
        name: topic.name,
      })),
      typeCode: row.typeCode,
      status: row.status,
      offerCount: row.offerCount,
      tax: row.tax,
      updatedAt: row.updatedAt.toString(),
      createdAt: row.createdAt.toString(),
      actions: rowActions(row, ADMIN_PRODUCT_ACTION_RULES, granted),
    }));
    return ok({
      items,
      total: paged.total,
      page: paged.page,
      pageSize: paged.pageSize,
      paging: paged.paging,
      hasNext: paged.hasNext,
      counts,
    });
  }
}
