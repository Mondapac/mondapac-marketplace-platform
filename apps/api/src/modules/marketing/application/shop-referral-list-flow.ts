import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  LIST_EXPORT_MAX_ROWS,
  buildExportFile,
  checkExportSize,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
} from '../../../platform/list-export';
import {
  MAX_PAGED_ROWS,
  listPage,
  parseListQuery,
  type ListPage,
  type SortDirection,
} from '../../../platform/list-query';
import type { FieldIssue } from '../domain/campaign';
import {
  REFERRAL_HOLD_REASONS,
  REFERRAL_REJECT_REASONS,
  type ReferralHoldReason,
  type ReferralRejectReason,
  type ReferralRewardState,
  type ReferralStatus,
  type SellerReferral,
} from '../domain/seller-referral';
import type { MarketingFailure } from './failures';
import {
  absent,
  amountText,
  closedQuery,
  inBatches,
  manyOf,
  numbered,
  searchText,
  type Query,
} from './list-input';
import {
  SHOP_REFERRAL_SORTS,
  type ShopReferralCriteria,
  type ShopReferralSort,
} from './ports/seller-referral.repository';
import { adminOf, type ReferralDetails } from './seller-referral-admin-flow';
import type { SellerReferralDependencies } from './seller-referral-dependencies';
import { invalid } from './shared';

// The admin's list of shop referrals as a super list (marketing plan PR 3.7); its "Needs review" tab
// is where held ones are decided. Only reads, and also while the Market's switch is off: the
// referrals that exist go on.

export const SHOP_REFERRAL_VIEWS = [
  'all',
  'waiting',
  'running',
  'review',
  'reached',
  'expired',
  'rejected',
] as const;
export type ShopReferralView = (typeof SHOP_REFERRAL_VIEWS)[number];

const VIEW_STATUS: Readonly<Record<Exclude<ShopReferralView, 'all'>, ReferralStatus>> = {
  waiting: 'JOINED',
  running: 'RUNNING',
  review: 'HELD',
  reached: 'REACHED',
  expired: 'EXPIRED',
  rejected: 'REJECTED',
};

export const SHOP_REFERRAL_EXPORT_COLUMNS = [
  'invited-by',
  'status',
  'reasons',
  'sales',
  'joined',
  'ends',
  'reached',
  'reward',
  'decided',
] as const;
export type ShopReferralExportColumn = (typeof SHOP_REFERRAL_EXPORT_COLUMNS)[number];

export const SHOP_REFERRAL_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
/** Chosen rows one export may name: the same cap as the selection of a page. */
export const SHOP_REFERRAL_EXPORT_MAX_IDS = 200;
/** What sellers' search by store name reads. */
const NAME_MIN = 2;
const NAME_MAX = 80;

/** The filter keys of the list; a saved filter holds these and nothing else. */
export const SHOP_REFERRAL_FILTER_KEYS = ['reason', 'refusal', 'shop'] as const;
const COUNT_KEYS: readonly string[] = ['q', ...SHOP_REFERRAL_FILTER_KEYS];
const SELECTOR_KEYS: readonly string[] = ['view', ...COUNT_KEYS];
const LIST_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];
const EXPORT_KEYS = [...SELECTOR_KEYS, 'sort', 'direction', 'format', 'columns', 'ids'];

export interface ShopReferralSelector {
  readonly view: ShopReferralView;
  /** Part of a public store name, or the id of a referral or a shop. */
  readonly q: string | null;
  readonly reasons: readonly ReferralHoldReason[];
  readonly refusals: readonly ReferralRejectReason[];
  readonly shop: Id<'Seller'> | null;
}

/** The tab, search and filters the list, its counts, its file and its saved filters all share. */
export function readShopReferralSelector(query: Query, fields: FieldIssue[]): ShopReferralSelector {
  const view = SHOP_REFERRAL_VIEWS.find((one) => one === query['view']);
  if (view === undefined && !absent(query['view'])) fields.push({ path: 'view', code: 'value' });
  let shop: Id<'Seller'> | null = null;
  if (!absent(query['shop'])) {
    const parsed = parseId<'Seller'>(String(query['shop']));
    if (parsed.ok) shop = parsed.value;
    else fields.push({ path: 'shop', code: 'value' });
  }
  return {
    view: view ?? 'all',
    q: searchText(query, fields),
    reasons: manyOf(query, 'reason', REFERRAL_HOLD_REASONS, fields),
    refusals: manyOf(query, 'refusal', REFERRAL_REJECT_REASONS, fields),
    shop,
  };
}

interface Found {
  readonly criteria: ShopReferralCriteria;
  /** More shops have this name than were searched, so referrals can be missing. */
  readonly searchCapped: boolean;
}

/** What the tab, search and filters mean. A store name is asked of sellers, before the unit. */
async function criteriaOf(
  deps: SellerReferralDependencies,
  context: CallContext,
  { view, q, reasons, refusals, shop }: ShopReferralSelector,
): Promise<Result<Found, MarketingFailure>> {
  const criteria = {
    status: view === 'all' ? null : VIEW_STATUS[view],
    holdReasons: reasons,
    rejectReasons: refusals,
    shop,
    onlyIds: null,
  };
  const found = (search: ShopReferralCriteria['search'], searchCapped = false) =>
    ok({ criteria: { ...criteria, search }, searchCapped });
  if (q === null) return found(null);
  const id = parseId<'Seller'>(q.toLowerCase());
  if (id.ok) return found({ id: id.value, shops: [id.value] });
  const { length } = Array.from(q);
  // No store name can be found by this, so nothing matches.
  if (length < NAME_MIN || length > NAME_MAX) return found({ id: null, shops: [] });
  const named = await deps.shops.named(context, q);
  return named === 'unavailable'
    ? err({ code: 'marketing.unavailable' })
    : found({ id: null, shops: named.sellerIds }, named.capped);
}

/** Who waits longest for a decision, and what ends first, come first. */
const defaultDirection = (sort: ShopReferralSort): SortDirection =>
  sort === 'joined' ? 'desc' : 'asc';
const SORTING = {
  sorts: SHOP_REFERRAL_SORTS,
  defaultSort: 'joined',
  defaultDirection,
  defaultPageSize: SHOP_REFERRAL_PAGE_SIZE,
  maxPageSize: MAX_PAGE_SIZE,
} as const;

export interface ShopReferralRow extends ReferralDetails {
  /** Null: sellers knows no name, or cannot say now. */
  readonly shopName: string | null;
  readonly referringShopName: string | null;
}
export interface ShopReferralPage extends ListPage<ShopReferralRow> {
  readonly view: ShopReferralView;
  readonly searchCapped: boolean;
}

/** Each referral with its own terms, inside the unit that read it. */
async function withTerms(
  deps: SellerReferralDependencies,
  context: CallContext,
  referrals: readonly SellerReferral[],
): Promise<ReferralDetails[]> {
  const versions = [...new Set(referrals.map((one) => one.termsVersion))];
  const found = await deps.referrals.termsIn(context.market, versions);
  const byVersion = new Map(found.map((terms) => [terms.version, terms]));
  return referrals.map((referral) => {
    const terms = byVersion.get(referral.termsVersion);
    if (terms === undefined) throw new Error('marketing: a referral without its terms');
    return { referral, terms };
  });
}

/** Outside the unit: sellers names the shops. Without names the rows are still shown. */
async function withNames(
  deps: SellerReferralDependencies,
  context: CallContext,
  rows: readonly ReferralDetails[],
): Promise<ShopReferralRow[]> {
  const ids = rows.flatMap(({ referral }) => [referral.sellerId, referral.referringSellerId]);
  const names = ids.length === 0 ? 'unavailable' : await deps.shops.namesOf(context, ids);
  const nameOf = (id: Id<'Seller'>) => (names === 'unavailable' ? null : (names.get(id) ?? null));
  return rows.map((row) => ({
    ...row,
    shopName: nameOf(row.referral.sellerId),
    referringShopName: nameOf(row.referral.referringSellerId),
  }));
}

/** One tab and page of the shop referrals of the Market, in the list query contract. */
export async function listShopReferralPage(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ShopReferralPage, MarketingFailure>> {
  const admin = adminOf(context);
  if (!admin.ok) return admin;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input.query, LIST_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readShopReferralSelector(query, fields);
  const paged = parseListQuery(numbered(query), {
    ...SORTING,
    maxPage: Math.ceil(MAX_PAGED_ROWS / SHOP_REFERRAL_PAGE_SIZE),
  });
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  const found = await criteriaOf(deps, context, selector);
  if (!found.ok) return found;
  const { criteria, searchCapped } = found.value;
  const { sort, direction, page, pageSize, paging } = paged.value;
  const read = await deps.unitOfWork.run<
    { readonly rows: ReferralDetails[]; readonly total: number },
    MarketingFailure
  >(
    context.market,
    async () => {
      const { items, total } = await deps.referrals.search(context.market, criteria, {
        sort,
        descending: direction === 'desc',
        offset: (page - 1) * pageSize,
        // One more row than the page tells Previous and Next whether there is a next one.
        limit: paging === 'pages' ? pageSize : pageSize + 1,
      });
      return ok({ rows: await withTerms(deps, context, items), total });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const rows = await withNames(deps, context, read.value.rows);
  return ok({
    ...listPage(rows, paged.value, paging === 'pages' ? read.value.total : null),
    view: selector.view,
    searchCapped,
  });
}

export interface ShopReferralCounts {
  readonly counts: Readonly<Record<ShopReferralView, number>>;
  readonly searchCapped: boolean;
}

/** How many referrals each tab holds under the same search and filters. */
export async function countShopReferrals(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ShopReferralCounts, MarketingFailure>> {
  const admin = adminOf(context);
  if (!admin.ok) return admin;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input.query, COUNT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const selector = readShopReferralSelector(query, fields);
  if (fields.length > 0) return invalid(fields);
  const found = await criteriaOf(deps, context, selector);
  if (!found.ok) return found;
  const { criteria, searchCapped } = found.value;
  return deps.unitOfWork.run<ShopReferralCounts, MarketingFailure>(
    context.market,
    async () => {
      const counted = await deps.referrals.countByStatus(context.market, criteria);
      const counts = {
        all: Object.values(counted).reduce((sum, count) => sum + count, 0),
        waiting: counted.JOINED,
        running: counted.RUNNING,
        review: counted.HELD,
        reached: counted.REACHED,
        expired: counted.EXPIRED,
        rejected: counted.REJECTED,
      };
      return ok({ counts, searchCapped });
    },
    { readOnly: true },
  );
}

// --- the file -----------------------------------------------------------------------------------

const HEADERS: Readonly<Record<ShopReferralExportColumn, readonly string[]>> = {
  'invited-by': ['Invited by', 'Invited by (shop ID)'],
  status: ['Status'],
  reasons: ['Why it waits or was closed'],
  sales: ['Delivered sales', 'Goal', 'Currency', 'Counted (UTC)'],
  joined: ['Joined (UTC)', 'Approved (UTC)'],
  ends: ['Goal ends (UTC)'],
  reached: ['Goal reached (UTC)'],
  reward: ['Rewards', 'Inviting shop rewarded'],
  decided: ['Decided (UTC)', 'Decided by'],
};
const STATUS_LABELS: Readonly<Record<ReferralStatus, string>> = {
  JOINED: 'Waiting for approval',
  RUNNING: 'On the way',
  HELD: 'Needs review',
  REACHED: 'Goal reached',
  EXPIRED: 'Ended without the goal',
  REJECTED: 'Closed',
};
const HOLD_LABELS: Readonly<Record<ReferralHoldReason, string>> = {
  BUSINESS_UNKNOWN: 'Business not compared',
  BANK_ACCOUNT_UNKNOWN: 'Bank account not compared',
  BANK_ACCOUNT_CHANGED: 'Bank account changed',
  OWNER_MAYBE_SAME: 'Maybe the same owner',
  OWNER_UNKNOWN: 'Owner not compared',
  SHOP_NOT_SELLING: 'New shop does not sell now',
  REFERRER_NOT_SELLING: 'Inviting shop does not sell now',
};
const REJECT_LABELS: Readonly<Record<ReferralRejectReason, string>> = {
  SAME_BUSINESS: 'Same business',
  SAME_BANK_ACCOUNT: 'Same bank account',
  SAME_OWNER: 'Same owner',
  FRAUD: 'Fraud',
  OTHER_SOURCE: 'Came from somewhere else',
  OTHER: 'Other',
};
const REWARD_LABELS: Readonly<Record<ReferralRewardState, string>> = {
  NONE: 'Not given',
  GIVEN: 'Given',
  CANCELLING: 'Being taken back',
  CANCELLED: 'Taken back',
};

function cellsOf(column: ShopReferralExportColumn, row: ShopReferralRow): readonly ExportCell[] {
  const { referral, terms } = row;
  switch (column) {
    case 'invited-by':
      return [row.referringShopName, referral.referringSellerId];
    case 'status':
      return [STATUS_LABELS[referral.status]];
    case 'reasons':
      return [
        referral.rejectReason === null
          ? referral.holdReasons.map((reason) => HOLD_LABELS[reason]).join('; ') || null
          : REJECT_LABELS[referral.rejectReason],
      ];
    case 'sales':
      return [
        amountText(referral.countedMinor, terms.currency),
        amountText(terms.goalMinor, terms.currency),
        terms.currency,
        referral.countedAt?.toString() ?? null,
      ];
    case 'joined':
      return [referral.joinedAt.toString(), referral.approvedAt?.toString() ?? null];
    case 'ends':
      return [referral.goalEndsAt?.toString() ?? null];
    case 'reached':
      return [referral.goalReachedAt?.toString() ?? null];
    case 'reward':
      return [
        // An early rate runs before the goal, while the other rewards are not given yet.
        referral.rewardState === 'NONE' && referral.earlyRateAt !== null
          ? 'Early lower rate given'
          : REWARD_LABELS[referral.rewardState],
        referral.referrerReward === null ? 'No' : 'Yes',
      ];
    case 'decided':
      return [
        referral.decidedAt?.toString() ?? null,
        referral.decidedAt === null ? null : referral.decidedByAccountId ? 'Admin' : 'Check',
      ];
  }
}

/**
 * The referrals of the list as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is not
 * a referral of the Market refuses the whole file as not found) or what the tab, search and filters
 * match, in the list's sort.
 */
export async function exportShopReferrals(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, MarketingFailure>> {
  const admin = adminOf(context);
  if (!admin.ok) return admin;
  const fields: FieldIssue[] = [];
  const query = closedQuery(input.query, EXPORT_KEYS, fields);
  if (fields.length > 0) return invalid(fields);
  const format = parseExportFormat(query['format']);
  if (!format.ok) return format;
  const columns = parseExportColumns(query['columns'], SHOP_REFERRAL_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const selector = readShopReferralSelector(query, fields);
  const paged = parseListQuery(
    { sort: query['sort'], direction: query['direction'] },
    { ...SORTING, maxPage: 1 },
  );
  if (!paged.ok) return invalid([...fields, ...paged.error.fields]);
  if (fields.length > 0) return invalid(fields);
  let chosen: readonly Id<'SellerReferral'>[] | null = null;
  if (!absent(query['ids'])) {
    const listed = parseExportIds(String(query['ids']), SHOP_REFERRAL_EXPORT_MAX_IDS, (part) => {
      const id = parseId<'SellerReferral'>(part.trim().toLowerCase());
      return id.ok ? id.value : null;
    });
    if (!listed.ok) return listed;
    chosen = listed.value;
  }
  const found = await criteriaOf(
    deps,
    context,
    chosen === null ? selector : readShopReferralSelector({}, []),
  );
  if (!found.ok) return found;
  // A file that misses rows would look complete.
  if (found.value.searchCapped) return invalid([{ path: 'q', code: 'too-many' }]);
  const criteria = { ...found.value.criteria, onlyIds: chosen };
  const read = await deps.unitOfWork.run<readonly ReferralDetails[], MarketingFailure>(
    context.market,
    async () => {
      // One read of all rows: a referral that moves in the sort meanwhile is not written twice.
      const { items, total } = await deps.referrals.search(context.market, criteria, {
        sort: paged.value.sort,
        descending: paged.value.direction === 'desc',
        offset: 0,
        limit: LIST_EXPORT_MAX_ROWS,
      });
      const size = checkExportSize(total, total);
      if (!size.ok) return size;
      if (chosen !== null && total !== chosen.length) return err({ code: 'marketing.not-found' });
      return ok(await withTerms(deps, context, items));
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const rows = await withNames(deps, context, read.value);
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'shop-referrals',
      sheetName: 'Shop referrals',
      day: deps.clock.now().toString().slice(0, 10),
      groups: inBatches(
        ['Referral ID', 'New shop', 'New shop (ID)', ...columns.value.flatMap((c) => HEADERS[c])],
        rows.map((row) => [
          row.referral.id,
          row.shopName,
          row.referral.sellerId,
          ...columns.value.flatMap((column) => cellsOf(column, row)),
        ]),
      ),
      sheetWriter: deps.sheetWriter,
    }),
  );
}
