import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { ChangeActorLabel, ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import {
  listPage,
  MAX_PAGED_ROWS,
  parseListQuery,
  parseNamedInstantRange,
  type ListPagingMode,
} from '../../../../platform/list-query';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  ActivityChangeRequestClosed,
  ActivityChangeRequested,
  BusinessActivitiesChanged,
} from '../../domain/audit';
import { SellerActivityChangeRequestDecided } from '../../domain/events';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import {
  ACTIVITY_REQUEST_VIEWS,
  ACTIVITY_REQUESTS_PER_DAY,
  APPROVED_REQUEST_LOG_REASON,
  parseChangeRequestBody,
  parseDecisionReason,
  parseRequestId,
  parseVersion,
  summariseChange,
  type ActivityChangeRequestRecord,
  type ActivityChangeRequestStatus,
  type ActivityRequestView,
} from '../../domain/seller-activity-change-request';
import {
  allActivityIds,
  sameAssignment,
  type ActivityAssignment,
  type ActivityFieldProblem,
  type StoredActivityAssignment,
} from '../../domain/seller-business-activities';
import { storeNameKey, STORE_NAME_MAX_LENGTH } from '../../domain/store-name';
import {
  reserveRateLimits,
  sellerActorOf,
  type AccessUnavailable,
  type RequestThrottled,
} from '../draft/draft-support';
import type { AdminStoreNamesReader } from '../ports/admin-store-names.reader';
import type { BusinessActivityDirectory } from '../ports/business-activity-directory';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import type {
  ActivityChangeRequestFilter,
  ActivityChangeRequestSort,
  SellerActivityChangeRequestRepository,
} from '../ports/seller-activity-change-request.repository';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';

// The change requests of approved sellers' business activities (business activities v2 phase 3;
// ADR-0040 decision 4): the seller's own read, request and withdrawal, and the admin queue with its
// approve and turn-down. Approving runs the admin change (lock, replace, change log, audit) in the
// same unit as the decision, so a request is never approved without the change, nor the reverse.

export type ActivityRequestValidationFailed = {
  readonly code: 'validation.failed';
  readonly fields: readonly ActivityFieldProblem[];
};

export type ChangeRequestFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'file.not-found' }
  | { readonly code: 'sellers.unavailable' }
  | { readonly code: 'activity-request.not-found' }
  | { readonly code: 'activity-request.not-open' }
  | { readonly code: 'activity-request.open-exists' }
  | { readonly code: 'activity-request.too-many' }
  | { readonly code: 'conflict.stale' }
  | ActivityRequestValidationFailed
  | RequestThrottled
  | AccessUnavailable;

/** The ports a change-request use case may need; each use case is given what it uses. */
export interface ChangeRequestDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityChangeRequests: SellerActivityChangeRequestRepository;
  readonly businessActivities: SellerBusinessActivityRepository;
  readonly activityDirectory: BusinessActivityDirectory;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface SellerRequestDependencies extends ChangeRequestDependencies {
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
}

export interface QueueReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityChangeRequests: SellerActivityChangeRequestRepository;
  readonly businessActivities: SellerBusinessActivityRepository;
  readonly adminStoreNames: AdminStoreNamesReader;
  readonly actors: ChangeActorSource;
}

const NO_ACTIVITY: StoredActivityAssignment = { mainActivityId: null, extraActivityIds: [] };
/** How many earlier requests the seller's card shows. */
export const SELLER_LATEST_REQUESTS = 5;
const DAY = Temporal.Duration.from({ hours: 24 });

const invalid = (fields: readonly ActivityFieldProblem[]): ActivityRequestValidationFailed => ({
  code: 'validation.failed',
  fields,
});

const adminOf = (context: CallContext): Id<'Account'> | null =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin'
    ? context.actor.accountId
    : null;

/** A request as the seller reads it: the admin's reason is shown only for a turned-down one. */
export interface SellerRequestView {
  readonly id: string;
  readonly version: number;
  readonly status: ActivityChangeRequestStatus;
  readonly before: StoredActivityAssignment;
  readonly requested: ActivityAssignment;
  readonly note: string;
  readonly requestedAt: Temporal.Instant;
  readonly decidedAt: Temporal.Instant | null;
  readonly reason: string | null;
}

export interface SellerRequestsView {
  readonly assigned: StoredActivityAssignment;
  readonly open: SellerRequestView | null;
  /** Newest first, the open one included. */
  readonly latest: readonly SellerRequestView[];
}

const sellerViewOf = (row: ActivityChangeRequestRecord): SellerRequestView => ({
  id: row.id,
  version: row.version,
  status: row.status,
  before: row.before,
  requested: row.requested,
  note: row.note,
  requestedAt: row.requestedAt,
  decidedAt: row.decidedAt,
  reason: row.status === 'turned-down' ? row.decisionReason : null,
});

/** The seller's activities, the open request and the latest ones. */
export async function readOwnRequests(
  deps: Pick<
    ChangeRequestDependencies,
    'unitOfWork' | 'activityChangeRequests' | 'businessActivities'
  >,
  context: CallContext,
): Promise<Result<SellerRequestsView, ChangeRequestFailure>> {
  const owner = sellerActorOf(context);
  if (owner === null) return err({ code: 'access.denied' });
  const { market } = context;
  try {
    return await deps.unitOfWork.run<SellerRequestsView, ChangeRequestFailure>(
      market,
      async () => {
        const assigned =
          (await deps.businessActivities.find(market, [owner.sellerId])).get(owner.sellerId) ??
          NO_ACTIVITY;
        const latest = await deps.activityChangeRequests.latestOf(
          market,
          owner.sellerId,
          SELLER_LATEST_REQUESTS,
        );
        const open = await deps.activityChangeRequests.findOpen(market, owner.sellerId);
        return ok({
          assigned,
          open: open === null ? null : sellerViewOf(open),
          latest: latest.map(sellerViewOf),
        });
      },
      { readOnly: true },
    );
  } catch {
    return err({ code: 'sellers.unavailable' });
  }
}

/** Every requested activity must be active; else `not-active` on its field. */
async function checkActive(
  deps: Pick<ChangeRequestDependencies, 'activityDirectory'>,
  context: CallContext,
  assignment: ActivityAssignment,
): Promise<Result<true, ChangeRequestFailure>> {
  const active = await deps.activityDirectory.activeIds(context, allActivityIds(assignment));
  if (!active.ok) return err({ code: 'sellers.unavailable' });
  const fields: ActivityFieldProblem[] = [];
  if (!active.value.has(assignment.mainActivityId)) {
    fields.push({ path: 'mainActivityId', code: 'not-active' });
  }
  assignment.extraActivityIds.forEach((id, index) => {
    if (!active.value.has(id))
      fields.push({ path: `extraActivityIds.${index}`, code: 'not-active' });
  });
  return fields.length > 0 ? err(invalid(fields)) : ok(true);
}

/**
 * The seller asks for another set. In order: the saves limit; the body (closed); every activity
 * active (asked before the unit opens: fail closed); one unit that locks the seller's activity
 * row (so two requests of one seller run one after the other), refuses a second open request, more
 * than {@link ACTIVITY_REQUESTS_PER_DAY} in 24 hours, and a set equal to what the seller carries,
 * then writes the request and its audit row.
 */
export async function createOwnRequest(
  deps: SellerRequestDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<SellerRequestView, ChangeRequestFailure>> {
  const owner = sellerActorOf(context);
  if (owner === null) return err({ code: 'access.denied' });
  const reserved = await reserveRateLimits(deps, context, SAVE_LIMITS, owner.accountId);
  if (!reserved.ok) return reserved;
  const parsed = parseChangeRequestBody(body);
  if (!parsed.ok) return err(invalid(parsed.error));
  const { assignment, note } = parsed.value;
  const active = await checkActive(deps, context, assignment);
  if (!active.ok) return active;
  const { market } = context;
  const { unitOfWork, activityChangeRequests, businessActivities, audit, ids, clock } = deps;
  try {
    return await unitOfWork.run<SellerRequestView, ChangeRequestFailure>(market, async () => {
      if (!(await businessActivities.lock(market, owner.sellerId))) {
        return err({ code: 'file.not-found' });
      }
      if ((await activityChangeRequests.findOpen(market, owner.sellerId)) !== null) {
        return err({ code: 'activity-request.open-exists' });
      }
      const now = clock.now();
      const made = await activityChangeRequests.countSince(
        market,
        owner.sellerId,
        now.subtract(DAY),
      );
      if (made >= ACTIVITY_REQUESTS_PER_DAY) return err({ code: 'activity-request.too-many' });
      const before =
        (await businessActivities.find(market, [owner.sellerId])).get(owner.sellerId) ??
        NO_ACTIVITY;
      if (sameAssignment(before, assignment)) {
        return err(invalid([{ path: '', code: 'unchanged' }]));
      }
      const id = ids.next<'SellerActivityChangeRequest'>();
      await activityChangeRequests.create(market, {
        id,
        sellerId: owner.sellerId,
        before,
        requested: assignment,
        note,
        by: owner.accountId,
        at: now,
      });
      await audit.record(
        context,
        ActivityChangeRequested.entry(owner.sellerId, {
          after: {
            requestId: id,
            mainActivityId: assignment.mainActivityId,
            extraActivityIds: assignment.extraActivityIds,
          },
        }),
      );
      return ok({
        id,
        version: 1,
        status: 'open',
        before,
        requested: assignment,
        note,
        requestedAt: now,
        decidedAt: null,
        reason: null,
      });
    });
  } catch {
    return err({ code: 'sellers.unavailable' });
  }
}

/** Reads `{ version }` of a closed body. */
function versionBody(
  body: unknown,
  extraKeys: readonly string[],
): Result<
  { readonly version: number; readonly record: Readonly<Record<string, unknown>> },
  ChangeRequestFailure
> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err(invalid([{ path: '', code: 'type' }]));
  }
  const record = body as Record<string, unknown>;
  const fields: ActivityFieldProblem[] = [];
  for (const key of Object.keys(record).sort()) {
    if (key !== 'version' && !extraKeys.includes(key)) {
      fields.push({ path: key.slice(0, 64), code: 'unknown-field' });
    }
  }
  const version = parseVersion(record['version'], fields);
  if (fields.length > 0 || version === null) return err(invalid(fields));
  return ok({ version, record });
}

/** The seller takes back their open request: `{ version }`. No event: nobody is mailed. */
export async function withdrawOwnRequest(
  deps: SellerRequestDependencies,
  context: CallContext,
  requestId: unknown,
  body: unknown,
): Promise<Result<SellerRequestView, ChangeRequestFailure>> {
  const owner = sellerActorOf(context);
  if (owner === null) return err({ code: 'access.denied' });
  const reserved = await reserveRateLimits(deps, context, SAVE_LIMITS, owner.accountId);
  if (!reserved.ok) return reserved;
  const id = parseRequestId(requestId);
  if (id === null) return err({ code: 'activity-request.not-found' });
  const read = versionBody(body, []);
  if (!read.ok) return read;
  const { market } = context;
  const { unitOfWork, activityChangeRequests, audit, clock } = deps;
  try {
    return await unitOfWork.run<SellerRequestView, ChangeRequestFailure>(market, async () => {
      const row = await activityChangeRequests.findById(market, id);
      // Another seller's request reads as missing.
      if (row === null || row.sellerId !== owner.sellerId) {
        return err({ code: 'activity-request.not-found' });
      }
      if (row.status !== 'open') return err({ code: 'activity-request.not-open' });
      if (row.version !== read.value.version) return err({ code: 'conflict.stale' });
      const now = clock.now();
      const closed = await activityChangeRequests.decide(market, id, row.version, {
        status: 'withdrawn',
        by: owner.accountId,
        at: now,
        reason: null,
      });
      if (!closed) return err({ code: 'conflict.stale' });
      await audit.record(
        context,
        ActivityChangeRequestClosed.entry(owner.sellerId, {
          after: { requestId: id, outcome: 'withdrawn' },
        }),
      );
      return ok(
        sellerViewOf({
          ...row,
          status: 'withdrawn',
          version: row.version + 1,
          decidedBy: owner.accountId,
          decidedAt: now,
        }),
      );
    });
  } catch {
    return err({ code: 'sellers.unavailable' });
  }
}

export interface DecisionAnswer {
  readonly id: string;
  readonly status: 'approved' | 'turned-down';
  readonly version: number;
  /** False when an approved set was what the seller already carried: nothing else changed. */
  readonly changed: boolean;
}

/**
 * An admin approves an open request: `{ version, reason? }`. The requested activities must still
 * be active (asked before the unit opens). One unit: the request is read at the version the page
 * read, the seller's activity row is locked, the request is closed, the seller's set is replaced
 * with a change-log row (the admin's reason, or "Approved the seller request") and audit rows,
 * and the decided event is written for the seller's mail.
 */
export async function approveRequest(
  deps: ChangeRequestDependencies,
  context: CallContext,
  requestId: unknown,
  body: unknown,
): Promise<Result<DecisionAnswer, ChangeRequestFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const id = parseRequestId(requestId);
  if (id === null) return err({ code: 'activity-request.not-found' });
  const read = versionBody(body, ['reason']);
  if (!read.ok) return read;
  const fields: ActivityFieldProblem[] = [];
  const reason = parseDecisionReason(read.value.record['reason'], false, fields);
  if (fields.length > 0) return err(invalid(fields));
  const { market } = context;
  const { unitOfWork, activityChangeRequests, businessActivities, audit, ids, clock } = deps;

  const found = await unitOfWork.run<ActivityChangeRequestRecord | null, never>(
    market,
    async () => ok(await activityChangeRequests.findById(market, id)),
    { readOnly: true },
  );
  if (!found.ok) return err({ code: 'sellers.unavailable' });
  if (found.value === null) return err({ code: 'activity-request.not-found' });
  if (found.value.status !== 'open') return err({ code: 'activity-request.not-open' });
  const active = await checkActive(deps, context, found.value.requested);
  if (!active.ok) return active;

  try {
    return await unitOfWork.run<DecisionAnswer, ChangeRequestFailure>(market, async () => {
      const row = await activityChangeRequests.findById(market, id);
      if (row === null) return err({ code: 'activity-request.not-found' });
      if (row.status !== 'open') return err({ code: 'activity-request.not-open' });
      if (row.version !== read.value.version) return err({ code: 'conflict.stale' });
      if (!(await businessActivities.lock(market, row.sellerId))) {
        return err({ code: 'file.not-found' });
      }
      const now = clock.now();
      const closed = await activityChangeRequests.decide(market, id, row.version, {
        status: 'approved',
        by: admin,
        at: now,
        reason,
      });
      if (!closed) return err({ code: 'conflict.stale' });
      const before =
        (await businessActivities.find(market, [row.sellerId])).get(row.sellerId) ?? NO_ACTIVITY;
      const changed = !sameAssignment(before, row.requested);
      if (changed) {
        await businessActivities.replace(market, row.sellerId, {
          ...row.requested,
          by: admin,
          at: now,
        });
        await businessActivities.appendChange(market, {
          id: ids.next<'SellerActivityChange'>(),
          sellerId: row.sellerId,
          by: admin,
          at: now,
          reason: reason ?? APPROVED_REQUEST_LOG_REASON,
          before,
          after: row.requested,
        });
        await audit.record(
          context,
          BusinessActivitiesChanged.entry(row.sellerId, {
            before: {
              mainActivityId: before.mainActivityId,
              extraActivityIds: before.extraActivityIds,
            },
            after: row.requested,
          }),
        );
      }
      await closeRecords(deps, context, row, 'approved', now);
      return ok({ id, status: 'approved' as const, version: row.version + 1, changed });
    });
  } catch {
    return err({ code: 'sellers.unavailable' });
  }
}

/** The audit row and the decided event of an admin's decision. */
async function closeRecords(
  deps: Pick<ChangeRequestDependencies, 'audit' | 'outbox'>,
  context: CallContext,
  row: ActivityChangeRequestRecord,
  outcome: 'approved' | 'turned-down',
  now: Temporal.Instant,
): Promise<void> {
  await deps.audit.record(
    context,
    ActivityChangeRequestClosed.entry(row.sellerId, { after: { requestId: row.id, outcome } }),
  );
  await deps.outbox.append(context, [
    SellerActivityChangeRequestDecided.record({
      aggregateId: row.id,
      aggregateVersion: row.version + 1,
      occurredAt: now,
      payload: { requestId: row.id, sellerId: row.sellerId, outcome },
    }),
  ]);
}

/** An admin turns an open request down: `{ version, reason }`; the seller reads the reason. */
export async function turnDownRequest(
  deps: ChangeRequestDependencies,
  context: CallContext,
  requestId: unknown,
  body: unknown,
): Promise<Result<DecisionAnswer, ChangeRequestFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const id = parseRequestId(requestId);
  if (id === null) return err({ code: 'activity-request.not-found' });
  const read = versionBody(body, ['reason']);
  if (!read.ok) return read;
  const fields: ActivityFieldProblem[] = [];
  const reason = parseDecisionReason(read.value.record['reason'], true, fields);
  if (fields.length > 0 || reason === null) return err(invalid(fields));
  const { market } = context;
  const { unitOfWork, activityChangeRequests, clock } = deps;
  try {
    return await unitOfWork.run<DecisionAnswer, ChangeRequestFailure>(market, async () => {
      const row = await activityChangeRequests.findById(market, id);
      if (row === null) return err({ code: 'activity-request.not-found' });
      if (row.status !== 'open') return err({ code: 'activity-request.not-open' });
      if (row.version !== read.value.version) return err({ code: 'conflict.stale' });
      const now = clock.now();
      const closed = await activityChangeRequests.decide(market, id, row.version, {
        status: 'turned-down',
        by: admin,
        at: now,
        reason,
      });
      if (!closed) return err({ code: 'conflict.stale' });
      await closeRecords(deps, context, row, 'turned-down', now);
      return ok({ id, status: 'turned-down' as const, version: row.version + 1, changed: false });
    });
  } catch {
    return err({ code: 'sellers.unavailable' });
  }
}

// ---- The admin queue ----

export const REQUEST_SORTS = ['requested', 'decided'] as const;
export const REQUEST_PAGE_SIZE = 25;
export const REQUEST_MAX_PAGE_SIZE = 100;

/** Which statuses a view shows. */
export const VIEW_STATUSES: Readonly<
  Record<ActivityRequestView, readonly ActivityChangeRequestStatus[] | null>
> = {
  open: ['open'],
  approved: ['approved'],
  'turned-down': ['turned-down'],
  withdrawn: ['withdrawn'],
  all: null,
};

const ACTIVITY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SELECTOR_KEYS = ['view', 'q', 'activityId', 'sellerId', 'from', 'to'] as const;
const LIST_KEYS = new Set<string>([
  ...SELECTOR_KEYS,
  'sort',
  'direction',
  'paging',
  'page',
  'pageSize',
]);

/** Who closed a request, as an admin may see it. */
export interface DeciderView {
  /** `staff`: an admin, by display name; `seller`: the seller withdrew it; `person`: not named. */
  readonly kind: 'staff' | 'seller' | 'person';
  readonly name: string | null;
}

export interface QueueItem {
  readonly id: string;
  readonly version: number;
  readonly status: ActivityChangeRequestStatus;
  readonly sellerId: string;
  /** The approved public store name, else the file's store name; null when unset. */
  readonly storeName: string | null;
  readonly before: StoredActivityAssignment;
  readonly requested: ActivityAssignment;
  /** What the seller carries now (it may have changed since the request). */
  readonly current: StoredActivityAssignment;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly mainChanged: boolean;
  readonly note: string;
  readonly requestedAt: Temporal.Instant;
  readonly decidedAt: Temporal.Instant | null;
  readonly decidedBy: DeciderView | null;
  readonly reason: string | null;
  /** `approve` and `turn-down` on an open request; none otherwise. */
  readonly actions: readonly string[];
}

export interface QueuePage {
  readonly items: readonly QueueItem[];
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** Requests per view, whatever the search and filters. */
  readonly counts: Readonly<Record<ActivityRequestView, number>>;
}

type Input = Readonly<Record<string, unknown>>;

/** The selector of the queue and of a file of all matching; problems go to `fields`. */
export function selectorOf(
  input: Input,
  fields: ActivityFieldProblem[],
): ActivityChangeRequestFilter {
  let view: ActivityRequestView = 'open';
  if (input['view'] !== undefined && input['view'] !== '') {
    const found = ACTIVITY_REQUEST_VIEWS.find((candidate) => candidate === input['view']);
    if (found === undefined) fields.push({ path: 'view', code: 'value' });
    else view = found;
  }
  let nameKey: string | null = null;
  const q = input['q'];
  if (q !== undefined && q !== '') {
    if (typeof q !== 'string' || [...q].length > STORE_NAME_MAX_LENGTH) {
      fields.push({ path: 'q', code: 'format' });
    } else {
      const key = storeNameKey(q);
      nameKey = key === '' ? null : key;
    }
  }
  let activityId: Id<'BusinessActivity'> | null = null;
  const activity = input['activityId'];
  if (activity !== undefined && activity !== '') {
    if (typeof activity !== 'string' || !ACTIVITY_ID.test(activity)) {
      fields.push({ path: 'activityId', code: 'format' });
    } else {
      activityId = activity.toLowerCase() as Id<'BusinessActivity'>;
    }
  }
  let sellerId: Id<'Seller'> | null = null;
  const seller = input['sellerId'];
  if (seller !== undefined && seller !== '') {
    if (typeof seller !== 'string' || !ACTIVITY_ID.test(seller)) {
      fields.push({ path: 'sellerId', code: 'format' });
    } else {
      sellerId = seller.toLowerCase() as Id<'Seller'>;
    }
  }
  const range = parseNamedInstantRange(input, 'from', 'to');
  if (!range.ok) fields.push(...range.error.fields);
  return {
    statuses: VIEW_STATUSES[view],
    storeNameKey: nameKey,
    activityId,
    sellerId,
    from: range.ok ? range.value.from : null,
    to: range.ok ? range.value.to : null,
  };
}

export function sortOf(input: Input, fields: ActivityFieldProblem[]): ActivityChangeRequestSort {
  let key: ActivityChangeRequestSort['key'] = 'requested';
  if (input['sort'] !== undefined && input['sort'] !== '') {
    const found = REQUEST_SORTS.find((candidate) => candidate === input['sort']);
    if (found === undefined) fields.push({ path: 'sort', code: 'value' });
    else key = found;
  }
  // The open queue reads oldest first (the one waiting longest); a decided list newest first.
  let direction: 'asc' | 'desc' =
    key === 'requested' && (input['view'] ?? 'open') === 'open' ? 'asc' : 'desc';
  if (input['direction'] !== undefined && input['direction'] !== '') {
    if (input['direction'] === 'asc' || input['direction'] === 'desc') {
      direction = input['direction'];
    } else {
      fields.push({ path: 'direction', code: 'value' });
    }
  }
  return { key, direction };
}

/** The names of the deciders: admins by display name; nobody is named when identity fails. */
async function decidersOf(
  deps: Pick<QueueReadDependencies, 'actors'>,
  context: CallContext,
  rows: readonly ActivityChangeRequestRecord[],
): Promise<ReadonlyMap<string, ChangeActorLabel>> {
  const ids = [
    ...new Set(
      rows.flatMap((row) =>
        row.decidedBy !== null && row.status !== 'withdrawn' ? [row.decidedBy] : [],
      ),
    ),
  ];
  if (ids.length === 0) return new Map();
  try {
    return await deps.actors.labelsOf(context, ids);
  } catch {
    return new Map();
  }
}

export interface QueueRows {
  readonly rows: readonly ActivityChangeRequestRecord[];
  readonly current: ReadonlyMap<Id<'Seller'>, StoredActivityAssignment>;
  readonly names: ReadonlyMap<Id<'Seller'>, { approved: string | null; file: string | null }>;
}

/** The current activities and store names of the sellers of `rows`, in the open unit. */
export async function sellerFactsOf(
  deps: Pick<QueueReadDependencies, 'businessActivities' | 'adminStoreNames'>,
  context: CallContext,
  rows: readonly ActivityChangeRequestRecord[],
): Promise<Omit<QueueRows, 'rows'>> {
  const sellers = [...new Set(rows.map((row) => row.sellerId))];
  const current = new Map<Id<'Seller'>, StoredActivityAssignment>();
  const names = new Map<Id<'Seller'>, { approved: string | null; file: string | null }>();
  for (let start = 0; start < sellers.length; start += 100) {
    const batch = sellers.slice(start, start + 100);
    for (const [id, set] of await deps.businessActivities.find(context.market, batch)) {
      current.set(id, set);
    }
    for (const [id, row] of await deps.adminStoreNames.storeNames(context.market, batch)) {
      names.set(id, { approved: row.approved, file: row.file });
    }
  }
  return { current, names };
}

export function queueItemOf(
  row: ActivityChangeRequestRecord,
  facts: Omit<QueueRows, 'rows'>,
  deciders: ReadonlyMap<string, ChangeActorLabel>,
): QueueItem {
  const summary = summariseChange(row.before, row.requested);
  const name = facts.names.get(row.sellerId);
  let decidedBy: DeciderView | null = null;
  if (row.decidedBy !== null) {
    if (row.status === 'withdrawn') decidedBy = { kind: 'seller', name: null };
    else {
      const label = deciders.get(row.decidedBy);
      decidedBy =
        label !== undefined && label.kind === 'member'
          ? { kind: 'staff', name: label.displayName }
          : { kind: 'person', name: null };
    }
  }
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    sellerId: row.sellerId,
    storeName: name?.approved ?? name?.file ?? null,
    before: row.before,
    requested: row.requested,
    current: facts.current.get(row.sellerId) ?? NO_ACTIVITY,
    added: summary.added,
    removed: summary.removed,
    mainChanged: summary.mainChanged,
    note: row.note,
    requestedAt: row.requestedAt,
    decidedAt: row.decidedAt,
    decidedBy,
    reason: row.decisionReason,
    actions: row.status === 'open' ? ['approve', 'turn-down'] : [],
  };
}

/** The admin queue as a super list: `numbersOf` of the controller turns page numbers to numbers. */
export async function listQueue(
  deps: QueueReadDependencies,
  context: CallContext,
  input: Input,
): Promise<Result<QueuePage, ChangeRequestFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: ActivityFieldProblem[] = [];
  const unknown = Object.keys(input).find((key) => !LIST_KEYS.has(key));
  if (unknown !== undefined) fields.push({ path: unknown.slice(0, 64), code: 'unknown' });
  const filter = selectorOf(input, fields);
  const sort = sortOf(input, fields);
  const query = parseListQuery(
    { paging: input['paging'], page: input['page'], pageSize: input['pageSize'] },
    {
      sorts: ['requested'],
      defaultSort: 'requested',
      defaultPageSize: REQUEST_PAGE_SIZE,
      maxPageSize: REQUEST_MAX_PAGE_SIZE,
      maxPage: MAX_PAGED_ROWS,
    },
  );
  if (!query.ok) fields.push(...query.error.fields);
  if (query.ok && (query.value.page - 1) * query.value.pageSize >= MAX_PAGED_ROWS) {
    fields.push({ path: 'page', code: 'too-deep' });
  }
  if (fields.length > 0 || !query.ok) return err(invalid(fields));
  const { page, pageSize, paging } = query.value;
  const { market } = context;
  const read = await deps.unitOfWork.run<
    QueueRows & {
      readonly total: number | null;
      readonly counts: Readonly<Record<ActivityRequestView, number>>;
    },
    never
  >(
    market,
    async () => {
      const offset = (page - 1) * pageSize;
      const rows = await deps.activityChangeRequests.page(
        market,
        filter,
        sort,
        offset,
        paging === 'pages' ? pageSize : pageSize + 1,
      );
      const total =
        paging === 'pages' ? await deps.activityChangeRequests.count(market, filter) : null;
      const counts = {} as Record<ActivityRequestView, number>;
      for (const view of ACTIVITY_REQUEST_VIEWS) {
        counts[view] = await deps.activityChangeRequests.count(market, {
          statuses: VIEW_STATUSES[view],
          storeNameKey: null,
          activityId: null,
          sellerId: null,
          from: null,
          to: null,
        });
      }
      const facts = await sellerFactsOf(deps, context, rows);
      return ok({ rows, ...facts, total, counts });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'sellers.unavailable' });
  const shown = listPage(read.value.rows, { page, pageSize, paging }, read.value.total);
  const deciders = await decidersOf(deps, context, shown.items);
  return ok({
    items: shown.items.map((row) => queueItemOf(row, read.value, deciders)),
    total: shown.total,
    page,
    pageSize,
    paging,
    hasNext: shown.hasNext,
    counts: read.value.counts,
  });
}

/** How many requests wait in the Market (the header button and the Needs action card). */
export async function countOpen(
  deps: Pick<QueueReadDependencies, 'unitOfWork' | 'activityChangeRequests'>,
  context: CallContext,
): Promise<Result<{ readonly open: number }, ChangeRequestFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const read = await deps.unitOfWork.run<number, never>(
    market,
    async () =>
      ok(
        await deps.activityChangeRequests.count(market, {
          statuses: ['open'],
          storeNameKey: null,
          activityId: null,
          sellerId: null,
          from: null,
          to: null,
        }),
      ),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'sellers.unavailable' });
  return ok({ open: read.value });
}
