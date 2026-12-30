import {
  closedListPayloadParser,
  type ClosedListPayload,
  type ListDefinition,
} from '../../../lists';
import {
  SELLERS_BUSINESS_ACTIVITY_VIEW,
  SELLERS_SAVED_FILTER_SHARE,
  SELLERS_SELLER_ACTIVITY_VIEW,
  SELLERS_SELLER_VIEW,
} from '../../contracts/permissions';
import { SELLER_ACTIVITY_AREA_IDS, SELLER_ACTIVITY_VIEWS } from '../../domain/seller-activity';
import { ACTIVITY_REQUEST_VIEWS } from '../../domain/seller-activity-change-request';
import { SELLER_HEALTH_METRICS } from '../../domain/seller-health';
import { MAP_STATUSES } from '../../domain/seller-map';
import { TAX_CHECK_FILTERS } from '../../domain/tax-check';
import {
  AREA_CODE,
  isStateTab,
  LIST_KINDS,
  LIST_TABS,
  type ListTab,
} from '../../domain/seller-list';

// The lists sellers registers with `lists` (super list phase 3) so they have saved filters through
// the generic routes: the Sellers list (list 15) and the "Needs a look" health queue (list 16).
// Both are guarded by `sellers.seller.view`, the key their list routes check, and shared with the
// module's share key. The vocabulary mirrors what each list route accepts, so a saved filter
// always opens; search text is never saved.

type Problem = { readonly path: string; readonly code: string };

/** A health score as the queue's `minScore`/`maxScore` take it: a whole number 0 to 100. */
const SCORE = /^(100|[1-9]?[0-9])$/;

const HEALTH_QUEUE: ListDefinition = {
  listKey: 'admin.sellers.health-queue',
  population: 'admin',
  viewKey: SELLERS_SELLER_VIEW.key,
  shareKey: SELLERS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    // All unhealthy sellers, then one view per lowest health measure.
    views: ['all', ...SELLER_HEALTH_METRICS],
    defaultView: 'all',
    filters: [
      ['minScore', { kind: 'text', pattern: SCORE }],
      ['maxScore', { kind: 'text', pattern: SCORE }],
    ],
    sorts: ['score', 'name', 'day'],
    check: ({ filters }) => {
      const min = filters?.['minScore'];
      const max = filters?.['maxScore'];
      return typeof min === 'string' && typeof max === 'string' && Number(min) > Number(max)
        ? [{ path: 'payload.filters.maxScore', code: 'range' }]
        : [];
    },
  }),
};

/**
 * The rules of the Sellers list route that tie a filter or an order to a tab: `kind` belongs to
 * Awaiting review, `outsideArea` to Incomplete, the filters of the seller map and `taxCheck` to All, `areaCode` to the tabs read from the seller files,
 * and a state tab is listed by `identity` newest first only (sort `queue`, direction `desc`).
 */
function sellerListProblems(payload: ClosedListPayload): readonly Problem[] {
  const tab = payload.view as ListTab;
  const filters = payload.filters ?? {};
  const problems: Problem[] = [];
  if (filters['kind'] !== undefined && tab !== 'awaiting-review') {
    problems.push({ path: 'payload.filters.kind', code: 'outside-view' });
  }
  if (filters['outsideArea'] !== undefined && tab !== 'incomplete') {
    problems.push({ path: 'payload.filters.outsideArea', code: 'outside-view' });
  }
  if (filters['areaCode'] !== undefined && isStateTab(tab)) {
    problems.push({ path: 'payload.filters.areaCode', code: 'outside-view' });
  }
  if (filters['activityId'] !== undefined && isStateTab(tab)) {
    problems.push({ path: 'payload.filters.activityId', code: 'outside-view' });
  }
  if (filters['ownRate'] !== undefined && isStateTab(tab)) {
    problems.push({ path: 'payload.filters.ownRate', code: 'outside-view' });
  }
  if (filters['reason'] !== undefined && filters['mapStatus'] !== 'not-selling') {
    problems.push({ path: 'payload.filters.reason', code: 'needs-status' });
  }
  if (payload.sort === 'tax-due' && filters['taxCheck'] === undefined) {
    problems.push({ path: 'payload.sort', code: 'needs-tax-check' });
  }
  for (const key of ['mapStatus', 'reason', 'region', 'selection', 'period', 'taxCheck']) {
    if (filters[key] !== undefined && tab !== 'all') {
      problems.push({ path: `payload.filters.${key}`, code: 'outside-view' });
    }
  }
  if (isStateTab(tab)) {
    if (payload.sort !== undefined && payload.sort !== 'queue') {
      problems.push({ path: 'payload.sort', code: 'outside-view' });
    }
    if (payload.direction !== undefined && payload.direction !== 'desc') {
      problems.push({ path: 'payload.direction', code: 'outside-view' });
    }
  }
  return problems;
}

/** An activity of the Sellers list filter: its id, or `none` for sellers with no activity. */
const ACTIVITY_FILTER = /^(?:none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The days Selling looks at: a preset, or a range `2026-12-01..2026-12-24`. */
const MAP_PERIOD = /^(?:today|7d|30d|month|\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2})$/;
const MAP_REGION = /^[A-Z0-9]{1,3}$/;

const SELLER_LIST: ListDefinition = {
  listKey: 'admin.sellers.list',
  population: 'admin',
  viewKey: SELLERS_SELLER_VIEW.key,
  shareKey: SELLERS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: LIST_TABS,
    // A document that names no view means `all`, as the list route reads a request without one.
    defaultView: 'all',
    filters: [
      ['kind', { kind: 'word', values: LIST_KINDS }],
      ['outsideArea', { kind: 'flag' }],
      ['areaCode', { kind: 'text', pattern: AREA_CODE }],
      ['activityId', { kind: 'text', pattern: ACTIVITY_FILTER }],
      // commission-payouts checks its own key when the list opens.
      ['ownRate', { kind: 'flag' }],
      // The filters of the seller map (ADR-0074). Never its postcode: a document is not audited.
      ['mapStatus', { kind: 'word', values: ['any', ...MAP_STATUSES] }],
      // Why a seller is not selling: `dashboard` works it out and checks its key when the list opens.
      ['reason', { kind: 'word', values: ['no-product', 'no-order', 'paused', 'recent'] }],
      ['region', { kind: 'text', pattern: MAP_REGION }],
      ['selection', { kind: 'word', values: ['outside-areas', 'not-on-map'] }],
      ['period', { kind: 'text', pattern: MAP_PERIOD }],
      // The list route checks `sellers.tax-registration.view` when the filter opens.
      ['taxCheck', { kind: 'word', values: TAX_CHECK_FILTERS }],
    ],
    sorts: ['queue', 'name', 'tax-due'],
    check: sellerListProblems,
  }),
};

/** The date presets the Activity tab's "When" filter offers (turned into instants by the panel). */
const DATE_PRESETS = [
  'today',
  'yesterday',
  'last-7-days',
  'last-30-days',
  'this-month',
  'last-month',
] as const;

/**
 * The seller page's Activity tab (seller page v2, phase 9). Guarded by the tab's protected key, so
 * only an admin who can see the tab can keep or share a filter of it; the seller comes from the
 * page and the search text is never saved.
 */
const SELLER_ACTIVITY: ListDefinition = {
  listKey: 'admin.sellers.seller-activity',
  population: 'admin',
  viewKey: SELLERS_SELLER_ACTIVITY_VIEW.key,
  shareKey: SELLERS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: SELLER_ACTIVITY_VIEWS,
    defaultView: 'all',
    filters: [
      ['area', { kind: 'word', values: SELLER_ACTIVITY_AREA_IDS }],
      ['when', { kind: 'word', values: DATE_PRESETS }],
    ],
    sorts: ['occurred', 'action'],
  }),
};

/** An activity id of the Requests filter. */
const ACTIVITY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Requests queue of business activity changes (business activities v2 phase 3). Guarded by
 * the key its list route checks; the search text is never saved.
 */
const ACTIVITY_REQUESTS: ListDefinition = {
  listKey: 'admin.sellers.activity-requests',
  population: 'admin',
  viewKey: SELLERS_BUSINESS_ACTIVITY_VIEW.key,
  shareKey: SELLERS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: ACTIVITY_REQUEST_VIEWS,
    defaultView: 'open',
    filters: [
      ['activityId', { kind: 'text', pattern: ACTIVITY_ID }],
      ['when', { kind: 'word', values: DATE_PRESETS }],
    ],
    sorts: ['requested', 'decided'],
  }),
};

export const SELLERS_LISTS: readonly ListDefinition[] = [
  SELLER_LIST,
  HEALTH_QUEUE,
  SELLER_ACTIVITY,
  ACTIVITY_REQUESTS,
];
